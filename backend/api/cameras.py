import time
from typing import List, Optional, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, Header, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.core.config import settings
from backend.core.database import get_db, engine
from backend.core.auth import (
    get_current_user,
    get_optional_current_user,
    create_access_token,
    decode_access_token,
)
from backend.models.camera import Camera, CameraTopology
from backend.models.observation import VehicleObservation
from backend.models.entry import VehicleEntryEvent, HandoffEvent
from backend.schemas.camera import (
    CameraCreate,
    CameraUpdate,
    CameraResponse,
    TopologyCreate,
    TopologyUpdate,
    TopologyResponse,
)
from backend.ingestion.stream_pool import (
    camera_stream_pool,
    probe_camera_connection,
    normalize_stream_source,
    validate_stream_source_security,
    is_public_rtsp_url,
)

router = APIRouter(prefix="/api/cameras", tags=["Cameras & Topology"])


def _require_operator_role(current_user: Dict[str, Any]) -> str:
    """Enforces that the invoking user has administrative or guard privileges."""
    role = (current_user.get("role") or "").lower()
    if role not in ["admin", "guard"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access denied: Role '{role}' is not authorized to modify camera infrastructure."
        )
    return role


class CameraConnectionTestPayload(BaseModel):
    stream_url: str
    timeout: Optional[float] = 3.0


# --- Live Stream & Connection Testing Endpoints ---

@router.post("/test-connection")
def test_camera_connection(
    payload: CameraConnectionTestPayload,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user)
):
    """
    Probes an RTSP stream URL or Network Camera IP with zero UI freeze.
    Performs security check, socket pre-flight, and frame capture diagnostics.
    Public RTSP URLs (rtsp:// / rtsps:// without credentials) are allowed without
    authentication for testing purposes.
    """
    validate_stream_source_security(payload.stream_url)
    if not is_public_rtsp_url(payload.stream_url):
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication credentials were not provided."
            )
        _require_operator_role(current_user)
    return probe_camera_connection(payload.stream_url, timeout_seconds=payload.timeout or 3.0)


