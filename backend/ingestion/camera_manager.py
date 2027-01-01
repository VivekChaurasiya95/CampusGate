"""
Campus Gate - OOP Multi-Camera Manager (Flyweight / Shared Engine Pattern)
=========================================================================
Solves CPU/RAM starvation across multiple simultaneous camera feeds by:
  1. Instantiating one lightweight `CameraNode` object per active DB camera
     (holds grabber, motion filter, entry line, track state, backoff, health).
  2. Loading the heavy AI models (`best.pt`, `char_detector.pt`, `EasyOCR`)
     ONCE in a shared `VisionEngine` singleton instead of N times.
  3. Scheduling every active `CameraNode` fairly via round-robin iteration so
     no offline/404 camera or busy feed can starve any other camera.
"""

from __future__ import annotations

import logging
import os
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional

from backend.core.cache import cache
from backend.core.config import settings, resolve_preferred_weights
from backend.core.database import SessionLocal
from backend.ingestion.crop_manager import crop_manager
from backend.ingestion.grabber import BaseFrameGrabber, GrabberFactory
from backend.ingestion.motion_filter import MotionPreFilter
from backend.ingestion.stream_worker import _resolve_device
from backend.models.authorized import AuthorizedVehicle
from backend.models.camera import Camera
from backend.models.entry import VehicleEntryEvent
from backend.models.observation import PlateReading, VehicleObservation
from backend.reconciliation.engine import ReconciliationEngine
from backend.vision.frame_snapshot import capture_frame_snapshot
from backend.vision.ocr_reader import get_ocr_engine
from backend.vision.quality_gate import PlateQualityGate
from backend.vision.spatio_temporal_matcher import SpatioTemporalPlateMatcher
from backend.vision.tracker import CameraVisionTracker, VirtualEntryLine

logger = logging.getLogger("campusgate.camera_manager")


class VisionEngine:
    """
    Shared singleton holding heavy AI weights once across all CameraNodes.
    Each CameraNode maintains its own isolated ByteTrack/track state dict,
    while sharing `char_detector.pt` (207.6 MB) and `EasyOCR` in RAM.
    """

    _instance: Optional["VisionEngine"] = None
    _lock = threading.Lock()

    def __init__(self) -> None:
        self.device = (
            settings.VISION_DEVICE
            if settings.VISION_DEVICE != "auto"
            else _resolve_device()
        )
        self.imgsz = settings.DETECTION_IMGSZ
        self.conf_threshold = min(settings.DETECTION_CONF_THRESHOLD, 0.22)
        self.inference_lock = threading.Lock()

        # Shared heavy OCR engines (singleton-backed)
        self.easyocr_engine = None
        self.yolo_char_engine = None
        try:
            self.easyocr_engine = get_ocr_engine()
        except Exception as exc:
            logger.warning(f"Shared EasyOCR init failed: {exc}")

        try:
            from backend.vision.yolo_char_reader import get_yolo_char_engine
            char_weights = resolve_preferred_weights(settings.WEIGHTS_PATH.parent / "char_detector.pt")
            if char_weights.exists():
                self.yolo_char_engine = get_yolo_char_engine(str(char_weights))
        except Exception as exc:
            logger.warning(f"Shared YOLO char engine init failed: {exc}")

        # Shared quality gate / matcher helpers
        self.quality_gate = PlateQualityGate()
        logger.info(
            f"Shared VisionEngine ready on device={self.device}, imgsz={self.imgsz} "
            f"(YOLO char={self.yolo_char_engine is not None}, EasyOCR={self.easyocr_engine is not None})"
        )

    @classmethod
    def get_instance(cls) -> "VisionEngine":
        with cls._lock:
            if cls._instance is None:
                cls._instance = cls()
            return cls._instance

    def create_node_tracker(self, camera_id: str) -> CameraVisionTracker:
        """
        Creates a lightweight per-camera tracker instance that reuses the shared
        character-recognition and EasyOCR engines without reloading them.
        """
        active_weights = resolve_preferred_weights(settings.WEIGHTS_PATH)
        tracker = CameraVisionTracker(
            camera_id=camera_id,
            weights_path=active_weights,
            conf_threshold=self.conf_threshold,
            device=self.device,
            enable_ocr=False,  # Reuse shared OCR engines below
            imgsz=self.imgsz,
            ocr_min_interval=0.15,
            enable_central_zoom=True,
        )
        tracker.enable_ocr = True
        tracker.easyocr_engine = self.easyocr_engine
        tracker.yolo_engine = self.yolo_char_engine
        tracker.quality_gate = self.quality_gate
        tracker.matcher = SpatioTemporalPlateMatcher()
        return tracker


