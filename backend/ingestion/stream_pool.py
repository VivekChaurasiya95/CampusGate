"""
CampusGate - Active Camera Stream Pool & Stream Prober Module
=============================================================
Manages live video frame grabbers for registered cameras, provides
low-latency MJPEG streaming, dynamic fallback frame generation,
intelligent RTSP/IP URL normalization, and connection health diagnostics.
"""

import os
import re
import cv2
import time
import socket
import base64
import logging
import threading
import numpy as np
from urllib.parse import urlparse
from typing import Dict, Optional, Tuple, Union
from fastapi import HTTPException, status

from backend.ingestion.grabber import (
    BaseFrameGrabber,
    ThreadedRTSPGrabber,
    DirectFrameGrabber,
    GrabberFactory,
)
from backend.core.config import settings
from backend.vision.frame_snapshot import capture_frame_snapshot

logger = logging.getLogger("campusgate.stream_pool")

# Ensure OpenCV/FFmpeg timeouts are enforced globally for network streams
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp|timeout;3000000|stimeout;3000000")

# Disallowed SSRF destinations (Cloud metadata and link-local services)
BLOCKED_SSRF_HOSTS = {
    "169.254.169.254",
    "metadata.google.internal",
    "metadata.internal",
    "100.100.100.200",  # Alibaba metadata
}

DISALLOWED_SCHEMES = {"file", "gopher", "dict", "ftp", "ldap", "tftp", "php"}


def validate_stream_source_security(source: Union[str, int]) -> None:
    """
    Validates stream source against SSRF, command injection, and dangerous schemes.
    """
    if isinstance(source, int) or source.strip().isdigit():
        return  # Local webcam device index (0, 1, 2) is safe

    src_str = source.strip()

    # Block command injection characters & null bytes
    if any(c in src_str for c in [";", "&", "|", "`", "$", "\n", "\r", "\0"]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Stream source contains invalid or disallowed characters."
        )

    # Check URI scheme if present
    if "://" in src_str:
        scheme = src_str.split("://")[0].lower()
        if scheme in DISALLOWED_SCHEMES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"URI scheme '{scheme}://' is strictly prohibited for security."
            )
        if scheme not in ["rtsp", "rtsps", "http", "https"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported stream scheme '{scheme}'. Must be rtsp://, rtsps://, or http(s)://."
            )

        # Parse host for metadata SSRF protection
        try:
            parsed = urlparse(src_str)
            host = (parsed.hostname or "").lower()
            if host in BLOCKED_SSRF_HOSTS or host.startswith("169.254."):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Access to cloud instance metadata service is prohibited."
                )
            # DNS resolution SSRF check (block domains resolving to link-local metadata IPs)
            if host and host not in ("localhost", "127.0.0.1"):
                try:
                    for info in socket.getaddrinfo(host, None):
                        resolved_ip = str(info[4][0])
                        if resolved_ip in BLOCKED_SSRF_HOSTS or resolved_ip.startswith("169.254."):
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail="Stream host resolves to a prohibited cloud metadata address."
                            )
                except socket.gaierror:
                    pass
        except Exception as e:
            if isinstance(e, HTTPException):
                raise e
            logger.warning(f"Error parsing stream URL '{src_str}': {e}")


def is_public_rtsp_url(source: Union[str, int, None]) -> bool:
    """
    Returns True if source is an explicit public/unauthenticated RTSP/RTSPS URL
    (i.e. rtsp:// or rtsps:// with no embedded username/password credentials)
    that passes stream security validation.
    """
    if source is None or isinstance(source, int):
        return False

    src_str = source.strip()
    if not src_str or src_str.isdigit():
        return False

    if not src_str.lower().startswith(("rtsp://", "rtsps://")):
        return False

    try:
        validate_stream_source_security(src_str)
        parsed = urlparse(src_str)
    except Exception:
        return False

    if not parsed.hostname:
        return False

    if parsed.username or parsed.password or "@" in (parsed.netloc or ""):
        return False

    return True