@router.get("/telemetry")
def get_cameras_telemetry(
    db: Session = Depends(get_db),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    """
    Returns detailed per-camera telemetry (stream state, protocol, public RTSP flag,
    observation/entry counts, topology routes) and system pipeline parameters.
    """
    cameras = db.query(Camera).all()
    topologies = db.query(CameraTopology).all()

    obs_rows = (
        db.query(
            VehicleObservation.camera_id,
            func.count(VehicleObservation.id).label("obs_count"),
            func.max(VehicleObservation.captured_at).label("last_seen"),
        )
        .group_by(VehicleObservation.camera_id)
        .all()
    )
    obs_map = {
        row.camera_id: {
            "observation_count": int(row.obs_count or 0),
            "last_seen_at": row.last_seen.isoformat() if row.last_seen else None,
        }
        for row in obs_rows
    }

    entry_rows = (
        db.query(
            VehicleEntryEvent.primary_camera_id,
            func.count(VehicleEntryEvent.id).label("entry_count"),
        )
        .group_by(VehicleEntryEvent.primary_camera_id)
        .all()
    )
    entry_map = {row.primary_camera_id: int(row.entry_count or 0) for row in entry_rows}

    role = (current_user.get("role") or "").lower() if current_user else ""
    is_operator = bool(current_user and (role in ["admin", "guard"] or current_user.get("is_superadmin")))

    camera_details = []
    for cam in cameras:
        pool_info = camera_stream_pool.get_camera_telemetry(cam.id, cam.stream_url)
        stream_url_display = cam.stream_url if is_operator else _mask_stream_url(cam.stream_url)

        outbound_routes = [
            {
                "id": t.id,
                "target_camera_id": t.destination_camera_id,
                "min_travel_sec": t.expected_travel_time_min,
                "max_travel_sec": t.expected_travel_time_max,
                "route_metadata": t.route_metadata,
            }
            for t in topologies
            if t.source_camera_id == cam.id
        ]
        inbound_routes = [
            {
                "id": t.id,
                "source_camera_id": t.source_camera_id,
                "min_travel_sec": t.expected_travel_time_min,
                "max_travel_sec": t.expected_travel_time_max,
                "route_metadata": t.route_metadata,
            }
            for t in topologies
            if t.destination_camera_id == cam.id
        ]

        obs_info = obs_map.get(cam.id, {"observation_count": 0, "last_seen_at": None})
        camera_details.append({
            "id": cam.id,
            "name": cam.name,
            "stream_url": stream_url_display,
            "physical_role": cam.physical_role,
            "location_description": cam.location_description,
            "is_active": cam.is_active,
            "created_at": cam.created_at.isoformat() if cam.created_at else None,
            **pool_info,
            "observation_count": obs_info["observation_count"],
            "last_seen_at": obs_info["last_seen_at"],
            "entry_count": entry_map.get(cam.id, 0),
            "outbound_routes": outbound_routes,
            "inbound_routes": inbound_routes,
        })

    return {
        "cameras": camera_details,
        "pipeline": {
            "weights_file": settings.WEIGHTS_PATH.name,
            "weights_present": settings.WEIGHTS_PATH.exists(),
            "detection_conf_threshold": settings.DETECTION_CONF_THRESHOLD,
            "plate_quality_min_score": settings.PLATE_QUALITY_MIN_SCORE,
            "crop_retention_hours": settings.CROP_RETENTION_HOURS,
            "environment": settings.ENVIRONMENT,
            "database_backend": "PostgreSQL" if "postgresql" in str(engine.url) else "SQLite (WAL)",
            "total_topology_routes": len(topologies),
        },
    }


@router.post("/{camera_id}/ping")
def ping_camera_node(
    camera_id: str,
    timeout: float = 3.0,
    db: Session = Depends(get_db),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    """
    Performs a live network/stream probe against a registered camera node and returns
    real measured latency (ms), resolution, FPS, diagnostics, and preview thumbnail.
    """
    cam = db.query(Camera).filter(Camera.id == camera_id).first()
    if not cam:
        raise HTTPException(status_code=404, detail=f"Camera with ID '{camera_id}' not found")

    if not cam.stream_url:
        return {
            "success": False,
            "camera_id": cam.id,
            "protocol": "UNCONFIGURED",
            "latency_ms": 0.0,
            "error": "No stream_url configured for this camera node.",
            "diagnostics": ["Edit or recreate this camera node with a valid RTSP or HTTP stream URL."],
        }

    if not is_public_rtsp_url(cam.stream_url):
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication credentials were not provided.",
            )
        _require_operator_role(current_user)

    result = probe_camera_connection(cam.stream_url, timeout_seconds=timeout)
    result["camera_id"] = cam.id
    result["is_public_rtsp"] = is_public_rtsp_url(cam.stream_url)
    # Never leak embedded credentials in ping response for non-operators
    role = (current_user.get("role") or "").lower() if current_user else ""
    is_operator = bool(current_user and (role in ["admin", "guard"] or current_user.get("is_superadmin")))
    if not is_operator and "normalized_url" in result:
        result["normalized_url"] = _mask_stream_url(result["normalized_url"])
    return result


def _verify_stream_access(
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None),
) -> None:
    """
    Allows camera frame/stream/detections access via either Bearer header
    or short-lived signed `?token=` query parameter (for browser <img> tags).
    In development mode, unauthenticated local testing remains allowed.
    """
    if authorization and authorization.startswith("Bearer "):
        decode_access_token(authorization.split(" ", 1)[1])
        return
    if token:
        decode_access_token(token)
        return
    if settings.ENVIRONMENT.lower() != "production":
        return
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication token required to access camera streams.",
    )


@router.get("/stream-token")
def issue_stream_token(current_user: Dict[str, Any] = Depends(get_current_user)):
    """Issues a short-lived (1 hour) JWT token for embedding MJPEG <img> streams."""
    token = create_access_token(
        {"sub": current_user.get("email", "stream-viewer"), "scope": "stream"},
        expires_delta=3600,
    )
    return {"token": token, "expires_in": 3600}


