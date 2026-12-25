from unittest.mock import patch
import pytest
from fastapi import HTTPException
from pathlib import Path

from backend.ingestion.stream_pool import (
    normalize_stream_source,
    validate_stream_source_security,
    generate_fallback_frame,
    camera_stream_pool,
    is_public_rtsp_url,
)
from backend.api.cameras import (
    _require_operator_role,
    test_camera_connection as probe_connection_endpoint,
    create_camera,
    delete_camera,
    cleanup_preexisting_test_cameras,
    get_cameras_telemetry,
    ping_camera_node,
    get_camera_detections,
    CameraConnectionTestPayload,
)
from backend.api.entries import get_flow_analytics
from backend.schemas.camera import CameraCreate
from backend.api.vision import get_plate_crop
from backend.core.config import settings

def test_stream_source_normalization():
    """Verify smart auto-formatting of raw IPs, ports, and credentials."""
    # Raw IP without port
    assert normalize_stream_source("192.168.1.100") == "rtsp://192.168.1.100:554/stream1"
    
    # IP with explicit RTSP port
    assert normalize_stream_source("192.168.1.100:554") == "rtsp://192.168.1.100:554"
    
    # IP with credentials
    assert normalize_stream_source("admin:pass@192.168.1.100") == "rtsp://admin:pass@192.168.1.100:554/stream1"
    
    # HTTP video stream
    assert normalize_stream_source("192.168.1.100:8080/video") == "http://192.168.1.100:8080/video"
    
    # Full RTSP URL preserved
    assert normalize_stream_source("rtsp://cam.local:554/live") == "rtsp://cam.local:554/live"
    
    # Local webcam index
    assert normalize_stream_source("0") == "0"
    assert normalize_stream_source(1) == "1"

def test_stream_source_security_rejections():
    """Verify protection against SSRF, cloud metadata exfiltration, and command injection."""
    # Disallowed dangerous schemes
    with pytest.raises(HTTPException) as exc:
        validate_stream_source_security("file:///etc/passwd")
    assert exc.value.status_code == 400
    assert "strictly prohibited" in exc.value.detail

    # Cloud metadata SSRF
    with pytest.raises(HTTPException) as exc:
        validate_stream_source_security("http://169.254.169.254/latest/meta-data/")
    assert exc.value.status_code == 400
    assert "cloud instance metadata" in exc.value.detail

    # Command injection characters
    with pytest.raises(HTTPException) as exc:
        validate_stream_source_security("rtsp://192.168.1.10; rm -rf /")
    assert exc.value.status_code == 400
    assert "disallowed characters" in exc.value.detail

def test_camera_operator_rbac():
    """Guards and Admins are permitted to manage cameras; viewers/students are blocked."""
    assert _require_operator_role({"role": "guard"}) == "guard"
    assert _require_operator_role({"role": "admin"}) == "admin"

    with pytest.raises(HTTPException) as exc:
        _require_operator_role({"role": "student"})
    assert exc.value.status_code == 403

    with pytest.raises(HTTPException) as exc:
        _require_operator_role({"role": "viewer"})
    assert exc.value.status_code == 403

def test_camera_stream_pool_fallback_frame():
    """Verify live feed generates resilient fallback HUD frames when camera is offline."""
    camera_stream_pool.register_camera("CAM-TEST-OFFLINE", "rtsp://10.255.255.1:554/test", "Test Gate Cam")
    has_frame, frame, ts = camera_stream_pool.get_latest_frame("CAM-TEST-OFFLINE")
    
    assert frame is not None
    assert frame.shape == (360, 640, 3)
    
    jpeg_bytes = camera_stream_pool.get_frame_jpeg_bytes("CAM-TEST-OFFLINE")
    assert len(jpeg_bytes) > 100
    assert jpeg_bytes[:2] == b'\xff\xd8'  # Valid JPEG magic bytes

def test_crop_path_traversal_prevention():
    """Verify that path traversal in get_plate_crop is blocked with HTTP 403."""
    with pytest.raises(HTTPException) as exc:
        get_plate_crop("static/../../../../../../windows/system32/cmd.exe")
    assert exc.value.status_code == 403
    assert "Access denied" in exc.value.detail


