"""
Adapter Design Pattern for Video Capture and Frame Ingestion.
Decouples StreamIngestionWorker from concrete stream protocols and hardware.
"""

from abc import ABC, abstractmethod
import logging
import os
import threading
import time
from urllib.parse import urlparse
import cv2
import numpy as np
from typing import Tuple, Optional, Union

logger = logging.getLogger("campusgate.grabber")

VIDEO_FILE_EXTENSIONS = (".mp4", ".avi", ".mkv", ".mov", ".m4v", ".webm")

# Enforce TCP transport and bounded timeouts for OpenCV/FFmpeg network streams
os.environ.setdefault(
    "OPENCV_FFMPEG_CAPTURE_OPTIONS",
    "rtsp_transport;tcp|timeout;5000000|stimeout;5000000",
)


def is_video_file_source(source: Union[str, int]) -> bool:
    """Returns True if source points to a finite video file (local path or HTTP URL)."""
    if isinstance(source, int):
        return False
    src = str(source).strip()
    if not src or src.isdigit():
        return False
    lower = src.lower()
    if lower.startswith(("rtsp://", "rtsps://")):
        return False
    if "://" in lower:
        path = (urlparse(lower).path or "").lower()
        return path.endswith(VIDEO_FILE_EXTENSIONS)
    return lower.endswith(VIDEO_FILE_EXTENSIONS)


class BaseFrameGrabber(ABC):
    """
    Target Interface for all video frame grabbers.
    Provides a uniform start/read/stop/is_opened contract.
    """

    @abstractmethod
    def start(self) -> bool:
        """Initializes and opens the video stream."""
        pass

    @abstractmethod
    def read(self) -> Tuple[bool, Optional[np.ndarray], float]:
        """
        Retrieves the next available frame.
        Returns:
            Tuple of (success_flag, frame_ndarray_or_None, capture_timestamp)
        """
        pass

    def read_latest(self) -> Tuple[bool, Optional[np.ndarray], float]:
        """
        Retrieves a copy of the latest cached frame without competing with
        other concurrent readers. Defaults to read().
        """
        return self.read()

    @abstractmethod
    def stop(self) -> None:
        """Stops capture and releases all hardware/socket resources."""
        pass

    @abstractmethod
    def is_opened(self) -> bool:
        """Returns True if the underlying capture resource is active and open."""
        pass