@router.get("/{camera_id}/detections")
def get_camera_detections(
    camera_id: str,
    db: Session = Depends(get_db),
    _auth: None = Depends(_verify_stream_access),
):
    """Returns latest live ANPR vehicle/plate detections and recent scanned plates for a camera."""
    cam = db.query(Camera).filter(Camera.id == camera_id).first()
    if not cam:
        raise HTTPException(status_code=404, detail=f"Camera with ID '{camera_id}' not found")

    in_mem = camera_stream_pool.get_camera_detections(camera_id)
    if in_mem and (in_mem.get("plates") or in_mem.get("recent_plates")):
        return in_mem

    # In production, vision-worker runs separately and publishes live detections to Redis
    try:
        from backend.core.cache import cache
        cached = cache.get_json(f"cache:camera_detections:{camera_id}")
        if cached and isinstance(cached, dict):
            return cached
    except Exception:
        pass

    # Fallback: latest persisted PlateReading rows for this camera from PostgreSQL
    try:
        from backend.models.observation import PlateReading, VehicleObservation
        rows = (
            db.query(PlateReading, VehicleObservation)
            .join(VehicleObservation, PlateReading.observation_id == VehicleObservation.id)
            .filter(VehicleObservation.camera_id == camera_id)
            .order_by(PlateReading.created_at.desc())
            .limit(8)
            .all()
        )
        recent = []
        seen = set()
        non_plate_words = {
            "SUBSCRIBE", "FOLLOW", "COMMENT", "CHANNEL", "YOUTUBE", "LIKE",
            "SHARE", "SAFEPRO", "CAMERA", "NUMBER", "PLATE", "NUMBERPLATE",
            "DETECTED", "ANPR", "CCTV", "STREAM", "LIVE", "VIDEO",
        }
        for reading, _obs in rows:
            txt = (reading.normalized_text or reading.raw_text or "").strip().upper()
            conf = round(float(reading.confidence or 0.0), 3)
            is_valid = bool(reading.is_valid_format)
            if not txt or txt in seen or txt in non_plate_words:
                continue
            if not (any(ch.isalpha() for ch in txt) and any(ch.isdigit() for ch in txt)):
                continue
            if (is_valid and conf < 0.42) or (not is_valid and (len(txt) < 7 or len(txt) > 10 or conf < 0.52)):
                continue
            seen.add(txt)
            recent.append({
                "plate": txt,
                "resolved": txt,
                "conf": conf,
                "valid": is_valid,
                "seen_at": reading.created_at.strftime("%H:%M:%S") if reading.created_at else "",
            })
        return {
            "camera_id": camera_id,
            "vehicles": [],
            "plates": recent[:3],
            "recent_plates": recent,
            "source": "db_fallback",
        }
    except Exception:
        return in_mem


@router.get("/{camera_id}/frame")
def get_camera_live_frame(
    camera_id: str,
    db: Session = Depends(get_db),
    _auth: None = Depends(_verify_stream_access),
):
    """
    Returns the latest single live JPEG frame snapshot for a registered camera.
    Falls back gracefully to a surveillance HUD test frame if camera is offline.
    """
    cam = db.query(Camera).filter(Camera.id == camera_id).first()
    if not cam:
        raise HTTPException(status_code=404, detail=f"Camera with ID '{camera_id}' not found")

    if cam.stream_url:
        camera_stream_pool.register_camera(cam.id, cam.stream_url, cam.name)

    jpeg_bytes = camera_stream_pool.get_frame_jpeg_bytes(camera_id, quality=80)
    return Response(
        content=jpeg_bytes,
        media_type="image/jpeg",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"}
    )


@router.get("/{camera_id}/stream")
async def stream_camera_mjpeg(
    camera_id: str,
    request: Request,
    db: Session = Depends(get_db),
    _auth: None = Depends(_verify_stream_access),
):
    """
    Streams live low-latency MJPEG video for any registered camera.
    Embeddable in any web browser via standard <img> tag.
    """
    import asyncio
    cam = db.query(Camera).filter(Camera.id == camera_id).first()
    if not cam:
        raise HTTPException(status_code=404, detail=f"Camera with ID '{camera_id}' not found")

    if cam.stream_url:
        camera_stream_pool.register_camera(cam.id, cam.stream_url, cam.name)

    async def frame_generator():
        target_delay = 1.0 / 20.0  # ~20 FPS stream
        while not await request.is_disconnected():
            jpeg_bytes = await asyncio.to_thread(camera_stream_pool.get_frame_jpeg_bytes, camera_id, 70)
            if jpeg_bytes:
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n" + jpeg_bytes + b"\r\n"
                )
            await asyncio.sleep(target_delay)

    return StreamingResponse(
        frame_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"}
    )


