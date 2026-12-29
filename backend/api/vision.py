import uuid
import random
import tempfile
import threading
import asyncio
from pathlib import Path
from datetime import datetime
from typing import Optional, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, Response, Header, UploadFile, File, status
from sqlalchemy.orm import Session
from pydantic import BaseModel

from backend.core.config import settings
from backend.core.database import get_db
from backend.core.cache import cache
from backend.core.ws_manager import ws_manager
from backend.core.auth import get_current_user
from backend.models.camera import Camera
from backend.models.observation import VehicleObservation, PlateReading
from backend.models.entry import VehicleEntryEvent
from backend.models.authorized import AuthorizedVehicle
from backend.reconciliation.engine import ReconciliationEngine
from backend.vision.ocr_reader import IndianPlateNormalizer
from backend.ingestion.crop_manager import crop_manager

router = APIRouter(prefix="/api/vision", tags=["Vision Ingestion Pipeline"])


def _verify_vision_ingestion_auth(
    x_vision_secret: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None)
) -> None:
    """Ensures edge vision nodes or administrators are authorized to push detections."""
    if settings.ENVIRONMENT.lower() == "development":
        return

    # Check shared edge secret or valid operator Bearer token
    if x_vision_secret and (
        (settings.VISION_INGEST_SECRET and x_vision_secret == settings.VISION_INGEST_SECRET)
        or (not settings.VISION_INGEST_SECRET and x_vision_secret == settings.JWT_SECRET_KEY)
    ):
        return

    if authorization and authorization.startswith("Bearer "):
        user = get_current_user(authorization=authorization)
        role = (user.get("role") or "").lower()
        if role in ["admin", "guard"] or user.get("is_superadmin"):
            return

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Unauthorized: Camera node secret or operator Bearer token required for observation ingestion."
    )

class ObservationIngestPayload(BaseModel):
    camera_id: str
    track_session_id: Optional[str] = None
    local_track_id: int
    vehicle_conf: float = 0.85
    plate_conf: Optional[float] = None
    direction: Optional[str] = "INBOUND"
    crossing_status: str = "CROSSED"  # APPROACHING, CROSSED
    raw_plate_text: Optional[str] = None
    crop_quality_score: float = 0.80

class SimulationPayload(BaseModel):
    plate_number: Optional[str] = None
    camera_id: Optional[str] = "gate-cam-1"
    status: Optional[str] = None
    reason: Optional[str] = None