class ThreadedRTSPGrabber(BaseFrameGrabber):
    """
    Adapter for RTSP / IP Network Cameras.
    Runs a lightweight background daemon thread that drains the RTSP buffer
    continuously. Guarantees that read() always returns the latest real-time frame
    with zero network lag, preventing OpenCV buffer starvation or latency buildup.
    Includes explicit FFmpeg timeouts and bounded auto-reconnect.
    """

    def __init__(self, rtsp_url: str, open_timeout_ms: int = 5000, read_timeout_ms: int = 5000):
        self.rtsp_url = rtsp_url
        self.open_timeout_ms = open_timeout_ms
        self.read_timeout_ms = read_timeout_ms
        self.cap: Optional[cv2.VideoCapture] = None
        self._latest_frame: Optional[np.ndarray] = None
        self._latest_time: float = 0.0
        self._is_running = False
        self._lock = threading.Lock()
        self._thread: Optional[threading.Thread] = None

    def _open_capture(self) -> Optional[cv2.VideoCapture]:
        """Opens the RTSP/HTTP capture with explicit FFmpeg timeouts when supported."""
        if self.rtsp_url.lower().startswith(("rtsp://", "rtsps://")):
            try:
                cap = cv2.VideoCapture(
                    self.rtsp_url,
                    cv2.CAP_FFMPEG,
                    [
                        cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, self.open_timeout_ms,
                        cv2.CAP_PROP_READ_TIMEOUT_MSEC, self.read_timeout_ms,
                    ],
                )
            except TypeError:
                # Fallback for older OpenCV builds without params list overload
                cap = cv2.VideoCapture(self.rtsp_url, cv2.CAP_FFMPEG)
        else:
            cap = cv2.VideoCapture(self.rtsp_url)

        if cap is not None and cap.isOpened():
            try:
                cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            except Exception:
                pass
            return cap

        if cap is not None:
            cap.release()
        return None

    def start(self) -> bool:
        logger.info(f"Opening RTSP stream with Threaded Grabber: {self.rtsp_url}")
        # Pre-flight TCP check for network streams to fail fast without freezing
        if self.rtsp_url.lower().startswith(("rtsp://", "rtsps://", "http://", "https://")):
            try:
                import socket
                parsed = urlparse(self.rtsp_url)
                host = parsed.hostname
                default_port = 554 if self.rtsp_url.lower().startswith("rtsp") else (443 if self.rtsp_url.lower().startswith("https") else 80)
                port = parsed.port or default_port
                if host and host not in ["localhost", "127.0.0.1"]:
                    with socket.create_connection((host, port), timeout=1.5):
                        pass
            except Exception as e:
                logger.warning(f"Pre-flight network check failed for {self.rtsp_url}: {e}")
                return False

        try:
            self.cap = self._open_capture()
        except Exception as e:
            logger.error(f"Failed to initialize VideoCapture for {self.rtsp_url}: {e}")
            return False

        if not self.cap or not self.cap.isOpened():
            logger.error(f"Failed to open RTSP stream: {self.rtsp_url}")
            return False

        self._is_running = True
        self._thread = threading.Thread(target=self._drain_loop, daemon=True)
        self._thread.start()
        logger.info(f"RTSP background drain thread started for: {self.rtsp_url}")
        return True

    def _drain_loop(self):
        """Continuously pulls frames as fast as the camera sends them with auto-reconnect."""
        consecutive_failures = 0
        reconnect_delay = 1.0
        max_failures_before_reconnect = 25

        while self._is_running:
            if self.cap is None or not self.cap.isOpened():
                time.sleep(reconnect_delay)
                if not self._is_running:
                    break
                logger.info(f"Reconnecting RTSP stream: {self.rtsp_url}")
                try:
                    self.cap = self._open_capture()
                except Exception as e:
                    logger.warning(f"RTSP reconnect error for {self.rtsp_url}: {e}")
                    self.cap = None
                if self.cap is None:
                    reconnect_delay = min(reconnect_delay * 1.5, 10.0)
                    continue
                reconnect_delay = 1.0
                consecutive_failures = 0

            ret, frame = self.cap.read()
            if not ret or frame is None:
                consecutive_failures += 1
                if consecutive_failures == 1 or consecutive_failures % 10 == 0:
                    logger.warning(
                        f"RTSP stream read dropped ({consecutive_failures}) for: {self.rtsp_url}"
                    )
                if consecutive_failures >= max_failures_before_reconnect:
                    logger.warning(f"Resetting dropped RTSP capture: {self.rtsp_url}")
                    try:
                        self.cap.release()
                    except Exception:
                        pass
                    self.cap = None
                    consecutive_failures = 0
                else:
                    time.sleep(0.05)
                continue

            consecutive_failures = 0
            reconnect_delay = 1.0
            with self._lock:
                self._latest_frame = frame
                self._latest_time = time.time()

            # Minimal yield to keep CPU healthy
            time.sleep(0.002)

    def read(self) -> Tuple[bool, Optional[np.ndarray], float]:
        with self._lock:
            if self._latest_frame is None:
                return False, None, 0.0
            return True, self._latest_frame.copy(), self._latest_time

    def read_latest(self) -> Tuple[bool, Optional[np.ndarray], float]:
        return self.read()

    def stop(self) -> None:
        self._is_running = False
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=1.5)
        if self.cap:
            self.cap.release()
            self.cap = None
        logger.info(f"Threaded RTSP grabber stopped for: {self.rtsp_url}")

    def is_opened(self) -> bool:
        return self._is_running and (self.cap is not None and self.cap.isOpened())