def normalize_stream_source(source: Union[str, int]) -> str:
    """
    Intelligently normalizes user inputs into standard RTSP or HTTP URLs.
    Handles:
      - Raw IPs: '192.168.1.100' -> 'rtsp://192.168.1.100:554/stream1'
      - IP with Port: '192.168.1.100:554' -> 'rtsp://192.168.1.100:554'
      - IP with HTTP Port or /video: '192.168.1.100:8080/video' -> 'http://192.168.1.100:8080/video'
      - IP with credentials: 'admin:pass@192.168.1.50' -> 'rtsp://admin:pass@192.168.1.50:554/stream1'
      - Standard URLs: 'rtsp://...', 'http://...' -> preserved
      - Local Webcams: '0', 0 -> 0
    """
    if isinstance(source, int):
        return str(source)

    src = source.strip()
    if not src:
        return "0"

    # Numeric device index
    if src.isdigit():
        return str(int(src))

    # Existing local video file
    if src.lower().endswith((".mp4", ".avi", ".mkv", ".mov", ".m4v", ".webm")):
        return src

    # Already has protocol
    if "://" in src:
        validate_stream_source_security(src)
        return src

    validate_stream_source_security(src)

    # Detect if it's an HTTP web stream (port 80, 8080, 8000, 5000, or has /video, /mjpeg, /mjpg)
    lower_src = src.lower()
    is_http = any(
        sub in lower_src
        for sub in [":8080", ":8000", ":80/", "/video", "/mjpeg", "/mjpg", "/webcam"]
    )

    if is_http:
        return f"http://{src}"

    # Default to RTSP for IP cameras
    if ":" in src.split("@")[-1].split("/")[0]:
        # Port is already specified (e.g. 192.168.1.100:554)
        return f"rtsp://{src}"
    
    # Bare IP or user:pass@IP without port: default to standard RTSP port and stream
    if "/" in src:
        return f"rtsp://{src}"
    return f"rtsp://{src}:554/stream1"


def generate_fallback_frame(camera_name: str = "Camera Feed", status_text: str = "SIGNAL STANDBY") -> np.ndarray:
    """
    Generates a high-tech surveillance HUD test frame when the physical camera is offline
    or connecting, preventing broken browser image icons.
    """
    w, h = 640, 360
    frame = np.zeros((h, w, 3), dtype=np.uint8)
    frame[:] = (15, 23, 42)  # Dark slate background

    # Subtle grid lines
    for x in range(0, w, 40):
        cv2.line(frame, (x, 0), (x, h), (30, 41, 59), 1)
    for y in range(0, h, 40):
        cv2.line(frame, (0, y), (w, y), (30, 41, 59), 1)

    # Center crosshair
    cx, cy = w // 2, h // 2
    cv2.circle(frame, (cx, cy), 36, (56, 189, 248), 1)
    cv2.line(frame, (cx - 45, cy), (cx + 45, cy), (56, 189, 248), 1)
    cv2.line(frame, (cx, cy - 45), (cx, cy + 45), (56, 189, 248), 1)

    # Header and Camera Name
    cv2.putText(frame, f"CAMPUSGATE NODE: {camera_name.upper()}", (20, 35),
                cv2.FONT_HERSHEY_SIMPLEX, 0.65, (248, 250, 252), 2, cv2.LINE_AA)

    # Timestamp
    now_str = time.strftime("%Y-%m-%d %H:%M:%S")
    cv2.putText(frame, f"TIMESTAMP: {now_str}", (20, 65),
                cv2.FONT_HERSHEY_SIMPLEX, 0.45, (148, 163, 184), 1, cv2.LINE_AA)

    # Status Banner
    color = (239, 68, 68) if "FAIL" in status_text or "OFFLINE" in status_text else (16, 185, 129)
    cv2.rectangle(frame, (20, h - 50), (w - 20, h - 20), (30, 41, 59), -1)
    cv2.rectangle(frame, (20, h - 50), (w - 20, h - 20), color, 1)
    cv2.putText(frame, f"STATUS: {status_text}", (30, h - 30),
                cv2.FONT_HERSHEY_SIMPLEX, 0.5, color, 1, cv2.LINE_AA)

    return frame