def test_is_public_rtsp_url():
    """Verify public RTSP detection without embedded credentials."""
    assert is_public_rtsp_url("rtsp://rtsp.stream/pattern") is True
    assert is_public_rtsp_url("rtsps://stream.example.com:322/live") is True
    assert is_public_rtsp_url("rtsp://admin:pass@192.168.1.100:554/stream1") is False
    assert is_public_rtsp_url("rtsp://user@192.168.1.100/stream1") is False
    assert is_public_rtsp_url("http://192.168.1.100:8080/video") is False
    assert is_public_rtsp_url("0") is False
    assert is_public_rtsp_url("file:///etc/passwd") is False
    assert is_public_rtsp_url("rtsp://169.254.169.254/live") is False


def test_public_rtsp_allowed_without_auth():
    """Public RTSP URLs are allowed without authentication or operator role for testing."""
    with patch("backend.api.cameras.probe_camera_connection", return_value={"success": True, "protocol": "RTSP"}) as mock_probe:
        res = probe_connection_endpoint(
            CameraConnectionTestPayload(stream_url="rtsp://rtsp.stream/pattern", timeout=2.0),
            current_user=None,
        )
        assert res["success"] is True
        mock_probe.assert_called_once_with("rtsp://rtsp.stream/pattern", timeout_seconds=2.0)

        # Even a regular non-operator user can test a public RTSP URL
        res_user = probe_connection_endpoint(
            CameraConnectionTestPayload(stream_url="rtsp://rtsp.stream/pattern", timeout=2.0),
            current_user={"role": "user"},
        )
        assert res_user["success"] is True

    # Authenticated RTSP URL still requires authentication & operator role
    with pytest.raises(HTTPException) as exc_unauth:
        probe_connection_endpoint(
            CameraConnectionTestPayload(stream_url="rtsp://admin:pass@192.168.1.100:554/stream1"),
            current_user=None,
        )
    assert exc_unauth.value.status_code == 401

    with pytest.raises(HTTPException) as exc_forbid:
        probe_connection_endpoint(
            CameraConnectionTestPayload(stream_url="rtsp://admin:pass@192.168.1.100:554/stream1"),
            current_user={"role": "user"},
        )
    assert exc_forbid.value.status_code == 403


def test_create_camera_public_rtsp_without_auth():
    """Creating a camera with a public RTSP URL succeeds without auth, and cleans up."""
    from backend.core.database import SessionLocal
    from backend.models.camera import Camera

    db = SessionLocal()
    cam_id = "CAM-TEST-PUBLIC-RTSP"
    try:
        existing = db.query(Camera).filter(Camera.id == cam_id).first()
        if existing:
            db.delete(existing)
            db.commit()

        cam = create_camera(
            CameraCreate(
                id=cam_id,
                name="Public Test Cam",
                stream_url="rtsp://rtsp.stream/pattern",
                physical_role="ENTRY",
            ),
            db=db,
            current_user=None,
        )
        assert cam.id == cam_id
        assert cam.stream_url == "rtsp://rtsp.stream/pattern"
    finally:
        camera_stream_pool.unregister_camera(cam_id)
        existing = db.query(Camera).filter(Camera.id == cam_id).first()
        if existing:
            db.delete(existing)
            db.commit()
        db.close()


def test_camera_telemetry_and_ping():
    """Verify /api/cameras/telemetry and /api/cameras/{id}/ping return real camera & pipeline parameters."""
    from backend.core.database import SessionLocal
    from backend.models.camera import Camera

    db = SessionLocal()
    cam_id = "CAM-TEST-TELEMETRY"
    try:
        existing = db.query(Camera).filter(Camera.id == cam_id).first()
        if existing:
            db.delete(existing)
            db.commit()

        create_camera(
            CameraCreate(
                id=cam_id,
                name="Telemetry Test Cam",
                stream_url="rtsp://rtsp.stream/pattern",
                physical_role="ENTRY",
            ),
            db=db,
            current_user=None,
        )

        telemetry = get_cameras_telemetry(db=db, current_user=None)
        assert "cameras" in telemetry
        assert "pipeline" in telemetry
        assert "detection_conf_threshold" in telemetry["pipeline"]
        assert "plate_quality_min_score" in telemetry["pipeline"]

        cam_entry = next(c for c in telemetry["cameras"] if c["id"] == cam_id)
        assert cam_entry["protocol"] == "RTSP"
        assert cam_entry["is_public_rtsp"] is True
        assert "observation_count" in cam_entry
        assert "outbound_routes" in cam_entry

        with patch(
            "backend.api.cameras.probe_camera_connection",
            return_value={"success": True, "latency_ms": 42.5, "protocol": "RTSP", "resolution": "1280x720", "fps": 25.0},
        ):
            ping_res = ping_camera_node(cam_id, timeout=2.0, db=db, current_user=None)
            assert ping_res["success"] is True
            assert ping_res["latency_ms"] == 42.5
            assert ping_res["camera_id"] == cam_id
            assert ping_res["is_public_rtsp"] is True
    finally:
        camera_stream_pool.unregister_camera(cam_id)
        existing = db.query(Camera).filter(Camera.id == cam_id).first()
        if existing:
            db.delete(existing)
            db.commit()
        db.close()