class DirectFrameGrabber(BaseFrameGrabber):
    """
    Adapter for Local USB Webcams and Video Files (.mp4, .avi, HTTP video files).
    Supports:
      - Synchronous frame-by-frame reading for offline tests and benchmarks.
      - Optional EOF looping and FPS-paced background reading so MJPEG streaming
        and ANPR scanning share the latest frame without racing or exhausting the video.
    """

    def __init__(
        self,
        source: Union[str, int],
        loop_on_eof: bool = False,
        pace_to_fps: bool = False,
    ):
        # Convert numeric string ("0") or int to device index
        self.source = int(source) if str(source).strip().isdigit() else source
        self.loop_on_eof = loop_on_eof
        self.pace_to_fps = pace_to_fps
        self.cap: Optional[cv2.VideoCapture] = None
        self._lock = threading.Lock()
        self._latest_frame: Optional[np.ndarray] = None
        self._latest_time: float = 0.0
        self._is_running = False
        self._thread: Optional[threading.Thread] = None
        self._frame_interval: float = 1.0 / 25.0

    def start(self) -> bool:
        logger.info(f"Opening Direct Grabber for source: {self.source}")
        self.cap = cv2.VideoCapture(self.source)
        if not self.cap.isOpened():
            logger.error(f"Failed to open source: {self.source}")
            return False

        fps = self.cap.get(cv2.CAP_PROP_FPS) or 25.0
        if 1.0 <= fps <= 120.0:
            self._frame_interval = 1.0 / float(fps)

        if self.pace_to_fps:
            self._is_running = True
            self._thread = threading.Thread(target=self._paced_loop, daemon=True)
            self._thread.start()
        return True

    def _read_from_cap(self) -> Tuple[bool, Optional[np.ndarray], float]:
        if not self.cap or not self.cap.isOpened():
            return False, None, 0.0

        ret, frame = self.cap.read()
        if (not ret or frame is None) and self.loop_on_eof and is_video_file_source(self.source):
            try:
                self.cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                ret, frame = self.cap.read()
            except Exception:
                return False, None, 0.0

        now_ts = time.time()
        if ret and frame is not None:
            self._latest_frame = frame
            self._latest_time = now_ts
        return ret, frame, now_ts

    def _paced_loop(self) -> None:
        """Reads video frames at natural playback FPS so AI workers can process every vehicle."""
        while self._is_running and self.cap and self.cap.isOpened():
            t0 = time.time()
            with self._lock:
                ret, _, _ = self._read_from_cap()
            if not ret:
                time.sleep(0.05)
                continue
            elapsed = time.time() - t0
            sleep_for = self._frame_interval - elapsed
            if sleep_for > 0:
                time.sleep(sleep_for)

    def read(self) -> Tuple[bool, Optional[np.ndarray], float]:
        if self.pace_to_fps:
            return self.read_latest()
        with self._lock:
            return self._read_from_cap()

    def read_latest(self) -> Tuple[bool, Optional[np.ndarray], float]:
        with self._lock:
            if self._latest_frame is not None:
                return True, self._latest_frame.copy(), self._latest_time
            if self.pace_to_fps:
                return False, None, 0.0
            ret, frame, ts = self._read_from_cap()
            if ret and frame is not None:
                return True, frame.copy(), ts
            return False, None, ts

    def stop(self) -> None:
        self._is_running = False
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=1.0)
        with self._lock:
            if self.cap:
                self.cap.release()
                self.cap = None
        logger.info(f"Direct grabber stopped for source: {self.source}")

    def is_opened(self) -> bool:
        return self.cap is not None and self.cap.isOpened()


class GrabberFactory:
    """
    Factory that inspects the stream source and instantiates the appropriate
    BaseFrameGrabber adapter.
    """

    @staticmethod
    def create(source: Union[str, int]) -> BaseFrameGrabber:
        from backend.ingestion.stream_pool import normalize_stream_source
        norm_source = normalize_stream_source(source)
        src_str = str(norm_source).strip().lower()

        # Finite video file (local path or HTTP(S) .mp4/.avi/.mkv/.mov/.m4v/.webm)
        # -> FPS-paced, looping grabber so readers never race or drain to EOF
        if is_video_file_source(norm_source):
            is_remote = src_str.startswith(("http://", "https://"))
            return DirectFrameGrabber(
                norm_source,
                loop_on_eof=True,
                pace_to_fps=is_remote,
            )

        # Live network RTSP / RTSPS / HTTP MJPEG streams -> Threaded buffer-draining grabber
        if src_str.startswith(("rtsp://", "rtsps://", "http://", "https://")):
            return ThreadedRTSPGrabber(str(norm_source))

        # Local webcam index -> Direct synchronous grabber
        return DirectFrameGrabber(norm_source)