_NON_PLATE_WORDS = {
    "SUBSCRIBE", "FOLLOW", "COMMENT", "CHANNEL", "YOUTUBE", "LIKESHARE",
    "LIKE", "SHARE", "SAFEPRO", "CAMERA", "NUMBER", "PLATE", "NUMBERPLATE",
    "DETECTED", "ANPR", "CCTV", "STREAM", "LIVE", "VIDEO", "WATCH",
}


def _is_plausible_plate(text: str, conf: float, is_valid: bool) -> bool:
    """Rejects UI/watermark text, pure-alpha words, and low-confidence OCR noise."""
    if not text:
        return False
    if text in _NON_PLATE_WORDS:
        return False
    has_alpha = any(ch.isalpha() for ch in text)
    has_digit = any(ch.isdigit() for ch in text)
    if not (has_alpha and has_digit):
        return False
    if is_valid:
        return conf >= 0.42
    return 7 <= len(text) <= 10 and conf >= 0.52


def _are_near_duplicates(a: str, b: str) -> bool:
    """True when two reads on the same camera are almost certainly the same plate."""
    if a == b:
        return True
    if len(a) != len(b) or len(a) < 7:
        return False
    diffs = sum(1 for ca, cb in zip(a, b) if ca != cb)
    # Same trailing 4 digits with <= 2 state/series jitter, or <= 1 char diff anywhere
    return diffs <= 1 or (diffs <= 2 and a[-4:] == b[-4:])