@router.post("/ingest_observation")
async def ingest_observation(
    payload: ObservationIngestPayload,
    db: Session = Depends(get_db),
    _auth: None = Depends(_verify_vision_ingestion_auth)
):
    """
    Ingests vehicle and plate observations from camera vision runners.
    Automatically handles entry line events, authorization lookup, and cross-camera handoffs.
    """
    camera = db.query(Camera).filter(Camera.id == payload.camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail=f"Camera '{payload.camera_id}' not found in registry")

    session_id = payload.track_session_id or f"sess_{payload.camera_id}_{payload.local_track_id}_{uuid.uuid4().hex[:6]}"
    now = datetime.utcnow()

    # 1. Store observation
    obs = VehicleObservation(
        camera_id=payload.camera_id,
        track_session_id=session_id,
        local_track_id=payload.local_track_id,
        captured_at=now,
        vehicle_conf=payload.vehicle_conf,
        plate_conf=payload.plate_conf,
        direction=payload.direction,
        crossing_status=payload.crossing_status
    )
    db.add(obs)
    db.flush()

    # 2. Store plate reading if present
    plate_reading = None
    if payload.raw_plate_text:
        normalized, is_valid, ptype = IndianPlateNormalizer.validate_and_normalize(payload.raw_plate_text)
        plate_reading = PlateReading(
            observation_id=obs.id,
            raw_text=payload.raw_plate_text,
            normalized_text=normalized,
            confidence=payload.plate_conf or 0.85,
            crop_quality_score=payload.crop_quality_score,
            is_valid_format=is_valid,
            model_version="v1.0"
        )
        db.add(plate_reading)
        db.flush()

    # 3. Handle Downstream Reconciliation if this is a downstream camera
    if camera.physical_role == "DOWNSTREAM":
        reconcile_engine = ReconciliationEngine(db)
        match_result = reconcile_engine.evaluate_downstream_observation(obs, plate_reading)
        db.commit()
        return {
            "status": "downstream_processed",
            "observation_id": obs.id,
            "reconciliation": match_result
        }

    # 4. Handle Entry Camera Crossing
    if str(camera.physical_role or "").upper() in ("ENTRY", "ENTRY_GATE") and payload.crossing_status == "CROSSED":
        clean_plate = plate_reading.normalized_text if (plate_reading and plate_reading.is_valid_format) else None
        
        identity_status = "IDENTIFIED" if clean_plate else "HANDOFF_PENDING"
        authorization_state = "REVIEW_REQUIRED"

        if clean_plate:
            auth = db.query(AuthorizedVehicle).filter(
                AuthorizedVehicle.registration_number == clean_plate,
                AuthorizedVehicle.is_active == True
            ).first()
            authorization_state = "AUTHORIZED" if auth else "NOT_MATCHED"

        entry_event = VehicleEntryEvent(
            registration_number=clean_plate,
            first_observed_at=now,
            entry_confirmed_at=now,
            identity_status=identity_status,
            authorization_state=authorization_state,
            resolution_method="DIRECT_ENTRY_OCR" if clean_plate else None,
            primary_camera_id=camera.id,
            primary_observation_id=obs.id
        )
        db.add(entry_event)
        db.commit()
        db.refresh(entry_event)

        # Invalidate summary cache
        cache.delete("cache:audit_summary")

        # Broadcast live event to all connected WebSocket clients
        ws_event = {
            "id": entry_event.id,
            "plate_number": clean_plate or "UNKNOWN",
            "confidence": payload.plate_conf or 0.94,
            "entry_status": authorization_state,
            "review_reason": "Automated OCR Clearance" if authorization_state == "AUTHORIZED" else "Plate Not Registered",
            "first_seen_at": now.isoformat(),
            "camera_name": camera.name,
            "camera_id": camera.id
        }
        await ws_manager.broadcast(ws_event)

        # If unreadable plate at entry, trigger handoff creation
        if not clean_plate:
            reconcile_engine = ReconciliationEngine(db)
            handoff = reconcile_engine.create_pending_handoff(entry_event, camera.id, obs.id)
            return {
                "status": "entry_crossed_handoff_pending",
                "entry_id": entry_event.id,
                "handoff_created": handoff is not None,
                "observation_id": obs.id
            }

        return {
            "status": "entry_crossed_identified",
            "entry_id": entry_event.id,
            "plate": clean_plate,
            "authorization": authorization_state
        }

    db.commit()
    return {"status": "observation_recorded", "observation_id": obs.id}


def _require_simulation_operator(current_user: Dict[str, Any]) -> str:
    role = (current_user.get("role") or "").lower()
    if role not in ["admin", "guard"] and not current_user.get("is_superadmin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access denied: Role '{role}' cannot trigger simulated ingress events."
        )
    return role