def _mask_stream_url(url: Optional[str]) -> Optional[str]:
    """Masks embedded credentials in RTSP or HTTP stream URLs."""
    if not url or "@" not in url:
        return url
    parts = url.split("@", 1)
    prefix = parts[0]
    if "://" in prefix:
        proto, _ = prefix.split("://", 1)
        return f"{proto}://***:***@{parts[1]}"
    return f"***:***@{parts[1]}"


# --- Topology Routes ---

@router.get("/topology", response_model=List[TopologyResponse])
def list_topology(
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    return db.query(CameraTopology).all()


@router.post("/topology", response_model=TopologyResponse)
def create_topology(
    payload: TopologyCreate,
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    _require_operator_role(current_user)
    source = db.query(Camera).filter(Camera.id == payload.source_camera_id).first()
    dest = db.query(Camera).filter(Camera.id == payload.destination_camera_id).first()
    if not source or not dest:
        raise HTTPException(status_code=404, detail="Source or Destination camera ID not found")

    topo = CameraTopology(**payload.model_dump())
    db.add(topo)
    db.commit()
    return topo


@router.patch("/topology/{topology_id}", response_model=TopologyResponse)
def update_topology(
    topology_id: int,
    payload: TopologyUpdate,
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    _require_operator_role(current_user)
    topo = db.query(CameraTopology).filter(CameraTopology.id == topology_id).first()
    if not topo:
        raise HTTPException(status_code=404, detail=f"Topology route with ID {topology_id} not found")

    update_data = payload.model_dump(exclude_unset=True)

    new_min = update_data.get("expected_travel_time_min", topo.expected_travel_time_min)
    new_max = update_data.get("expected_travel_time_max", topo.expected_travel_time_max)
    if new_min is not None and new_max is not None and new_min > new_max:
        raise HTTPException(
            status_code=400,
            detail="expected_travel_time_min cannot be greater than expected_travel_time_max"
        )

    for field, value in update_data.items():
        setattr(topo, field, value)

    db.commit()
    db.refresh(topo)
    return topo


@router.delete("/topology/{topology_id}")
def delete_topology(
    topology_id: int,
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    _require_operator_role(current_user)
    topo = db.query(CameraTopology).filter(CameraTopology.id == topology_id).first()
    if not topo:
        raise HTTPException(status_code=404, detail=f"Topology route with ID {topology_id} not found")

    db.delete(topo)
    db.commit()
    return {"status": "deleted", "id": topology_id}


# --- Camera CRUD Routes ---

@router.get("", response_model=List[CameraResponse])
def list_cameras(
    db: Session = Depends(get_db),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user)
):
    cameras = db.query(Camera).all()
    role = (current_user.get("role") or "").lower() if current_user else ""
    is_operator = bool(current_user and (role in ["admin", "guard"] or current_user.get("is_superadmin")))
    if not is_operator:
        # Prevent credential leakage: mask passwords in RTSP URLs for non-operators
        sanitized = []
        for c in cameras:
            cam_dict = CameraResponse.model_validate(c).model_dump()
            cam_dict["stream_url"] = _mask_stream_url(cam_dict.get("stream_url"))
            sanitized.append(cam_dict)
        return sanitized
    return cameras


@router.post("", response_model=CameraResponse)
def create_camera(
    payload: CameraCreate,
    db: Session = Depends(get_db),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user)
):
    data = payload.model_dump()
    stream_url = data.get("stream_url")
    if stream_url:
        validate_stream_source_security(stream_url)

    if not (stream_url and is_public_rtsp_url(stream_url)):
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication credentials were not provided."
            )
        _require_operator_role(current_user)

    existing = db.query(Camera).filter(Camera.id == payload.id).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Camera with ID '{payload.id}' already exists")

    if stream_url:
        data["stream_url"] = normalize_stream_source(stream_url)

    camera = Camera(**data)
    db.add(camera)
    db.commit()
    db.refresh(camera)

    if camera.stream_url:
        camera_stream_pool.register_camera(camera.id, camera.stream_url, camera.name)
        if camera.is_active and settings.ENABLE_IN_PROCESS_ANPR:
            camera_stream_pool.start_camera_worker(camera.id)

    return camera


@router.patch("/{camera_id}", response_model=CameraResponse)
def update_camera(
    camera_id: str,
    payload: CameraUpdate,
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    _require_operator_role(current_user)
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail=f"Camera with ID '{camera_id}' not found")

    update_data = payload.model_dump(exclude_unset=True)
    if "stream_url" in update_data and update_data["stream_url"]:
        validate_stream_source_security(update_data["stream_url"])
        update_data["stream_url"] = normalize_stream_source(update_data["stream_url"])

    for field, value in update_data.items():
        setattr(camera, field, value)

    db.commit()
    db.refresh(camera)

    if camera.stream_url:
        camera_stream_pool.register_camera(camera.id, camera.stream_url, camera.name)
        if camera.is_active and settings.ENABLE_IN_PROCESS_ANPR:
            camera_stream_pool.start_camera_worker(camera.id)
        elif not camera.is_active:
            camera_stream_pool.unregister_camera(camera.id)

    return camera


PREEXISTING_TEST_CAMERA_IDS = {
    "CAM-GATE-01",
    "CAM-DOWNSTREAM-01",
    "CAM-DOWNSTREAM-02",
    "CAM-EXIT-01",
    "gate-cam-1",
    "gate-cam-2",
    "corridor-cam-1",
    "parking-cam-1",
}


def _delete_camera_and_dependencies(db: Session, camera: Camera) -> None:
    """Safely deletes a camera and all foreign-key-dependent rows."""
    camera_id = camera.id
    camera_stream_pool.unregister_camera(camera_id)

    # 1. Remove topology routes referencing this camera
    db.query(CameraTopology).filter(
        (CameraTopology.source_camera_id == camera_id) |
        (CameraTopology.destination_camera_id == camera_id)
    ).delete(synchronize_session=False)

    # 2. Nullify matched_camera_id in handoffs and delete handoffs/entries originated at this camera
    db.query(HandoffEvent).filter(
        HandoffEvent.matched_camera_id == camera_id
    ).update({HandoffEvent.matched_camera_id: None}, synchronize_session=False)

    db.query(HandoffEvent).filter(
        HandoffEvent.source_camera_id == camera_id
    ).delete(synchronize_session=False)

    entry_ids = [
        e.id for e in db.query(VehicleEntryEvent.id).filter(
            VehicleEntryEvent.primary_camera_id == camera_id
        ).all()
    ]
    if entry_ids:
        db.query(HandoffEvent).filter(
            HandoffEvent.entry_event_id.in_(entry_ids)
        ).delete(synchronize_session=False)
        db.query(VehicleEntryEvent).filter(
            VehicleEntryEvent.id.in_(entry_ids)
        ).delete(synchronize_session=False)

    # 3. Delete camera (cascades to VehicleObservation & PlateReading)
    db.delete(camera)


def cleanup_preexisting_test_cameras(db: Session) -> int:
    """Removes pre-seeded demo/test cameras while preserving manually added cameras."""
    test_cams = db.query(Camera).filter(Camera.id.in_(PREEXISTING_TEST_CAMERA_IDS)).all()
    if not test_cams:
        return 0
    for cam in test_cams:
        _delete_camera_and_dependencies(db, cam)
    db.commit()
    return len(test_cams)


@router.delete("/{camera_id}")
def delete_camera(
    camera_id: str,
    db: Session = Depends(get_db),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user)
):
    camera = db.query(Camera).filter(Camera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail=f"Camera with ID '{camera_id}' not found")

    if not (camera.stream_url and is_public_rtsp_url(camera.stream_url)):
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication credentials were not provided."
            )
        _require_operator_role(current_user)

    _delete_camera_and_dependencies(db, camera)
    db.commit()
    return {"status": "deleted", "id": camera_id}
