from typing import List, Optional, Dict, Any
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session
from sqlalchemy import func

from backend.core.database import get_db
from backend.core.auth import get_current_user, get_optional_current_user
from backend.models.entry import VehicleEntryEvent, HandoffEvent, now_ist
from backend.models.authorized import AuthorizedVehicle
from backend.models.camera import Camera, CameraTopology
from backend.models.observation import PlateReading
from backend.schemas.entry import EntryEventResponse, ReviewResolvePayload, AuditSummaryResponse
from backend.reconciliation.engine import ReconciliationEngine
from backend.vision.ocr_reader import IndianPlateNormalizer
from backend.core.cache import cache

router = APIRouter(prefix="/api/entries", tags=["Vehicle Entries & Audit"])


def _require_operator_role(current_user: Dict[str, Any]) -> str:
    role = (current_user.get("role") or "").lower()
    if role not in ["admin", "guard"] and not current_user.get("is_superadmin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access denied: Role '{role}' is not authorized to perform operator audit actions."
        )
    return role


@router.get("", response_model=List[EntryEventResponse])
def list_entries(
    status: Optional[str] = None,
    auth_state: Optional[str] = None,
    camera_id: Optional[str] = None,
    skip: int = 0,
    limit: int = 50,
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    query = db.query(VehicleEntryEvent)
    role = (current_user.get("role") or "").lower()
    is_operator = role in ["admin", "guard"] or current_user.get("is_superadmin")

    if not is_operator:
        # Non-operator users only see audit trails of vehicles registered to their own email
        user_email = (current_user.get("email") or "").strip().lower()
        user_name = current_user.get("name") or ""
        if user_email:
            owner_filter = (
                (AuthorizedVehicle.owner_email == user_email)
                | ((AuthorizedVehicle.owner_email == None) & (AuthorizedVehicle.owner_name == user_name))
            )
        else:
            owner_filter = (AuthorizedVehicle.owner_name == user_name)
        user_plates = [
            v.registration_number for v in db.query(AuthorizedVehicle).filter(owner_filter).all()
        ]
        if not user_plates:
            return []
        query = query.filter(VehicleEntryEvent.registration_number.in_(user_plates))

    if status:
        query = query.filter(VehicleEntryEvent.identity_status == status)
    if auth_state:
        query = query.filter(VehicleEntryEvent.authorization_state == auth_state)
    if camera_id:
        query = query.filter(VehicleEntryEvent.primary_camera_id == camera_id)
    return query.order_by(VehicleEntryEvent.first_observed_at.desc()).offset(skip).limit(limit).all()


@router.get("/summary", response_model=AuditSummaryResponse)
def get_audit_summary(db: Session = Depends(get_db)):
    # 1. Check resilient Redis / In-Memory cache (sub-millisecond, bypasses DB)
    cached_summary = cache.get_json("cache:audit_summary")
    if cached_summary:
        return AuditSummaryResponse(**cached_summary)

    # 2. Cache miss: Execute single aggregated SQL query
    row = db.query(
        func.count().label("total"),
        func.count().filter(VehicleEntryEvent.authorization_state == "AUTHORIZED").label("auth_cnt"),
        func.count().filter(VehicleEntryEvent.authorization_state == "NOT_MATCHED").label("unauth_cnt"),
        func.count().filter(VehicleEntryEvent.identity_status == "REVIEW_REQUIRED").label("rev_cnt"),
        func.count().filter(VehicleEntryEvent.identity_status == "UNRESOLVED").label("unres_cnt"),
        func.count().filter(VehicleEntryEvent.identity_status == "HANDOFF_PENDING").label("handoff_cnt"),
    ).first()

    summary_data = {
        "total_entries": (row.total or 0) if row else 0,
        "authorized_count": (row.auth_cnt or 0) if row else 0,
        "unauthorized_count": (row.unauth_cnt or 0) if row else 0,
        "review_required_count": (row.rev_cnt or 0) if row else 0,
        "unresolved_count": (row.unres_cnt or 0) if row else 0,
        "handoff_pending_count": (row.handoff_cnt or 0) if row else 0,
    }

    # 3. Store in cache with 15-second TTL
    cache.set_json("cache:audit_summary", summary_data, ttl_seconds=15)
    return AuditSummaryResponse(**summary_data)


@router.get("/reviews", response_model=List[EntryEventResponse])
def get_pending_reviews(
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Returns all entry events marked REVIEW_REQUIRED for operator verification."""
    _require_operator_role(current_user)
    return db.query(VehicleEntryEvent).filter(
        VehicleEntryEvent.identity_status == "REVIEW_REQUIRED"
    ).order_by(VehicleEntryEvent.first_observed_at.desc()).all()


@router.post("/reviews/{entry_id}/resolve", response_model=EntryEventResponse)
def resolve_review_case(
    entry_id: str,
    payload: ReviewResolvePayload,
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    _require_operator_role(current_user)
    entry = db.query(VehicleEntryEvent).filter(VehicleEntryEvent.id == entry_id).first()
    if not entry:
        raise HTTPException(status_code=404, detail="Entry event not found")

    if payload.registration_number:
        clean_plate = IndianPlateNormalizer.clean_text(payload.registration_number)
        setattr(entry, "registration_number", clean_plate)

        # Check authorization
        auth = db.query(AuthorizedVehicle).filter(
            AuthorizedVehicle.registration_number == clean_plate,
            AuthorizedVehicle.is_active == True
        ).first()
        setattr(entry, "authorization_state", "AUTHORIZED" if auth else "NOT_MATCHED")

    operator_info = f"Resolved by {current_user.get('name', 'Operator')} <{current_user.get('email')}>"
    setattr(entry, "review_status", payload.review_decision)
    setattr(entry, "review_notes", f"{payload.notes} [{operator_info}]" if payload.notes else operator_info)
    setattr(entry, "resolution_method", "MANUAL_REVIEW")
    if payload.review_decision == "APPROVED":
        setattr(entry, "identity_status", "IDENTIFIED")
    elif payload.review_decision == "REJECTED":
        setattr(entry, "identity_status", "UNRESOLVED")

    setattr(entry, "updated_at", now_ist())
    db.commit()
    db.refresh(entry)
    cache.delete("cache:audit_summary")
    return entry


@router.get("/analytics")
def get_flow_analytics(
    time_range: str = Query("TODAY", alias="range"),
    db: Session = Depends(get_db),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    """
    Returns live Campus Flow Analytics computed from database records for the
    requested time range (TODAY, LAST 7 DAYS, MONTHLY).
    """
    now = now_ist()
    norm_range = (time_range or "TODAY").upper()
    if norm_range == "LAST 7 DAYS":
        since = now - timedelta(days=7)
    elif norm_range == "MONTHLY":
        since = now - timedelta(days=30)
    else:
        norm_range = "TODAY"
        since = now.replace(hour=0, minute=0, second=0, microsecond=0)

    entries = (
        db.query(VehicleEntryEvent)
        .filter(VehicleEntryEvent.first_observed_at >= since)
        .order_by(VehicleEntryEvent.first_observed_at.asc())
        .all()
    )

    total_entries = len(entries)
    authorized_count = sum(1 for e in entries if e.authorization_state == "AUTHORIZED")
    unauthorized_count = sum(1 for e in entries if e.authorization_state == "NOT_MATCHED")
    review_count = sum(1 for e in entries if e.identity_status == "REVIEW_REQUIRED")
    handoff_pending_count = sum(1 for e in entries if e.identity_status == "HANDOFF_PENDING")
    handoff_resolved_count = sum(1 for e in entries if e.resolution_method == "CROSS_CAMERA_HANDOFF")
    auto_resolved_count = sum(
        1 for e in entries
        if e.identity_status in ("IDENTIFIED", "ASSOCIATED")
    )

    # Build flow buckets
    buckets: Dict[str, Dict[str, int]] = {}
    if norm_range == "TODAY":
        for h in range(0, 24):
            buckets[f"{h:02d}:00"] = {"ingress": 0, "egress": 0}
        for e in entries:
            key = f"{e.first_observed_at.hour:02d}:00"
            buckets[key]["ingress"] += 1
            if e.entry_confirmed_at and e.entry_confirmed_at != e.first_observed_at:
                buckets[key]["egress"] += 1
    elif norm_range == "LAST 7 DAYS":
        for offset in range(6, -1, -1):
            d = (now - timedelta(days=offset)).strftime("%a %d")
            buckets[d] = {"ingress": 0, "egress": 0}
        for e in entries:
            key = e.first_observed_at.strftime("%a %d")
            if key in buckets:
                buckets[key]["ingress"] += 1
    else:
        for wk in range(1, 5):
            buckets[f"Week {wk}"] = {"ingress": 0, "egress": 0}
        for e in entries:
            days_ago = max(0, (now - e.first_observed_at).days)
            wk_idx = min(4, max(1, 4 - (days_ago // 8)))
            key = f"Week {wk_idx}"
            buckets[key]["ingress"] += 1

    flow_series: List[Dict[str, Any]] = [
        {
            "bucket": k,
            "ingress": v["ingress"],
            "egress": v["egress"],
            "net": v["ingress"] - v["egress"],
        }
        for k, v in buckets.items()
    ]

    # Peak window
    peak_bucket = max(flow_series, key=lambda x: int(x["ingress"]), default={"bucket": "--", "ingress": 0})
    peak_ingress = int(peak_bucket["ingress"])
    peak_window = str(peak_bucket["bucket"]) if peak_ingress > 0 else "No Traffic"
    peak_detail = (
        f"{peak_ingress} vehicles in window"
        if peak_ingress > 0
        else "Waiting for vehicle ingress events"
    )

    # Vehicle categories from AuthorizedVehicle registry
    cat_rows = (
        db.query(AuthorizedVehicle.vehicle_type, func.count(AuthorizedVehicle.id))
        .group_by(AuthorizedVehicle.vehicle_type)
        .all()
    )
    cat_palette = ["#3b82f6", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899"]
    categories = [
        {
            "name": (vtype or "Other").title(),
            "value": cnt,
            "color": cat_palette[i % len(cat_palette)],
        }
        for i, (vtype, cnt) in enumerate(cat_rows)
    ]

    # Corridors from CameraTopology + matched HandoffEvents (real observed transit delta)
    from backend.models.observation import VehicleObservation
    topologies = db.query(CameraTopology).all()
    matched_handoffs = db.query(HandoffEvent).filter(HandoffEvent.status == "MATCHED").all()
    corridors: List[Dict[str, Any]] = []
    for t in topologies:
        expected = round((t.expected_travel_time_min + t.expected_travel_time_max) / 2.0, 1)
        matching_h = [
            h for h in matched_handoffs
            if h.source_camera_id == t.source_camera_id and h.matched_camera_id == t.destination_camera_id
        ]
        deltas = []
        for h in matching_h:
            if h.source_observation_id and h.matched_observation_id:
                src_obs = db.query(VehicleObservation).filter(VehicleObservation.id == h.source_observation_id).first()
                dst_obs = db.query(VehicleObservation).filter(VehicleObservation.id == h.matched_observation_id).first()
                if src_obs and dst_obs and src_obs.captured_at and dst_obs.captured_at:
                    delta = (dst_obs.captured_at - src_obs.captured_at).total_seconds()
                    if delta >= 0:
                        deltas.append(delta)
        actual = round(sum(deltas) / len(deltas), 1) if deltas else expected
        corridors.append({
            "corridor": f"{t.source_camera_id} -> {t.destination_camera_id}",
            "expectedSec": expected,
            "actualSec": actual,
        })

    # Gate utilization from cameras + entries
    cameras = db.query(Camera).all()
    cam_counts: Dict[str, int] = {}
    for e in entries:
        cam_counts[e.primary_camera_id] = cam_counts.get(e.primary_camera_id, 0) + 1

    gate_palette = ["#3b82f6", "#10b981", "#f59e0b", "#8b5cf6"]
    gates = []
    for i, cam in enumerate(cameras):
        cnt = cam_counts.get(cam.id, 0)
        share = round((cnt / total_entries) * 100) if total_entries > 0 else 0
        gates.append({
            "id": cam.id,
            "name": cam.name,
            "count": cnt,
            "share": share,
            "color": gate_palette[i % len(gate_palette)],
        })

    # Mean OCR confidence
    avg_conf_val = db.query(func.avg(PlateReading.confidence)).scalar()
    mean_ocr_conf = round(float(avg_conf_val) * 100, 1) if avg_conf_val else 0.0

    avg_transit = (
        round(sum((float(c["actualSec"]) for c in corridors), 0.0) / len(corridors), 1)
        if corridors else 0.0
    )

    return {
        "range": norm_range,
        "total_movements": total_entries,
        "authorized_count": authorized_count,
        "unauthorized_count": unauthorized_count,
        "review_required_count": review_count,
        "handoff_pending_count": handoff_pending_count,
        "auto_resolved_pct": round((auto_resolved_count / total_entries) * 100, 1) if total_entries > 0 else 0.0,
        "handoff_pct": round((handoff_resolved_count / total_entries) * 100, 1) if total_entries > 0 else 0.0,
        "mean_ocr_confidence_pct": mean_ocr_conf,
        "avg_transit_sec": avg_transit,
        "peak_window": peak_window,
        "peak_detail": peak_detail,
        "flow_series": flow_series,
        "categories": categories,
        "corridors": corridors,
        "gates": gates,
    }


@router.get("/handoffs")
def list_handoff_events(
    limit: int = 20,
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Returns recent cross-camera handoff events from the database."""
    _require_operator_role(current_user)
    rows = db.query(HandoffEvent).order_by(HandoffEvent.created_at.desc()).limit(limit).all()
    return [
        {
            "id": h.id,
            "entry_event_id": h.entry_event_id,
            "source_camera_id": h.source_camera_id,
            "matched_camera_id": h.matched_camera_id,
            "candidate_camera_ids": h.candidate_camera_ids,
            "status": h.status,
            "resolution_reason": h.resolution_reason,
            "window_start": h.window_start.isoformat() if h.window_start else None,
            "window_end": h.window_end.isoformat() if h.window_end else None,
            "created_at": h.created_at.isoformat() if h.created_at else None,
        }
        for h in rows
    ]


@router.post("/handoffs/expire")
def trigger_handoff_expiry(
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    _require_operator_role(current_user)
    engine = ReconciliationEngine(db)
    expired_count = engine.expire_stale_handoffs()
    if expired_count > 0:
        cache.delete("cache:audit_summary")
    return {"status": "ok", "expired_handoffs_count": expired_count}


@router.delete("/by-date")
def delete_entries_by_date(
    start_date: Optional[str] = Query(None, description="Inclusive start date (YYYY-MM-DD)"),
    end_date: Optional[str] = Query(None, description="Inclusive end date (YYYY-MM-DD)"),
    dry_run: bool = Query(False, description="When true, only returns how many entries match without deleting"),
    db: Session = Depends(get_db),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Admin-only cleanup endpoint to preview or delete accumulated entry logs by date range."""
    role = (current_user.get("role") or "").lower()
    if role != "admin" and not current_user.get("is_superadmin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators can delete accumulated entry logs.",
        )

    if not start_date and not end_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide at least start_date or end_date (YYYY-MM-DD).",
        )

    query = db.query(VehicleEntryEvent)
    try:
        if start_date:
            start_dt = datetime.strptime(start_date.strip(), "%Y-%m-%d")
            query = query.filter(VehicleEntryEvent.first_observed_at >= start_dt)
        if end_date:
            end_dt = datetime.strptime(end_date.strip(), "%Y-%m-%d") + timedelta(days=1)
            query = query.filter(VehicleEntryEvent.first_observed_at < end_dt)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid date format. Use YYYY-MM-DD.",
        )

    matched_ids = [row.id for row in query.all()]
    matched_count = len(matched_ids)
    if dry_run or matched_count == 0:
        return {
            "status": "ok",
            "dry_run": dry_run,
            "matched_count": matched_count,
            "deleted_count": 0,
            "start_date": start_date,
            "end_date": end_date,
        }

    # Remove dependent handoff records first to avoid FK constraint violations
    db.query(HandoffEvent).filter(
        HandoffEvent.entry_event_id.in_(matched_ids)
    ).delete(synchronize_session=False)

    deleted_count = (
        db.query(VehicleEntryEvent)
        .filter(VehicleEntryEvent.id.in_(matched_ids))
        .delete(synchronize_session=False)
    )
    db.commit()
    cache.delete("cache:audit_summary")

    return {
        "status": "ok",
        "dry_run": False,
        "matched_count": matched_count,
        "deleted_count": deleted_count,
        "start_date": start_date,
        "end_date": end_date,
    }