def probe_camera_connection(stream_source: str, timeout_seconds: float = 3.0) -> dict:
    """
    Tests and probes a camera IP or RTSP URL with rapid failover.
    Performs:
      1. Normalization & Security check.
      2. Fast TCP pre-flight check if host:port detected.
      3. OpenCV frame capture probe with 3s timeout.
      4. Captures 1 frame, calculates latency, resolution, FPS, and Base64 thumbnail.
    """
    norm_url = normalize_stream_source(stream_source)
    validate_stream_source_security(norm_url)

    start_time = time.time()
    protocol = "LOCAL_DEVICE"
    if norm_url.startswith("rtsp://") or norm_url.startswith("rtsps://"):
        protocol = "RTSP"
    elif norm_url.startswith("http://") or norm_url.startswith("https://"):
        protocol = "HTTP/MJPEG"

    # Fast TCP pre-flight socket check for network cameras
    if protocol in ["RTSP", "HTTP/MJPEG"]:
        host: Optional[str] = None
        port: Optional[int] = None
        try:
            parsed = urlparse(norm_url)
            host = parsed.hostname
            default_port = 554 if protocol == "RTSP" else 80
            port = parsed.port or default_port
            if host and host not in ["localhost", "127.0.0.1"]:
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                s.settimeout(min(timeout_seconds, 1.8))
                try:
                    s.connect((host, port))
                finally:
                    s.close()
        except socket.timeout:
            is_private_lan = bool(host and (host.startswith("192.168.") or host.startswith("10.") or host.startswith("172.")))
            is_tailscale = bool(host and (host.startswith("100.") or host.endswith(".ts.net")))
            diagnostics = [
                f"Verify camera at {host} is powered on and reachable on port {port}.",
                f"Ensure port {port} is not blocked by a local firewall or subnet router.",
            ]
            if is_private_lan:
                diagnostics.append(
                    "Private LAN IP detected: if this backend runs in the cloud, bridge the LAN via Tailscale "
                    "(--advertise-routes on a LAN device and --accept-routes on this server)."
                )
            elif is_tailscale:
                diagnostics.append(
                    "Tailscale endpoint detected: ensure Tailscale is running on both this server and the target device/subnet."
                )
            else:
                diagnostics.append("Verify RTSP/HTTP streaming is enabled in the camera's configuration portal.")

            return {
                "success": False,
                "normalized_url": norm_url,
                "protocol": protocol,
                "latency_ms": round((time.time() - start_time) * 1000, 1),
                "error": f"Connection timed out while contacting {host}:{port}.",
                "diagnostics": diagnostics,
            }
        except Exception as e:
            logger.info(f"Socket pre-check note: {e}")

    # Initialize OpenCV probe with timeout property
    timeout_ms = int(timeout_seconds * 1000)
    cap = None
    try:
        if protocol == "RTSP":
            cap = cv2.VideoCapture(
                norm_url,
                cv2.CAP_FFMPEG,
                [
                    cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, timeout_ms,
                    cv2.CAP_PROP_READ_TIMEOUT_MSEC, timeout_ms,
                ]
            )
        else:
            source_val = int(norm_url) if norm_url.isdigit() else norm_url
            cap = cv2.VideoCapture(source_val)

        if not cap or not cap.isOpened():
            latency = round((time.time() - start_time) * 1000, 1)
            return {
                "success": False,
                "normalized_url": norm_url,
                "protocol": protocol,
                "latency_ms": latency,
                "error": "Failed to open video stream.",
                "diagnostics": [
                    "Double check authentication credentials in the URL (rtsp://user:pass@ip:port/...).",
                    "Verify the RTSP stream path (e.g. /stream1, /h264Preview_01_main, /live).",
                    "Ensure no other service has an exclusive lock on the camera."
                ]
            }

        ret, frame = cap.read()
        latency = round((time.time() - start_time) * 1000, 1)

        if not ret or frame is None:
            return {
                "success": False,
                "normalized_url": norm_url,
                "protocol": protocol,
                "latency_ms": latency,
                "error": "Stream opened, but returned no video frames.",
                "diagnostics": [
                    "The video codec may not be supported (H.264 is strongly recommended).",
                    "The camera sensor may be starting up or in sleep mode."
                ]
            }

        h, w = frame.shape[:2]
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0

        # Generate lightweight JPEG preview thumbnail
        preview_h = 240
        preview_w = int(w * (preview_h / max(h, 1)))
        thumb = cv2.resize(frame, (preview_w, preview_h))
        ret_enc, thumb_buf = cv2.imencode(".jpg", thumb, [cv2.IMWRITE_JPEG_QUALITY, 70])
        b64_thumb = ""
        if ret_enc:
            b64_thumb = f"data:image/jpeg;base64,{base64.b64encode(thumb_buf.tobytes()).decode('utf-8')}"

        return {
            "success": True,
            "normalized_url": norm_url,
            "protocol": protocol,
            "resolution": f"{w}x{h}",
            "fps": round(fps, 1),
            "latency_ms": latency,
            "frame_captured": True,
            "preview_thumbnail": b64_thumb
        }
    except Exception as e:
        latency = round((time.time() - start_time) * 1000, 1)
        return {
            "success": False,
            "normalized_url": norm_url,
            "protocol": protocol,
            "latency_ms": latency,
            "error": str(e),
            "diagnostics": ["An unexpected error occurred while probing stream."]
        }
    finally:
        if cap:
            cap.release()