def test_cleanup_preexisting_preserves_manual_and_delete_persists():
    """Pre-existing seed cameras are removed, manual cameras are preserved, and delete removes from DB."""
    from backend.core.database import SessionLocal
    from backend.models.camera import Camera

    db = SessionLocal()
    seed_id = "CAM-GATE-01"
    manual_id = "CAM-MANUAL-USER-01"
    try:
        for cid in (seed_id, manual_id):
            row = db.query(Camera).filter(Camera.id == cid).first()
            if row:
                db.delete(row)
        db.commit()

        db.add(Camera(id=seed_id, name="Seeded Gate", stream_url="rtsp://192.168.1.101/live", physical_role="ENTRY"))
        db.add(Camera(id=manual_id, name="Manual Public Gate", stream_url="rtsp://rtsp.stream/pattern", physical_role="ENTRY"))
        db.commit()

        removed = cleanup_preexisting_test_cameras(db)
        assert removed >= 1
        assert db.query(Camera).filter(Camera.id == seed_id).first() is None
        assert db.query(Camera).filter(Camera.id == manual_id).first() is not None

        del_res = delete_camera(manual_id, db=db, current_user=None)
        assert del_res["status"] == "deleted"
        assert db.query(Camera).filter(Camera.id == manual_id).first() is None
    finally:
        for cid in (seed_id, manual_id):
            row = db.query(Camera).filter(Camera.id == cid).first()
            if row:
                db.delete(row)
        db.commit()
        db.close()


def test_flow_analytics_endpoint():
    """Verify /api/entries/analytics returns structured live analytics."""
    from backend.core.database import SessionLocal

    db = SessionLocal()
    try:
        res = get_flow_analytics(time_range="TODAY", db=db, current_user=None)
        assert res["range"] == "TODAY"
        assert "flow_series" in res
        assert "categories" in res
        assert "corridors" in res
        assert "gates" in res
    finally:
        db.close()


def test_stream_pool_detections_and_annotation():
    """Verify CameraStreamPool caches detections, annotates frames, and serves /detections."""
    import numpy as np
    import time as _time

    cam_id = "CAM-TEST-ANPR-ANNOTATE"
    camera_stream_pool.register_camera(cam_id, "rtsp://10.255.255.1:554/test", "ANPR Test Cam")
    try:
        with camera_stream_pool._pool_lock:
            camera_stream_pool._detections[cam_id] = {
                "ai_ready": True,
                "vehicles": [{"track_id": 1, "box": [50, 50, 300, 250], "conf": 0.91, "plate": "RS56TUV", "is_latched": True}],
                "plates": [{"id": "V1", "box": [110, 190, 220, 230], "conf": 0.88, "resolved": "RS56TUV", "is_valid": False, "is_latched": True}],
                "updated_at": _time.time(),
            }
            camera_stream_pool._recent_plates[cam_id] = [
                {"plate": "RS56TUV", "conf": 0.88, "is_valid": False, "is_latched": True, "seen_at": "00:00:00"}
            ]

        det = camera_stream_pool.get_camera_detections(cam_id)
        assert det["ai_ready"] is True
        assert det["vehicles_count"] == 1
        assert det["recent_plates"][0]["plate"] == "RS56TUV"

        blank = np.zeros((360, 640, 3), dtype=np.uint8)
        annotated = camera_stream_pool._annotate_frame(blank, cam_id)
        assert annotated.shape == (360, 640, 3)
        assert int(annotated.sum()) > 0
    finally:
        camera_stream_pool.unregister_camera(cam_id)