class CameraNode:
    """
    Lightweight OOP instance representing a single active surveillance camera.
    Encapsulates its own grabber, reconnect backoff, motion pre-filter,
    auto-calibrated entry line, ByteTrack state, and health metrics.
    """

    def __init__(
        self,
        camera_id: str,
        name: str,
        stream_url: str,
        physical_role: str = "ENTRY",
        target_fps: float = 3.0,
    ) -> None:
        self.camera_id = camera_id
        self.name = name
        self.stream_url = stream_url
        self.physical_role = (physical_role or "ENTRY").upper()
        self.frame_interval = 1.0 / max(target_fps, 0.5)

        self.grabber: Optional[BaseFrameGrabber] = None
        self.tracker: Optional[CameraVisionTracker] = None
        self.motion_filter = MotionPreFilter()

        self.frame_idx = 0
        self.last_scan_time = 0.0
        self.last_detection_at: Optional[float] = None
        self.last_error: Optional[str] = None
        self.next_connect_attempt = 0.0
        self.backoff_seconds = 2.0
        self.line_calibrated_dims = (0, 0)
        self.recent_plates: List[Dict[str, Any]] = []

    def ensure_grabber(self) -> bool:
        """Opens or reconnects the camera grabber with exponential backoff."""
        if self.grabber is not None and self.grabber.is_opened():
            return True

        now = time.time()
        if now < self.next_connect_attempt:
            return False

        self.stop_grabber()
        try:
            g = GrabberFactory.create(self.stream_url)
            if g.start():
                self.grabber = g
                self.backoff_seconds = 2.0
                self.last_error = None
                logger.info(f"[CameraNode:{self.camera_id}] Connected to {self.stream_url}")
                return True
            self.last_error = f"Failed to open stream: {self.stream_url}"
        except Exception as exc:
            self.last_error = str(exc)

        self.next_connect_attempt = now + self.backoff_seconds
        logger.warning(
            f"[CameraNode:{self.camera_id}] Offline ({self.last_error}); "
            f"retrying in {self.backoff_seconds:.0f}s"
        )
        self.backoff_seconds = min(self.backoff_seconds * 2.0, 60.0)
        return False

    def stop_grabber(self) -> None:
        if self.grabber is not None:
            try:
                self.grabber.stop()
            except Exception:
                pass
            self.grabber = None

    def ensure_tracker(self, engine: VisionEngine) -> Optional[CameraVisionTracker]:
        if self.tracker is None:
            if not settings.WEIGHTS_PATH.exists():
                self.last_error = f"Weights file missing: {settings.WEIGHTS_PATH}"
                return None
            self.tracker = engine.create_node_tracker(self.camera_id)
        return self.tracker

    def process_tick(self, engine: VisionEngine) -> Optional[Dict[str, Any]]:
        """Runs at most one throttled snapshot scan for this camera."""
        now = time.time()
        if now - self.last_scan_time < self.frame_interval:
            return None

        if not self.ensure_grabber():
            return None

        assert self.grabber is not None
        ret, live_frame, _ = self.grabber.read_latest()
        if not ret or live_frame is None:
            return None

        self.last_scan_time = now
        self.frame_idx += 1

        tracker = self.ensure_tracker(engine)
        if tracker is None:
            return None

        has_active_tracks = bool(
            getattr(tracker, "tracks", None) or getattr(tracker, "plate_tracks", None)
        )
        if not self.motion_filter.evaluate_motion(live_frame, has_active_tracks=has_active_tracks):
            return None

        fh, fw = live_frame.shape[:2]
        if self.line_calibrated_dims != (fw, fh):
            target_y = int(fh * 0.50)
            tracker.entry_line = VirtualEntryLine(
                (int(fw * 0.05), target_y),
                (int(fw * 0.95), target_y),
                "INBOUND",
            )
            self.line_calibrated_dims = (fw, fh)

        try:
            snapshot = capture_frame_snapshot(live_frame, self.camera_id, self.frame_idx, source="live")
            with engine.inference_lock:
                results = tracker.process_snapshot(snapshot)
            if results.get("plates"):
                self.last_detection_at = time.time()
            self._publish_live_detections(results)
            self.last_error = None
            return results
        except Exception as exc:
            self.last_error = str(exc)
            logger.warning(f"[CameraNode:{self.camera_id}] Scan error: {exc}")
            return None

    def _publish_live_detections(self, results: Dict[str, Any]) -> None:
        """Publishes filtered, deduplicated live detections to Redis for the API & Guard Desk."""
        plates = results.get("plates") or []
        now_label = datetime.now(timezone.utc).strftime("%H:%M:%S")
        for p in plates:
            text = (p.get("resolved") or p.get("plate") or p.get("raw_ocr") or "").strip().upper()
            conf = round(float(p.get("ocr_conf") or p.get("conf") or 0.0), 3)
            is_valid = bool(p.get("is_valid_format", False))
            if not _is_plausible_plate(text, conf, is_valid):
                continue

            # Collapse near-duplicate OCR variants (keep the valid/higher-confidence read)
            match_idx = None
            for idx, existing in enumerate(self.recent_plates):
                if _are_near_duplicates(existing.get("plate", ""), text):
                    match_idx = idx
                    break

            entry = {
                "plate": text,
                "resolved": text,
                "conf": conf,
                "valid": is_valid,
                "seen_at": now_label,
            }
            if match_idx is not None:
                prev = self.recent_plates[match_idx]
                prev_score = (1 if prev.get("valid") else 0, float(prev.get("conf") or 0.0))
                new_score = (1 if is_valid else 0, conf)
                if new_score >= prev_score:
                    self.recent_plates.pop(match_idx)
                    self.recent_plates.insert(0, entry)
                else:
                    # Keep better text, just refresh timestamp
                    prev["seen_at"] = now_label
            else:
                self.recent_plates.insert(0, entry)
        self.recent_plates = self.recent_plates[:12]

        payload = {
            "camera_id": self.camera_id,
            "vehicles": results.get("vehicles") or [],
            "plates": plates,
            "recent_plates": self.recent_plates,
            "updated_at": time.time(),
        }
        try:
            cache.set_json(f"cache:camera_detections:{self.camera_id}", payload, ttl_seconds=20)
        except Exception as exc:
            logger.debug(f"[CameraNode:{self.camera_id}] Redis detections publish skipped: {exc}")


