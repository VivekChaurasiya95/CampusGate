"""
Multi-Process Camera Supervisor Runner.
Launches and supervises stream ingestion workers in isolated OS processes,
bypassing the Python Global Interpreter Lock (GIL) and leveraging all CPU cores.
"""

import sys
import time
import logging
import multiprocessing
import signal
from typing import List, Dict, Optional

from backend.core.database import SessionLocal
from backend.models.camera import Camera
from backend.ingestion.stream_worker import StreamIngestionWorker

logger = logging.getLogger("campusgate.multirunner")


def _publish_worker_event(event: dict) -> None:
    """Publishes worker events to Redis Pub/Sub so FastAPI WebSocket clients receive them live."""
    try:
        from backend.core.ws_manager import ws_manager
        ws_manager.publish_event(event)
    except Exception as exc:
        logger.debug(f"Worker event publish skipped: {exc}")


def _run_worker_process(camera_id: str, stream_source: str, target_fps: float):
    """Entrypoint executed inside each isolated OS process."""
    logging.basicConfig(
        level=logging.INFO,
        format=f"%(asctime)s [%(levelname)s] [PID {multiprocessing.current_process().pid}] [CAM {camera_id}]: %(message)s"
    )
    worker = StreamIngestionWorker(
        camera_id=camera_id,
        stream_source=stream_source,
        target_fps=target_fps,
        event_callback=_publish_worker_event,
    )
    try:
        worker.run()
    except KeyboardInterrupt:
        pass


class MultiCameraSupervisor:
    """
    Supervises N camera stream ingestion processes concurrently.
    Each camera feed runs with its own Python interpreter and memory footprint.
    """

    def __init__(self, target_fps: float = 6.0, sync_interval_seconds: float = 10.0):
        self.target_fps = target_fps
        self.sync_interval_seconds = sync_interval_seconds
        self.processes: Dict[str, multiprocessing.Process] = {}
        self.process_sources: Dict[str, str] = {}
        self.is_running = False

    def start_camera(self, camera_id: str, stream_source: str) -> bool:
        if camera_id in self.processes and self.processes[camera_id].is_alive():
            if self.process_sources.get(camera_id) == stream_source:
                logger.warning(f"Camera process for [{camera_id}] is already running.")
                return False
            # Source URL changed; restart worker with updated stream URL
            self.stop_camera(camera_id)

        p = multiprocessing.Process(
            target=_run_worker_process,
            args=(camera_id, stream_source, self.target_fps),
            name=f"Worker-{camera_id}",
            daemon=True
        )
        p.start()
        self.processes[camera_id] = p
        self.process_sources[camera_id] = stream_source
        logger.info(f"Launched isolated OS process (PID {p.pid}) for camera [{camera_id}].")
        return True

    def stop_camera(self, camera_id: str) -> None:
        p = self.processes.pop(camera_id, None)
        self.process_sources.pop(camera_id, None)
        if p and p.is_alive():
            p.terminate()
            p.join(timeout=2.0)
            logger.info(f"Stopped process for camera [{camera_id}].")

    def sync_cameras_once(self) -> None:
        """Synchronizes running worker processes with active cameras in the database."""
        db = SessionLocal()
        try:
            cameras = db.query(Camera).filter(Camera.is_active == True).all()
            desired = {cam.id: (cam.stream_url or "0") for cam in cameras}
        finally:
            db.close()

        # Stop workers for cameras that were removed or deactivated
        for cam_id in list(self.processes.keys()):
            if cam_id not in desired:
                logger.info(f"Camera [{cam_id}] removed or deactivated. Stopping worker...")
                self.stop_camera(cam_id)

        # Start or restart workers for active cameras
        for cam_id, source in desired.items():
            proc = self.processes.get(cam_id)
            if proc is None or not proc.is_alive() or self.process_sources.get(cam_id) != source:
                if proc is not None and not proc.is_alive():
                    logger.warning(f"Worker for [{cam_id}] exited (code {proc.exitcode}). Restarting...")
                self.start_camera(cam_id, source)

    def run_all_active_cameras(self):
        """Continuously supervises and syncs all active cameras from the database."""
        self.is_running = True
        logger.info("Supervisor started. Syncing active cameras from database...")
        try:
            while self.is_running:
                try:
                    self.sync_cameras_once()
                except Exception as exc:
                    logger.error(f"Camera sync error: {exc}")

                # Sleep in short increments so shutdown signals are responsive
                slept = 0.0
                while self.is_running and slept < self.sync_interval_seconds:
                    time.sleep(1.0)
                    slept += 1.0
        finally:
            self.stop_all()

    def stop_all(self):
        self.is_running = False
        for cam_id, p in list(self.processes.items()):
            if p.is_alive():
                p.terminate()
                p.join(timeout=1.0)
        self.processes.clear()
        self.process_sources.clear()
        logger.info("All camera worker processes terminated.")


if __name__ == "__main__":
    import os
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] [SUPERVISOR]: %(message)s")
    mode = os.getenv("MULTI_RUNNER_MODE", "shared").lower()
    target_fps = float(os.getenv("WORKER_TARGET_FPS", "3.0"))

    if mode == "process":
        supervisor = MultiCameraSupervisor(target_fps=target_fps)

        def handle_signal(sig, frame):
            logger.info("Shutdown signal received. Stopping all camera processes...")
            supervisor.stop_all()
            sys.exit(0)

        signal.signal(signal.SIGINT, handle_signal)
        signal.signal(signal.SIGTERM, handle_signal)
        supervisor.run_all_active_cameras()
    else:
        from backend.ingestion.camera_manager import CameraManager
        manager = CameraManager(target_fps=target_fps, event_callback=_publish_worker_event)

        def handle_signal(sig, frame):
            logger.info("Shutdown signal received. Stopping CameraManager...")
            manager.stop_all()
            sys.exit(0)

        signal.signal(signal.SIGINT, handle_signal)
        signal.signal(signal.SIGTERM, handle_signal)
        manager.run()