class CameraStreamPool:
    """
    Singleton Camera Stream Pool managing live grabber instances.
    Provides non-blocking frames for MJPEG feeds, snapshots, and background inference.
    """
    _instance = None
    _lock = threading.Lock()
    _grabbers: Dict[str, BaseFrameGrabber]
    _sources: Dict[str, str]
    _names: Dict[str, str]
    _detections: Dict[str, dict]
    _recent_plates: Dict[str, list]
    _ai_threads: Dict[str, threading.Thread]
    _ai_stop_flags: Dict[str, threading.Event]
    _last_demand: Dict[str, float]
    _pool_lock: threading.Lock

    def __new__(cls):
        with cls._lock:
            if cls._instance is None:
                inst = super(CameraStreamPool, cls).__new__(cls)
                inst._grabbers = {}
                inst._sources = {}
                inst._names = {}
                inst._detections = {}
                inst._recent_plates = {}
                inst._ai_threads = {}
                inst._ai_stop_flags = {}
                inst._last_demand = {}
                inst._pool_lock = threading.Lock()
                cls._instance = inst
        return cls._instance

    def register_camera(self, camera_id: str, stream_url: str, name: str = "") -> None:
        """Registers a camera source into the pool."""
        norm_source = normalize_stream_source(stream_url)
        with self._pool_lock:
            existing_source = self._sources.get(camera_id)
            self._sources[camera_id] = norm_source
            self._names[camera_id] = name or camera_id
            if existing_source == norm_source:
                return
            # Source changed: stop existing grabber and AI worker
            stop_ev = self._ai_stop_flags.pop(camera_id, None)
            if stop_ev:
                stop_ev.set()
            self._ai_threads.pop(camera_id, None)
            self._detections.pop(camera_id, None)
            existing = self._grabbers.get(camera_id)
            if existing:
                try:
                    existing.stop()
                except Exception:
                    pass
                del self._grabbers[camera_id]

    def unregister_camera(self, camera_id: str) -> None:
        """Removes a camera from the stream pool and releases its grabber."""
        with self._pool_lock:
            self._sources.pop(camera_id, None)
            self._names.pop(camera_id, None)
            self._detections.pop(camera_id, None)
            self._recent_plates.pop(camera_id, None)
            self._last_demand.pop(camera_id, None)
            stop_ev = self._ai_stop_flags.pop(camera_id, None)
            if stop_ev:
                stop_ev.set()
            self._ai_threads.pop(camera_id, None)
            grabber = self._grabbers.pop(camera_id, None)
            if grabber:
                try:
                    grabber.stop()
                except Exception:
                    pass

    def get_latest_frame(self, camera_id: str) -> Tuple[bool, np.ndarray, float]:
        """
        Retrieves the latest live frame from the camera's active grabber.
        If grabber is offline, generates a real-time HUD placeholder frame.
        """
        grabber = None
        source = None
        name = camera_id

        with self._pool_lock:
            grabber = self._grabbers.get(camera_id)
            source = self._sources.get(camera_id)
            name = self._names.get(camera_id, camera_id)

        # Lazy initialize grabber on first frame demand
        if grabber is None and source is not None:
            try:
                new_grabber = GrabberFactory.create(source)
                if new_grabber.start():
                    with self._pool_lock:
                        self._grabbers[camera_id] = new_grabber
                    grabber = new_grabber
            except Exception as e:
                logger.warning(f"Could not open live grabber for {camera_id}: {e}")

        if grabber and grabber.is_opened():
            ret, frame, capture_time = grabber.read_latest()
            if ret and frame is not None:
                if settings.ENABLE_IN_PROCESS_ANPR:
                    self._ensure_ai_worker(camera_id)
                return True, frame, capture_time

        # Fallback HUD frame
        fallback = generate_fallback_frame(name, "CONNECTING / RTSP SEARCH...")
        return False, fallback, time.time()

    def start_camera_worker(self, camera_id: str) -> None:
        """
        Starts grabber + background ANPR scanning for a registered camera without
        requiring an open browser tab and without blocking the caller.
        """
        with self._pool_lock:
            source = self._sources.get(camera_id)
            if not source:
                return
            existing = self._ai_threads.get(camera_id)
            if existing and existing.is_alive():
                return
            self._last_demand[camera_id] = time.time()
            stop_ev = threading.Event()
            self._ai_stop_flags[camera_id] = stop_ev
            t = threading.Thread(
                target=self._ai_scan_loop,
                args=(camera_id, stop_ev, True),
                name=f"StreamANPR-{camera_id}",
                daemon=True,
            )
            self._ai_threads[camera_id] = t
            t.start()

    def stop_all(self) -> None:
        """Stops all active grabbers and background AI scanning threads."""
        with self._pool_lock:
            for stop_ev in self._ai_stop_flags.values():
                stop_ev.set()
            self._ai_stop_flags.clear()
            self._ai_threads.clear()
            grabbers = list(self._grabbers.values())
            self._grabbers.clear()
        for g in grabbers:
            try:
                g.stop()
            except Exception:
                pass

    def _ensure_ai_worker(self, camera_id: str) -> None:
        """Lazily starts a per-camera ANPR scanning thread when stream frames are demanded."""
        with self._pool_lock:
            self._last_demand[camera_id] = time.time()
            existing = self._ai_threads.get(camera_id)
            if existing and existing.is_alive():
                return
            stop_ev = threading.Event()
            self._ai_stop_flags[camera_id] = stop_ev
            t = threading.Thread(
                target=self._ai_scan_loop,
                args=(camera_id, stop_ev, True),
                name=f"StreamANPR-{camera_id}",
                daemon=True,
            )
            self._ai_threads[camera_id] = t
            t.start()

    def _ai_scan_loop(self, camera_id: str, stop_ev: threading.Event, keep_alive: bool = True) -> None:
        """Runs throttled YOLO vehicle/plate detection + OCR on live stream snapshots."""
        tracker = None
        if not settings.WEIGHTS_PATH.exists():
            err_msg = f"YOLO weights file not found: {settings.WEIGHTS_PATH}"
            logger.error(f"ANPR disabled for [{camera_id}]: {err_msg}")
            with self._pool_lock:
                self._detections[camera_id] = {
                    "ai_ready": False,
                    "error": err_msg,
                    "vehicles": [],
                    "plates": [],
                    "updated_at": time.time(),
                }
            return

        try:
            from backend.vision.tracker import CameraVisionTracker, VirtualEntryLine
            from backend.ingestion.stream_worker import _resolve_device
            device = settings.VISION_DEVICE if settings.VISION_DEVICE != "auto" else _resolve_device()
            tracker = CameraVisionTracker(
                camera_id=camera_id,
                weights_path=settings.WEIGHTS_PATH,
                conf_threshold=min(settings.DETECTION_CONF_THRESHOLD, 0.22),
                device=device,
                enable_ocr=True,
                imgsz=settings.DETECTION_IMGSZ,
                ocr_min_interval=0.15,
                enable_central_zoom=True,
            )
            logger.info(f"Live ANPR tracker initialized for camera [{camera_id}] on {device} (imgsz={settings.DETECTION_IMGSZ})")
        except Exception as e:
            logger.warning(f"Failed to initialize live ANPR tracker for {camera_id}: {e}", exc_info=True)
            with self._pool_lock:
                self._detections[camera_id] = {
                    "ai_ready": False,
                    "error": str(e),
                    "vehicles": [],
                    "plates": [],
                    "updated_at": time.time(),
                }
            return

        frame_idx = 0
        reconnect_delay = 2.0
        while not stop_ev.is_set():
            with self._pool_lock:
                last_req = self._last_demand.get(camera_id, 0.0)
                grabber = self._grabbers.get(camera_id)
                source = self._sources.get(camera_id)

            # Only exit on idle if keep_alive is False
            if not keep_alive and (time.time() - last_req > 25.0):
                break

            if source is None:
                break

            # Ensure grabber is open (allows background 24/7 scanning & reconnects)
            if grabber is None or not grabber.is_opened():
                try:
                    new_grabber = GrabberFactory.create(source)
                    if new_grabber.start():
                        with self._pool_lock:
                            old_grabber = self._grabbers.get(camera_id)
                            self._grabbers[camera_id] = new_grabber
                        if old_grabber and old_grabber is not new_grabber:
                            try:
                                old_grabber.stop()
                            except Exception:
                                pass
                        grabber = new_grabber
                        reconnect_delay = 2.0
                    else:
                        time.sleep(reconnect_delay)
                        reconnect_delay = min(reconnect_delay * 1.5, 15.0)
                        continue
                except Exception as e:
                    logger.warning(f"Grabber reconnect failed for [{camera_id}]: {e}")
                    time.sleep(reconnect_delay)
                    reconnect_delay = min(reconnect_delay * 1.5, 15.0)
                    continue

            ret, frame, _ = grabber.read_latest()
            if not ret or frame is None:
                time.sleep(0.1)
                continue

            h, w = frame.shape[:2]
            if tracker.entry_line is None or (tuple(float(v) for v in tracker.entry_line.p2) == (640.0, 360.0) and w != 640):
                line_y = int(h * 0.50)
                tracker.entry_line = VirtualEntryLine((int(w * 0.05), line_y), (int(w * 0.95), line_y), "INBOUND")

            frame_idx += 1
            try:
                t_start = time.time()
                snapshot = capture_frame_snapshot(frame, camera_id, frame_idx, source="live")
                results = tracker.process_snapshot(snapshot)
                now_ts = time.time()
                inference_ms = round((now_ts - t_start) * 1000, 1)
                plates = results.get("plates", [])
                vehicles = results.get("vehicles", [])

                with self._pool_lock:
                    self._detections[camera_id] = {
                        "ai_ready": True,
                        "inference_ms": inference_ms,
                        "vehicles": vehicles,
                        "plates": plates,
                        "updated_at": now_ts,
                    }
                    recent = self._recent_plates.setdefault(camera_id, [])
                    for p in plates:
                        plate_txt = p.get("resolved")
                        if plate_txt:
                            existing_idx = next(
                                (i for i, item in enumerate(recent) if item["plate"] == plate_txt),
                                None,
                            )
                            entry = {
                                "plate": plate_txt,
                                "conf": round(float(p.get("conf") or 0.0), 2),
                                "is_valid": bool(p.get("is_valid")),
                                "is_latched": bool(p.get("is_latched")),
                                "seen_at": time.strftime("%H:%M:%S"),
                            }
                            if existing_idx is not None:
                                recent[existing_idx] = entry
                            else:
                                recent.insert(0, entry)
                            # Skip persisting obvious repeated-char gibberish (e.g. AX44XXXXX) to entry_events
                            if len(plate_txt) >= 4 and not re.search(r"(.)\1{3,}", plate_txt):
                                crop_img = None
                                pbox = p.get("box")
                                if pbox and len(pbox) == 4:
                                    bx1, by1, bx2, by2 = [max(0, int(v)) for v in pbox]
                                    if bx2 > bx1 and by2 > by1:
                                        crop_img = frame[by1:min(h, by2), bx1:min(w, bx2)].copy()
                                self._record_live_plate_detection(
                                    camera_id=camera_id,
                                    plate_txt=plate_txt,
                                    conf=float(p.get("conf") or 0.0),
                                    is_valid=bool(p.get("is_valid")),
                                    track_id=int(p.get("vehicle_track_id") or p.get("plate_track_id") or 1),
                                    quality_score=float(p.get("quality_score") or 0.0),
                                    crop_img=crop_img,
                                )
                    del recent[10:]
            except Exception as e:
                logger.warning(f"Live ANPR scan error on {camera_id}: {e}", exc_info=True)
                with self._pool_lock:
                    self._detections[camera_id] = {
                        "ai_ready": False,
                        "error": str(e),
                        "vehicles": [],
                        "plates": [],
                        "updated_at": time.time(),
                    }

            time.sleep(0.22)

        with self._pool_lock:
            self._ai_threads.pop(camera_id, None)

    def _record_live_plate_detection(
        self,
        camera_id: str,
        plate_txt: str,
        conf: float,
        is_valid: bool,
        cooldown_seconds: float = 30.0,
        track_id: int = 1,
        quality_score: float = 0.0,
        crop_img: Optional[np.ndarray] = None,
    ) -> None:
        """Persists a real camera-scanned plate to DB and broadcasts it via WebSocket."""
        now_t = time.time()
        key = (camera_id, plate_txt)
        with self._pool_lock:
            if not hasattr(self, "_last_persisted_plates"):
                self._last_persisted_plates = {}
            last_t = self._last_persisted_plates.get(key, 0.0)
            if now_t - last_t < cooldown_seconds:
                return
            self._last_persisted_plates[key] = now_t

        try:
            from datetime import datetime
            from backend.core.database import SessionLocal
            from backend.core.cache import cache
            from backend.core.ws_manager import ws_manager
            from backend.models.camera import Camera
            from backend.models.authorized import AuthorizedVehicle
            from backend.models.observation import VehicleObservation, PlateReading
            from backend.models.entry import VehicleEntryEvent

            db = SessionLocal()
            try:
                cam = db.query(Camera).filter(Camera.id == camera_id).first()
                if not cam:
                    return

                from datetime import timezone
                now_dt = datetime.now(timezone.utc)
                crop_path_str = None
                if crop_img is not None and crop_img.size > 0:
                    from backend.ingestion.crop_manager import crop_manager
                    crop_ref = crop_manager.update_best_crop(
                        camera_id=camera_id,
                        track_id=track_id,
                        plate_crop_info={
                            "crop": crop_img,
                            "ocr_conf": conf or 0.0,
                            "quality_score": quality_score,
                            "conf": conf or 0.0,
                            "is_valid_format": is_valid,
                        },
                    )
                    crop_path_str = crop_ref

                obs = VehicleObservation(
                    camera_id=camera_id,
                    track_session_id=f"live_{camera_id}_{track_id}_{int(now_t)}",
                    local_track_id=track_id,
                    captured_at=now_dt,
                    plate_crop_path=crop_path_str,
                    vehicle_conf=conf or 0.85,
                    plate_conf=conf or 0.85,
                    direction="INBOUND",
                    crossing_status="DETECTED",
                )
                db.add(obs)
                db.flush()

                reading = PlateReading(
                    observation_id=obs.id,
                    raw_text=plate_txt,
                    normalized_text=plate_txt,
                    confidence=conf or 0.85,
                    crop_quality_score=quality_score,
                    is_valid_format=is_valid,
                )
                db.add(reading)
                db.flush()

                auth = db.query(AuthorizedVehicle).filter(
                    AuthorizedVehicle.registration_number == plate_txt,
                    AuthorizedVehicle.is_active == True,
                ).first()
                auth_state = "AUTHORIZED" if auth else "NOT_MATCHED"
                identity_state = "IDENTIFIED" if auth else "REVIEW_REQUIRED"

                entry = VehicleEntryEvent(
                    registration_number=plate_txt,
                    first_observed_at=now_dt,
                    entry_confirmed_at=now_dt,
                    identity_status=identity_state,
                    authorization_state=auth_state,
                    resolution_method="LIVE_STREAM_ANPR",
                    primary_camera_id=camera_id,
                    primary_observation_id=obs.id,
                    review_notes=f"Scanned live from {cam.name}",
                )
                db.add(entry)
                db.commit()
                db.refresh(entry)
                cache.delete("cache:audit_summary")

                ws_manager.broadcast_sync({
                    "type": "ENTRY_EVENT",
                    "id": entry.id,
                    "entry_id": entry.id,
                    "plate_number": plate_txt,
                    "confidence": round(conf or 0.85, 2),
                    "entry_status": auth_state,
                    "identity_status": identity_state,
                    "review_reason": entry.review_notes,
                    "first_seen_at": now_dt.isoformat(),
                    "camera_id": camera_id,
                    "camera_name": cam.name,
                })
            finally:
                db.close()
        except Exception as e:
            logger.debug(f"Live plate persistence skipped for {plate_txt}: {e}")

    def _annotate_frame(self, frame: np.ndarray, camera_id: str) -> np.ndarray:
        """Draws real-time YOLO vehicle/plate bounding boxes and OCR text onto a copy."""
        with self._pool_lock:
            det = self._detections.get(camera_id)

        out = frame.copy()
        h, w = out.shape[:2]

        # Draw virtual entry line
        line_y = int(h * 0.72)
        cv2.line(out, (int(w * 0.08), line_y), (int(w * 0.92), line_y), (16, 185, 129), 2)

        if not det or (time.time() - det.get("updated_at", 0.0) > 10.0):
            return out

        for veh in det.get("vehicles", []):
            x1, y1, x2, y2 = [int(v) for v in veh["box"]]
            plate_txt = veh.get("plate")
            color = (16, 185, 129) if veh.get("is_latched") else (248, 189, 56)
            cv2.rectangle(out, (x1, y1), (x2, y2), color, 2)
            label = f"#{veh.get('track_id')} {plate_txt}" if plate_txt else f"VEH #{veh.get('track_id')} {int(veh.get('conf', 0)*100)}%"
            cv2.rectangle(out, (x1, max(0, y1 - 22)), (min(w, x1 + max(130, len(label) * 9)), y1), color, -1)
            cv2.putText(out, label, (x1 + 4, max(14, y1 - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (10, 15, 28), 2, cv2.LINE_AA)

        for plate in det.get("plates", []):
            px1, py1, px2, py2 = [int(v) for v in plate["box"]]
            resolved = plate.get("resolved")
            p_color = (16, 185, 129) if plate.get("is_latched") else (0, 215, 255)
            cv2.rectangle(out, (px1, py1), (px2, py2), p_color, 2)
            p_label = f"{resolved} ({int(plate.get('conf', 0)*100)}%)" if resolved else f"PLATE {int(plate.get('conf', 0)*100)}%"
            if plate.get("is_latched"):
                p_label = f"{resolved} [LOCKED]"
            cv2.rectangle(out, (px1, max(0, py1 - 20)), (min(w, px1 + max(120, len(p_label) * 9)), py1), p_color, -1)
            cv2.putText(out, p_label, (px1 + 4, max(13, py1 - 5)), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (10, 15, 28), 2, cv2.LINE_AA)

        return out

    def get_camera_detections(self, camera_id: str) -> dict:
        """Returns latest ANPR detections and recent scanned plates for a camera."""
        with self._pool_lock:
            det = self._detections.get(camera_id, {})
            recent = list(self._recent_plates.get(camera_id, []))
        return {
            "camera_id": camera_id,
            "ai_ready": bool(det.get("ai_ready", False)),
            "inference_ms": det.get("inference_ms"),
            "error": det.get("error"),
            "vehicles_count": len(det.get("vehicles", [])),
            "plates": det.get("plates", []),
            "recent_plates": recent,
            "updated_at": det.get("updated_at"),
        }

    def get_frame_jpeg_bytes(self, camera_id: str, quality: int = 75, annotate: bool = True) -> bytes:
        """Encodes latest frame to JPEG bytes for HTTP responses."""
        has_live, frame, _ = self.get_latest_frame(camera_id)
        if has_live and annotate:
            frame = self._annotate_frame(frame, camera_id)
        ret, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
        if ret:
            return buf.tobytes()
        return b""

    def get_camera_telemetry(self, camera_id: str, stream_url: Optional[str] = None) -> dict:
        """
        Returns live stream pool telemetry for a camera without blocking on network I/O.
        """
        with self._pool_lock:
            grabber = self._grabbers.get(camera_id)
            source = self._sources.get(camera_id) or (
                normalize_stream_source(stream_url) if stream_url else None
            )

        protocol = "UNCONFIGURED"
        if source:
            src_lower = source.lower()
            if src_lower.startswith("rtsps://"):
                protocol = "RTSPS"
            elif src_lower.startswith("rtsp://"):
                protocol = "RTSP"
            elif src_lower.startswith(("http://", "https://")):
                protocol = "HTTP/MJPEG"
            elif source.isdigit():
                protocol = "LOCAL_DEVICE"
            else:
                protocol = "VIDEO_FILE"

        stream_active = bool(grabber and grabber.is_opened())
        grabber_type = type(grabber).__name__ if grabber else "Standby"
        last_frame_age_ms: Optional[float] = None
        frame_resolution: Optional[str] = None

        if grabber and isinstance(grabber, (ThreadedRTSPGrabber, DirectFrameGrabber)):
            with grabber._lock:
                if grabber._latest_time > 0:
                    last_frame_age_ms = round((time.time() - grabber._latest_time) * 1000, 1)
                if grabber._latest_frame is not None:
                    h, w = grabber._latest_frame.shape[:2]
                    frame_resolution = f"{w}x{h}"

        return {
            "stream_active": stream_active,
            "grabber_type": grabber_type,
            "protocol": protocol,
            "is_public_rtsp": is_public_rtsp_url(source or stream_url),
            "last_frame_age_ms": last_frame_age_ms,
            "frame_resolution": frame_resolution,
        }


camera_stream_pool = CameraStreamPool()