@router.post("/simulate")
async def simulate_ingress(
    payload: Optional[SimulationPayload] = None,
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """
    Triggers a live vehicle arrival event simulation.
    Requires operator privileges ('admin' or 'guard').
    Persists the entry event in the database and broadcasts to all WebSocket clients.
    """
    _require_simulation_operator(current_user)
    DEMO_POOL = [
        {"plate": "MP07AB1234", "role": "STUDENT", "owner": "Rajesh Gupta", "person": "Arin Gupta (Student)", "desc": "Annual Pass Verified"},
        {"plate": "MP07CD5678", "role": "FACULTY", "owner": "Priya Sharma", "person": "Priya Sharma (Faculty)", "desc": "Faculty Clearance Granted"},
        {"plate": "MP07EF9012", "role": "FACULTY", "owner": "Dr. Amit Verma", "person": "Dr. Amit Verma (HOD)", "desc": "Faculty Gate Clearance"},
        {"plate": "MP07XY9999", "role": "UNKNOWN", "owner": "Unregistered Visitor", "person": "Guest Driver", "desc": "Unlisted Vehicle Alert"},
        {"plate": "MP07GH3456", "role": "STUDENT", "owner": "Rohan Singh", "person": "Rohan Singh (Student)", "desc": "Permit Inspection Required"}
    ]

    selected = random.choice(DEMO_POOL)
    target_plate = (payload and payload.plate_number) or selected["plate"]
    clean_plate = IndianPlateNormalizer.clean_text(target_plate)

    cam_id = (payload and payload.camera_id) or "gate-cam-1"
    camera = db.query(Camera).filter(Camera.id == cam_id).first()
    if not camera:
        # Auto-provision camera if not already in DB
        camera = Camera(
            id=cam_id,
            name="Gate 1 - Main Ingress",
            physical_role="ENTRY",
            is_active=True
        )
        db.add(camera)
        db.flush()

    # Check authorized vehicle
    auth = db.query(AuthorizedVehicle).filter(
        AuthorizedVehicle.registration_number == clean_plate,
        AuthorizedVehicle.is_active == True
    ).first()

    auth_state = "AUTHORIZED" if auth else "NOT_MATCHED"
    if payload and payload.status:
        auth_state = payload.status

    now = datetime.utcnow()
    entry = VehicleEntryEvent(
        registration_number=clean_plate,
        first_observed_at=now,
        entry_confirmed_at=now,
        identity_status="IDENTIFIED" if auth_state == "AUTHORIZED" else "REVIEW_REQUIRED",
        authorization_state=auth_state,
        resolution_method="DIRECT_ENTRY_OCR",
        primary_camera_id=camera.id
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)

    # Invalidate cached summary so counts refresh immediately
    cache.delete("cache:audit_summary")

    event_data = {
        "id": entry.id,
        "plate_number": clean_plate,
        "confidence": 0.98,
        "entry_status": auth_state,
        "review_reason": (payload and payload.reason) or (auth.notes if auth else selected["desc"]),
        "first_seen_at": now.isoformat(),
        "camera_name": camera.name,
        "camera_id": camera.id,
        "owner_name": auth.owner_name if auth else selected["owner"],
        "associated_person": auth.owner_name if auth else selected["person"]
    }

    try:
        await ws_manager.broadcast(event_data)
    except Exception as e:
        print(f"WS Broadcast error: {e}")

    return {
        "status": "simulation_triggered",
        "entry": event_data
    }


@router.get("/crops/{crop_ref:path}")
def get_plate_crop(crop_ref: str):
    """
    Serves cropped plate images directly from Redis / Memory cache,
    or falls back to static disk files if archived for audit.
    """
    data = crop_manager.get_crop_bytes(crop_ref)
    if data:
        return Response(content=data, media_type="image/jpeg")

    clean_ref = crop_ref.replace("\\", "/")
    if clean_ref.startswith("static/"):
        static_root = (settings.BASE_DIR / "backend" / "static").resolve()
        disk_path = (settings.BASE_DIR / "backend" / clean_ref).resolve()
        # Security: Prevent directory traversal outside backend/static
        try:
            if not disk_path.is_relative_to(static_root):
                raise HTTPException(status_code=403, detail="Access denied: path outside authorized static directory")
        except AttributeError:
            # Fallback for Python < 3.9 path compatibility if needed
            if not str(disk_path).startswith(str(static_root)):
                raise HTTPException(status_code=403, detail="Access denied: path outside authorized static directory")

        if disk_path.exists() and disk_path.is_file():
            with open(disk_path, "rb") as f:
                return Response(content=f.read(), media_type="image/jpeg")

    raise HTTPException(status_code=404, detail="Crop image expired or not found")


# --- Ad-hoc Image Frame & Recorded Video Scanning Endpoints ---

_adhoc_tracker = None
_adhoc_tracker_lock = threading.Lock()


def _get_adhoc_tracker():
    """Returns a lazy singleton tracker for laptop webcam / uploaded video scans."""
    global _adhoc_tracker
    with _adhoc_tracker_lock:
        if _adhoc_tracker is None:
            from backend.vision.tracker import CameraVisionTracker
            from backend.ingestion.stream_worker import _resolve_device
            if not settings.WEIGHTS_PATH.exists():
                raise HTTPException(
                    status_code=503,
                    detail=f"YOLO weights file not found: {settings.WEIGHTS_PATH}",
                )
            device = settings.VISION_DEVICE if settings.VISION_DEVICE != "auto" else _resolve_device()
            _adhoc_tracker = CameraVisionTracker(
                camera_id="ADHOC-SCAN",
                weights_path=settings.WEIGHTS_PATH,
                conf_threshold=min(settings.DETECTION_CONF_THRESHOLD, 0.22),
                device=device,
                enable_ocr=True,
                imgsz=settings.DETECTION_IMGSZ,
                ocr_min_interval=0.0,
                enable_central_zoom=True,
            )
        return _adhoc_tracker


def _decode_image_bytes(image_bytes: bytes):
    import cv2
    import numpy as np
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if frame is None or frame.size == 0:
        raise HTTPException(status_code=400, detail="Invalid image file or unable to decode frame.")
    return frame


@router.post("/scan-frame")
async def scan_single_frame(
    file: UploadFile = File(...),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Scans a single uploaded JPEG/PNG frame (e.g. from the browser laptop webcam)
    through the full YOLO + dual-tier OCR pipeline and returns detected plates.
    """
    image_bytes = await file.read()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="Empty image upload.")
    if len(image_bytes) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Image too large (max 10 MB).")

    def _run_scan():
        from backend.vision.frame_snapshot import capture_frame_snapshot
        frame = _decode_image_bytes(image_bytes)
        tracker = _get_adhoc_tracker()
        with _adhoc_tracker_lock:
            snap = capture_frame_snapshot(frame, "LAPTOP-WEBCAM", int(datetime.utcnow().timestamp() * 1000) % 1000000, source="webcam")
            return tracker.process_snapshot(snap)

    results = await asyncio.to_thread(_run_scan)
    return {
        "status": "ok",
        "vehicles": results.get("vehicles", []),
        "plates": results.get("plates", []),
        "detected_plates": [
            {
                "plate": p["resolved"],
                "conf": round(float(p.get("conf") or 0.0), 3),
                "is_valid": bool(p.get("is_valid")),
                "is_latched": bool(p.get("is_latched")),
                "box": p.get("box"),
            }
            for p in results.get("plates", [])
            if p.get("resolved")
        ],
    }


ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".avi", ".mkv", ".mov", ".m4v", ".webm"}


@router.post("/scan-video")
async def scan_uploaded_video(
    file: UploadFile = File(...),
    max_samples: int = 20,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Accepts an uploaded recorded video file (.mp4/.avi/.mkv/.mov/.m4v/.webm),
    samples up to `max_samples` evenly spaced frames, runs the full ANPR pipeline,
    returns detected vehicles/plates, and deletes the temporary file immediately.
    """
    _require_simulation_operator(current_user)
    filename = file.filename or "upload.mp4"
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported video format '{ext}'. Allowed: {sorted(ALLOWED_VIDEO_EXTENSIONS)}",
        )

    max_samples = max(1, min(int(max_samples), 60))
    video_bytes = await file.read()
    if not video_bytes:
        raise HTTPException(status_code=400, detail="Empty video upload.")
    if len(video_bytes) > 100 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Video too large (max 100 MB).")

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
            tmp.write(video_bytes)
            tmp_path = Path(tmp.name)

        def _process_video():
            import cv2
            from backend.vision.frame_snapshot import capture_frame_snapshot

            cap = cv2.VideoCapture(str(tmp_path))
            if not cap.isOpened():
                raise HTTPException(status_code=400, detail="Unable to open uploaded video stream.")

            try:
                total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
                fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
                w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
                h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
                step = max(1, total // max_samples) if total > 0 else 1

                tracker = _get_adhoc_tracker()
                unique_plates: Dict[str, Dict[str, Any]] = {}
                frame_summaries = []
                sampled = 0

                with _adhoc_tracker_lock:
                    for idx in range(0, max(total, 1), step):
                        if sampled >= max_samples:
                            break
                        cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
                        ret, frame = cap.read()
                        if not ret or frame is None:
                            continue
                        sampled += 1
                        snap = capture_frame_snapshot(frame, "UPLOAD-VIDEO", idx, source="file")
                        res = tracker.process_snapshot(snap)
                        plates = res.get("plates", [])
                        frame_plates = []
                        for p in plates:
                            txt = p.get("resolved")
                            if txt:
                                entry = {
                                    "plate": txt,
                                    "conf": round(float(p.get("conf") or 0.0), 3),
                                    "is_valid": bool(p.get("is_valid")),
                                    "is_latched": bool(p.get("is_latched")),
                                    "frame_idx": idx,
                                    "time_sec": round(idx / max(fps, 1.0), 2),
                                }
                                frame_plates.append(entry)
                                existing = unique_plates.get(txt)
                                if existing is None or entry["conf"] > existing["conf"]:
                                    unique_plates[txt] = entry
                        frame_summaries.append({
                            "frame_idx": idx,
                            "time_sec": round(idx / max(fps, 1.0), 2),
                            "vehicles_count": len(res.get("vehicles", [])),
                            "plates_count": len(plates),
                            "resolved": frame_plates,
                        })

                return {
                    "status": "completed",
                    "video": {
                        "filename": filename,
                        "resolution": f"{w}x{h}",
                        "fps": round(fps, 2),
                        "total_frames": total,
                        "sampled_frames": sampled,
                    },
                    "detected_plates": sorted(unique_plates.values(), key=lambda x: x["conf"], reverse=True),
                    "frames": frame_summaries,
                }
            finally:
                cap.release()

        return await asyncio.to_thread(_process_video)
    finally:
        if tmp_path is not None and tmp_path.exists():
            try:
                tmp_path.unlink()
            except Exception:
                pass