class CameraManager:
    """
    Fair round-robin supervisor managing N CameraNode instances on a single
    shared VisionEngine. Guarantees every active camera receives scanning time.
    """

    def __init__(
        self,
        target_fps: float = 3.0,
        sync_interval_seconds: float = 10.0,
        event_callback: Optional[Callable[[dict], None]] = None,
    ) -> None:
        self.target_fps = target_fps
        self.sync_interval_seconds = sync_interval_seconds
        self.event_callback = event_callback
        self.nodes: Dict[str, CameraNode] = {}
        self.is_running = False
        self._last_sync = 0.0
        self.engine: Optional[VisionEngine] = None

    def sync_cameras_once(self) -> None:
        db = SessionLocal()
        try:
            cams = db.query(Camera).filter(Camera.is_active == True).all()
            desired = {c.id: c for c in cams if c.stream_url}
        finally:
            db.close()

        # Remove inactive or deleted cameras
        for cam_id in list(self.nodes.keys()):
            if cam_id not in desired:
                logger.info(f"[CameraManager] Removing CameraNode [{cam_id}]")
                node = self.nodes.pop(cam_id)
                node.stop_grabber()

        # Add new or update changed cameras
        for cam_id, cam in desired.items():
            existing = self.nodes.get(cam_id)
            if existing is None or existing.stream_url != cam.stream_url:
                if existing is not None:
                    existing.stop_grabber()
                self.nodes[cam_id] = CameraNode(
                    camera_id=cam.id,
                    name=cam.name,
                    stream_url=cam.stream_url,
                    physical_role=cam.physical_role or "ENTRY",
                    target_fps=self.target_fps,
                )
                logger.info(f"[CameraManager] Registered CameraNode [{cam.id}] ({cam.physical_role})")
            else:
                existing.name = cam.name
                existing.physical_role = (cam.physical_role or "ENTRY").upper()

    def _persist_results(self, node: CameraNode, results: Dict[str, Any]) -> None:
        db = SessionLocal()
        try:
            camera = db.query(Camera).filter(Camera.id == node.camera_id).first()
            if not camera:
                return

            now = datetime.now(timezone.utc)
            obs_dict: Dict[int, VehicleObservation] = {}

            for obs_info in results.get("observations", []):
                plate_crop_info = obs_info.get("plate_crop_info")
                crop_path_str = None
                if plate_crop_info and plate_crop_info.get("crop") is not None:
                    crop_path_str = crop_manager.update_best_crop(
                        camera_id=node.camera_id,
                        track_id=obs_info["track_id"],
                        plate_crop_info=plate_crop_info,
                    )

                obs = VehicleObservation(
                    camera_id=node.camera_id,
                    track_session_id=obs_info["session_id"],
                    local_track_id=obs_info["track_id"],
                    captured_at=now,
                    plate_crop_path=crop_path_str,
                    vehicle_conf=obs_info.get("vehicle_conf", 0.0),
                    plate_conf=(plate_crop_info.get("conf") if plate_crop_info else None),
                    direction=obs_info.get("direction"),
                    crossing_status="CROSSED" if obs_info.get("has_crossed") else "APPROACHING",
                )
                db.add(obs)
                db.commit()
                db.refresh(obs)
                obs_dict[obs_info["track_id"]] = obs

                plate_reading = None
                raw_text = None
                if plate_crop_info:
                    raw_text = plate_crop_info.get("raw_ocr") or plate_crop_info.get("normalized_plate")
                if plate_crop_info and raw_text:
                    plate_reading = PlateReading(
                        observation_id=obs.id,
                        raw_text=raw_text,
                        normalized_text=plate_crop_info.get("normalized_plate"),
                        confidence=plate_crop_info.get("ocr_conf", 0.0),
                        crop_quality_score=plate_crop_info.get("quality_score", 0.0),
                        is_valid_format=plate_crop_info.get("is_valid_format", False),
                    )
                    db.add(plate_reading)
                    db.commit()

                if str(camera.physical_role or "").upper() == "DOWNSTREAM":
                    reconcile_engine = ReconciliationEngine(db)
                    match_result = reconcile_engine.evaluate_downstream_observation(obs, plate_reading)
                    if match_result.get("matched") and self.event_callback:
                        self.event_callback({
                            "type": "HANDOFF_RECONCILED",
                            "camera_id": node.camera_id,
                            "match": match_result,
                        })

            for event in results.get("events", []):
                if event["event_type"] == "ENTRY_CROSSED":
                    plate = event.get("plate")
                    plate_conf = float(event.get("plate_conf") or 0.0)
                    is_valid = event.get("is_valid_format", False)
                    has_readable_plate = bool(plate and len(plate) >= 4 and (is_valid or plate_conf >= 0.45))
                    obs = obs_dict.get(event["track_id"])

                    identity_status = (
                        "IDENTIFIED" if (plate and is_valid)
                        else ("REVIEW_REQUIRED" if has_readable_plate else "HANDOFF_PENDING")
                    )
                    authorization_state = "REVIEW_REQUIRED"

                    if has_readable_plate:
                        auth_rec = db.query(AuthorizedVehicle).filter(
                            AuthorizedVehicle.registration_number == plate,
                            AuthorizedVehicle.is_active == True,
                        ).first()
                        authorization_state = "AUTHORIZED" if auth_rec else "NOT_MATCHED"

                    if (identity_status == "REVIEW_REQUIRED" or authorization_state != "AUTHORIZED") and obs and obs.plate_crop_path:
                        audit_filename = f"review_{node.camera_id}_{event['track_id']}_{uuid.uuid4().hex[:6]}.jpg"
                        disk_path = crop_manager.persist_to_disk_for_audit(obs.plate_crop_path, audit_filename)
                        if disk_path:
                            setattr(obs, "plate_crop_path", disk_path)

                    entry = VehicleEntryEvent(
                        registration_number=plate if has_readable_plate else None,
                        first_observed_at=now,
                        entry_confirmed_at=now,
                        identity_status=identity_status,
                        authorization_state=authorization_state,
                        resolution_method="DIRECT_ENTRY_OCR" if has_readable_plate else None,
                        primary_camera_id=node.camera_id,
                        primary_observation_id=obs.id if obs else None,
                    )
                    db.add(entry)
                    db.commit()
                    db.refresh(entry)

                    if not (plate and is_valid):
                        reconcile_engine = ReconciliationEngine(db)
                        reconcile_engine.create_pending_handoff(entry, node.camera_id, obs.id if obs else "")

                    cache.delete("cache:audit_summary")

                    if self.event_callback:
                        self.event_callback({
                            "type": "ENTRY_EVENT",
                            "id": entry.id,
                            "entry_id": entry.id,
                            "camera_id": node.camera_id,
                            "camera_name": camera.name,
                            "plate_number": entry.registration_number or "UNKNOWN",
                            "confidence": round(plate_conf, 2),
                            "entry_status": entry.authorization_state,
                            "identity_status": entry.identity_status,
                            "first_seen_at": now.isoformat(),
                        })
        except Exception as exc:
            logger.error(f"[CameraManager] Persist error for [{node.camera_id}]: {exc}", exc_info=True)
            db.rollback()
        finally:
            db.close()

    def run(self) -> None:
        self.is_running = True
        self.engine = VisionEngine.get_instance()
        logger.info(f"[CameraManager] Starting fair round-robin loop (target_fps={self.target_fps})")
        try:
            while self.is_running:
                now = time.time()
                if now - self._last_sync >= self.sync_interval_seconds:
                    try:
                        self.sync_cameras_once()
                    except Exception as exc:
                        logger.error(f"[CameraManager] Sync error: {exc}")
                    self._last_sync = now

                active_nodes: List[CameraNode] = list(self.nodes.values())
                if not active_nodes:
                    time.sleep(0.5)
                    continue

                did_work = False
                for node in active_nodes:
                    if not self.is_running:
                        break
                    results = node.process_tick(self.engine)
                    if results is not None:
                        did_work = True
                        self._persist_results(node, results)

                if not did_work:
                    time.sleep(0.05)
        finally:
            self.stop_all()

    def stop_all(self) -> None:
        self.is_running = False
        for node in list(self.nodes.values()):
            node.stop_grabber()
        self.nodes.clear()
        logger.info("[CameraManager] All CameraNodes stopped.")

