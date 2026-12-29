"""
Campus Gate - Authentication & Official Google OAuth Endpoints
==============================================================
"""

import os
import urllib.parse
import calendar
from datetime import datetime, timedelta, timezone
from typing import Dict, Any, Optional, List
from fastapi import APIRouter, HTTPException, Depends, Request, Response, Query, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.models.authorized import AuthorizedVehicle
from backend.models.entry import VehicleEntryEvent
from backend.models.user import User
from backend.core.auth import (
    verify_google_id_token,
    exchange_google_code_for_tokens,
    get_or_create_user,
    create_access_token,
    get_current_user,
    is_contributor_superadmin,
    CONTRIBUTOR_SUPERADMINS
)
from backend.core.config import settings

router = APIRouter(prefix="/api/auth", tags=["Authentication & Official Google OAuth"])


class OAuthGoogleRequest(BaseModel):
    credential: Optional[str] = None  # Official Google JWT id_token from Google Identity Services SDK
    email: Optional[str] = None       # Fallback for dev/persona testing
    name: Optional[str] = None
    avatar: Optional[str] = None
    role: Optional[str] = None        # Optional persona request for testing


class LoginRequest(BaseModel):
    email: str
    password: Optional[str] = None
    role: Optional[str] = None


@router.get("/config", summary="Get Public OAuth Configuration")
def get_auth_config():
    """Returns Google Client ID and project contributor superadmin whitelist."""
    return {
        "google_client_id": settings.GOOGLE_CLIENT_ID or "YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com",
        "superadmin_emails": CONTRIBUTOR_SUPERADMINS
    }


@router.get("/personas", summary="Get Public Personas for Fast Testing")
def get_personas():
    """Returns standard developer personas for rapid offline & staging testing."""
    return [
        {
            "id": "usr-student-01",
            "email": "student@campusgate.edu",
            "name": "Arin Gupta",
            "role": "user",
            "department": "Computer Science (Batch 2026)",
            "avatar": "https://algo.mitsgwalior.in/assets/arin-8TawvVYl.png",
            "vehicles": ["MP07AB1234"]
        },
        {
            "id": "usr-guard-01",
            "email": "guard@campusgate.edu",
            "name": "Officer Rajesh Sharma",
            "role": "guard",
            "department": "Main Ingress Gate Security",
            "avatar": "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80",
            "vehicles": []
        },
        {
            "id": "usr-admin-01",
            "email": "admin@campusgate.edu",
            "name": "Dr. Sarah Mitchell",
            "role": "admin",
            "department": "Campus Security & Infrastructure",
            "avatar": "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80",
            "vehicles": ["MP07CD5678"]
        }
    ]


@router.get("/contributors", summary="Get Project Contributors & Superadmin Roster")
def get_contributors():
    """Returns list of project contributors permanently elevated to Superadmin."""
    contributors = [
        {
            "name": "Arin Gupta",
            "email": "24cd10ar15@mitsgwl.ac.in",
            "role": "superadmin",
            "contribution": "Core Architecture, Computer Vision & Backend",
            "is_superadmin": True,
            "avatar": "https://algo.mitsgwalior.in/assets/arin-8TawvVYl.png"
        },
        {
            "name": "Vivek Chaurasiya",
            "email": "vivekchaurasiya943@gmail.com",
            "role": "superadmin",
            "contribution": "Project Contributor & AI Pipeline",
            "is_superadmin": True,
            "avatar": "https://algo.mitsgwalior.in/assets/vivek-zknvPYE4.png"
        },
        {
            "name": "Sarvesh Baghel",
            "email": "sarveshsingh8462@gmail.com",
            "role": "superadmin",
            "contribution": "Project Contributor & Security Operations",
            "is_superadmin": True,
            "avatar": "/assets/sarvesh.png"
        }
    ]
    return contributors


@router.get("/oauth/google", summary="Google OAuth2 Redirect & Callback Handler")
@router.get("/oauth/google/callback", summary="Google OAuth2 Callback Handler")
@router.get("/callback", summary="Google OAuth2 Generic Callback Handler")
def oauth_google_get(
    request: Request,
    code: Optional[str] = Query(None),
    credential: Optional[str] = Query(None),
    state: Optional[str] = Query(None),
    error: Optional[str] = Query(None),
    role: Optional[str] = Query(None),
    login_hint: Optional[str] = Query(None)
):
    """
    Handles Google OAuth2 GET flows:
    1. If error returned by Google -> Redirect to frontend with auth_error query.
    2. If code is provided -> Exchanges code for Google tokens, verifies ID token,
       generates CampusGate JWT, and redirects user to frontend with ?token=...
    3. If credential is provided -> Verifies ID token and redirects with ?token=...
    4. If called without code/credential -> Initiates official Google OAuth2 consent flow.
    """
    # Detect forwarded host & proto (e.g. when behind Vercel or reverse proxy)
    forwarded_proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    forwarded_host = request.headers.get("x-forwarded-host", request.url.netloc)
    detected_base = f"{forwarded_proto}://{forwarded_host}".rstrip("/")
    frontend_url = os.getenv("FRONTEND_URL", detected_base).rstrip("/")

    if error and isinstance(error, str):
        return RedirectResponse(f"{frontend_url}/?auth_error={urllib.parse.quote(error)}")

    # Case A: Authorization Code Grant Callback (Standard Web Redirect)
    if isinstance(code, str) and code.strip():
        redirect_uri = f"{forwarded_proto}://{forwarded_host}{request.url.path}"
        try:
            tokens = exchange_google_code_for_tokens(code.strip(), redirect_uri)
            id_token = tokens.get("id_token")
            if not id_token:
                raise HTTPException(status_code=400, detail="Google token response did not contain id_token.")
            
            google_profile = verify_google_id_token(id_token)
            user = get_or_create_user(
                email=google_profile["email"],
                name=google_profile["name"],
                avatar=google_profile["avatar"],
                google_id=google_profile["google_id"],
                requested_role=role if isinstance(role, str) else None
            )
            token = create_access_token({
                "sub": user["email"],
                "id": user["id"],
                "name": user["name"],
                "role": user["role"],
                "is_superadmin": user.get("is_superadmin", False),
                "department": user["department"],
                "avatar": user["avatar"]
            })

            accept_header = request.headers.get("accept", "")
            if "application/json" in accept_header and "text/html" not in accept_header:
                return {
                    "access_token": token,
                    "token_type": "bearer",
                    "user": user,
                    "is_superadmin": user.get("is_superadmin", False)
                }

            return RedirectResponse(f"{frontend_url}/?token={token}")
        except Exception as e:
            return RedirectResponse(f"{frontend_url}/?auth_error={urllib.parse.quote(str(e))}")

    # Case B: Credential passed directly via GET
    if isinstance(credential, str) and credential.strip():
        try:
            google_profile = verify_google_id_token(credential.strip())
            user = get_or_create_user(
                email=google_profile["email"],
                name=google_profile["name"],
                avatar=google_profile["avatar"],
                google_id=google_profile["google_id"],
                requested_role=role if isinstance(role, str) else None
            )
            token = create_access_token({
                "sub": user["email"],
                "id": user["id"],
                "name": user["name"],
                "role": user["role"],
                "is_superadmin": user.get("is_superadmin", False),
                "department": user["department"],
                "avatar": user["avatar"]
            })
            return RedirectResponse(f"{frontend_url}/?token={token}")
        except Exception as e:
            return RedirectResponse(f"{frontend_url}/?auth_error={urllib.parse.quote(str(e))}")

    # Case C: Direct browser navigation -> Redirect to Google OAuth Consent Screen
    if settings.GOOGLE_CLIENT_ID and not settings.GOOGLE_CLIENT_ID.startswith("YOUR_GOOGLE"):
        redirect_uri = f"{forwarded_proto}://{forwarded_host}{request.url.path}"
        params = {
            "client_id": settings.GOOGLE_CLIENT_ID,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "access_type": "offline",
            "prompt": "select_account"
        }
        if isinstance(state, str) and state.strip():
            params["state"] = state.strip()
        if isinstance(login_hint, str) and login_hint.strip():
            params["login_hint"] = login_hint.strip()
        auth_url = f"https://accounts.google.com/o/oauth2/v2/auth?{urllib.parse.urlencode(params)}"
        return RedirectResponse(auth_url)

    # Dev/Mock fallback
    return {
        "status": "ready",
        "message": "CampusGate Google OAuth2 endpoint active. Submit POST with credential or configure GOOGLE_CLIENT_ID in .env for browser redirect.",
        "client_id_configured": bool(settings.GOOGLE_CLIENT_ID and not settings.GOOGLE_CLIENT_ID.startswith("YOUR_GOOGLE")),
        "endpoints": {
            "login_post": "/api/auth/oauth/google",
            "callback_get": "/api/auth/oauth/google/callback"
        }
    }


@router.post("/oauth/google", summary="Official Google OAuth2 Ingress Verification & Registration")
async def oauth_google_login(request: Request):
    """
    Exchanges Google OAuth2 credential (from Google Identity Services SDK or Redirect) for a signed JWT.
    - Supports JSON body (fetch / axios) and URL-encoded form data (GSI redirect mode).
    - If a real Google credential token is provided, validates with Google tokeninfo.
    - Automatically checks email against project contributors; if matched, grants Superadmin.
    - Automatically registers new users into database.
    """
    credential: Optional[str] = None
    email: Optional[str] = None
    name: Optional[str] = None
    avatar: Optional[str] = None
    role: Optional[str] = None

    def _as_str(val: Any) -> Optional[str]:
        return val if isinstance(val, str) else None

    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        try:
            body = await request.json()
            credential = _as_str(body.get("credential"))
            email = _as_str(body.get("email"))
            name = _as_str(body.get("name"))
            avatar = _as_str(body.get("avatar"))
            role = _as_str(body.get("role"))
        except Exception:
            pass
    elif "application/x-www-form-urlencoded" in content_type or "multipart/form-data" in content_type:
        try:
            form = await request.form()
            credential = _as_str(form.get("credential"))
            email = _as_str(form.get("email"))
            name = _as_str(form.get("name"))
            avatar = _as_str(form.get("avatar"))
            role = _as_str(form.get("role"))
        except Exception:
            pass
    else:
        # Fallback to query params
        params = request.query_params
        credential = _as_str(params.get("credential"))
        email = _as_str(params.get("email"))
        name = _as_str(params.get("name"))
        avatar = _as_str(params.get("avatar"))
        role = _as_str(params.get("role"))

    verified_email = None
    verified_name = None
    verified_avatar = None
    google_id = None

    if credential and credential.strip() and not credential.startswith("mock-"):
        # Verify official Google JWT with Google's servers
        try:
            google_profile = verify_google_id_token(credential)
            verified_email = google_profile["email"]
            verified_name = google_profile["name"]
            verified_avatar = google_profile["avatar"]
            google_id = google_profile["google_id"]
        except Exception as e:
            raise HTTPException(status_code=401, detail=f"Google token verification failed: {e}")
    else:
        if settings.ENVIRONMENT.lower() == "production":
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Verified Google OAuth credential is required in production."
            )
        # Dev / Testing fallback
        verified_email = (email or "24cd10ar15@mitsgwl.ac.in").strip().lower()
        verified_name = name or ("Arin Gupta" if "24cd10ar15" in verified_email else verified_email.split("@")[0].title())
        verified_avatar = avatar

    # Register or fetch user from DB; contributor check executes inside get_or_create_user
    user = get_or_create_user(
        email=verified_email,
        name=verified_name,
        avatar=verified_avatar,
        google_id=google_id,
        requested_role=role
    )

    token = create_access_token({
        "sub": user["email"],
        "id": user["id"],
        "name": user["name"],
        "role": user["role"],
        "is_superadmin": user.get("is_superadmin", False),
        "department": user["department"],
        "avatar": user["avatar"]
    })

    # If request came from a browser form POST redirect, redirect to frontend with token
    accept_header = request.headers.get("accept", "")
    if "text/html" in accept_header and "application/json" not in accept_header:
        frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
        return RedirectResponse(f"{frontend_url}/?token={token}", status_code=303)

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": user,
        "is_superadmin": user.get("is_superadmin", False)
    }


@router.post("/login", summary="Direct Login & Contributor Persona Elevation")
def login(req: LoginRequest):
    """Direct passwordless login — restricted to development environments only."""
    if settings.ENVIRONMENT.lower() == "production":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Direct passwordless login is disabled in production. Use Google OAuth."
        )
    user = get_or_create_user(
        email=req.email,
        requested_role=req.role
    )

    token = create_access_token({
        "sub": user["email"],
        "id": user["id"],
        "name": user["name"],
        "role": user["role"],
        "is_superadmin": user.get("is_superadmin", False),
        "department": user["department"],
        "avatar": user["avatar"]
    })

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": user,
        "is_superadmin": user.get("is_superadmin", False)
    }


@router.get("/me", summary="Get Authenticated User Profile & Active Permissions")
def get_me(current_user: Dict[str, Any] = Depends(get_current_user)):
    """Returns profile and active privilege flags for the authenticated user."""
    role = current_user.get("role", "user")
    is_super = current_user.get("is_superadmin", False) or is_contributor_superadmin(current_user.get("email", ""))

    permissions = {
        "is_superadmin": is_super,
        "can_access_global_portal": True,
        "can_operate_gate_barrier": role in ["guard", "admin"] or is_super,
        "can_resolve_alerts": role in ["guard", "admin"] or is_super,
        "can_view_cctv_matrix": role == "admin" or is_super,
        "can_manage_roster_crud": role == "admin" or is_super,
        "can_view_analytics": role == "admin" or is_super,
        "can_configure_nodes": role == "admin" or is_super,
        "can_elevate_roles": is_super
    }

    return {
        "user": current_user,
        "permissions": permissions
    }


@router.get("/users", summary="List Registered Campus Users & Vehicle Roster")
def list_registered_users(
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Returns registered users from the database along with their linked vehicle plates."""
    role = (current_user.get("role") or "").lower()
    if role not in ["admin", "guard"] and not current_user.get("is_superadmin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators or guards can list registered users."
        )

    users = db.query(User).order_by(User.created_at.desc()).all()
    vehicles = db.query(AuthorizedVehicle).all()
    vehicles_by_owner: Dict[str, List[str]] = {}
    for v in vehicles:
        owner_key = (v.owner_name or "").strip().lower()
        if owner_key:
            vehicles_by_owner.setdefault(owner_key, []).append(v.registration_number)

    result = []
    for u in users:
        role_upper = (u.role or "user").upper()
        user_type = "ADMIN" if (u.is_superadmin or role_upper == "ADMIN") else ("GUARD" if role_upper == "GUARD" else "STUDENT")
        linked_plates = vehicles_by_owner.get((u.name or "").strip().lower(), [])
        initials = "".join(part[0] for part in (u.name or "CM").split()[:2]).upper() or "CM"
        result.append({
            "id": u.id,
            "name": u.name,
            "email": u.email,
            "role": "Admin" if user_type == "ADMIN" else ("Guard" if user_type == "GUARD" else "Student"),
            "userType": user_type,
            "department": u.department or "Campus Member",
            "avatar": u.avatar_url,
            "initials": initials,
            "is_superadmin": bool(u.is_superadmin),
            "vehicles": linked_plates,
            "vehicleType": "Car" if linked_plates else "Pedestrian / Duty Staff",
            "passStatus": "Active Clearance" if u.is_active else "Inactive",
            "validTill": "31 Dec 2026",
            "rollNumber": f"GID-{u.google_id[-6:]}" if u.google_id else u.id.upper(),
        })
    return result


@router.get("/me/stats", summary="Get Current User Monthly Gate Ingress Statistics & Registered Vehicles")
def get_user_monthly_stats(
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Returns monthly campus travel frequency, daily ingress trend chart data,
    time-of-day hourly distribution, gate usage breakdown, and list of registered vehicles.
    """
    email = (current_user.get("email") or "").strip().lower()
    name = current_user.get("name") or "Campus Resident"
    user_role = current_user.get("role", "user")

    # 1. Query registered vehicles in database matching this user
    vehicles = db.query(AuthorizedVehicle).filter(
        (AuthorizedVehicle.owner_name.ilike(f"%{name}%")) |
        (AuthorizedVehicle.notes.ilike(f"%{email}%"))
    ).all()

    registered_vehicles = [
        {
            "registration_number": v.registration_number,
            "vehicle_type": v.vehicle_type or "CAR",
            "owner_name": v.owner_name,
            "owner_role": v.owner_role or user_role.upper(),
            "department": v.department or current_user.get("department", "Campus Department"),
            "status": "Active Clearance" if v.is_active else "Pending Review",
            "valid_until": v.valid_until.strftime("%d %b %Y") if v.valid_until else "31 Dec 2026",
            "tag_type": "RFID + YOLOv11 OCR",
            "permit_class": f"{v.owner_role or 'CAMPUS'} Authorized Vehicle",
            "is_active": v.is_active
        }
        for v in vehicles
    ]

    user_plates = [v["registration_number"] for v in registered_vehicles]

    # 2. Time parameters for current month
    now = datetime.now(timezone.utc)
    month_name = now.strftime("%b")
    current_day = now.day
    _, num_days_in_month = calendar.monthrange(now.year, now.month)

    # 3. Query actual database entry events for this user's registered plates
    db_entries = []
    if user_plates:
        db_entries = db.query(VehicleEntryEvent).filter(
            VehicleEntryEvent.registration_number.in_(user_plates)
        ).order_by(VehicleEntryEvent.first_observed_at.desc()).all()

    month_entries = [
        e for e in db_entries
        if e.first_observed_at and e.first_observed_at.month == now.month and e.first_observed_at.year == now.year
    ]
    counts_by_day: Dict[int, int] = {}
    for e in month_entries:
        day_num = e.first_observed_at.day
        counts_by_day[day_num] = counts_by_day.get(day_num, 0) + 1

    weekdays_abbr = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    daily_trend = []
    for d in range(1, num_days_in_month + 1):
        dt = datetime(now.year, now.month, d)
        daily_trend.append({
            "day": d,
            "date": f"{month_name} {d:02d}",
            "trips": counts_by_day.get(d, 0),
            "weekday": weekdays_abbr[dt.weekday()],
            "isPastOrToday": d <= current_day
        })

    total_trips = len(month_entries)
    active_days_count = len(counts_by_day)

    # 4. Hourly Distribution from real entries
    morning_trips = sum(1 for e in month_entries if 7 <= e.first_observed_at.hour <= 10)
    afternoon_trips = sum(1 for e in month_entries if 11 <= e.first_observed_at.hour <= 14)
    evening_trips = sum(1 for e in month_entries if 15 <= e.first_observed_at.hour <= 18)
    night_trips = max(0, total_trips - morning_trips - afternoon_trips - evening_trips)

    hourly_distribution = [
        {"slot": "Morning Rush (07:00 - 10:00)", "shortSlot": "07-10 AM", "trips": morning_trips, "pct": round(morning_trips / max(1, total_trips) * 100, 1), "color": "#3b82f6"},
        {"slot": "Mid-day Transit (11:00 - 14:00)", "shortSlot": "11-02 PM", "trips": afternoon_trips, "pct": round(afternoon_trips / max(1, total_trips) * 100, 1), "color": "#10b981"},
        {"slot": "Evening Return (15:00 - 18:00)", "shortSlot": "03-06 PM", "trips": evening_trips, "pct": round(evening_trips / max(1, total_trips) * 100, 1), "color": "#f59e0b"},
        {"slot": "Night Access (19:00 - 22:00)", "shortSlot": "07-10 PM", "trips": night_trips, "pct": round(night_trips / max(1, total_trips) * 100, 1), "color": "#8b5cf6"}
    ]

    # 5. Gate Ingress Distribution from real entries
    gate_counts: Dict[str, int] = {}
    for e in month_entries:
        gid = e.primary_camera_id or "Gate"
        gate_counts[gid] = gate_counts.get(gid, 0) + 1

    gate_palette = ["#3b82f6", "#10b981", "#6366f1", "#f59e0b"]
    gate_distribution = [
        {"gate": gid, "name": gid, "trips": cnt, "color": gate_palette[i % len(gate_palette)]}
        for i, (gid, cnt) in enumerate(gate_counts.items())
    ]

    # 6. Recent Ingress Log (real DB entries only)
    recent_entries = [
        {
            "id": str(e.id),
            "timestamp": e.first_observed_at.strftime("%d %b %Y, %I:%M %p") if e.first_observed_at else "Recent",
            "gate": e.primary_camera_id or "Gate Camera",
            "plate": e.registration_number or "UNKNOWN",
            "vehicle_type": "Vehicle",
            "barrier_status": "LIFTED_AUTOMATIC" if e.authorization_state == "AUTHORIZED" else "REVIEW",
            "clearance_ms": None,
            "verification_method": e.resolution_method or "YOLOv11 ANPR",
            "status": e.authorization_state or "AUTHORIZED"
        }
        for e in db_entries[:10]
    ]

    weeks_elapsed = max(0.5, current_day / 7.0)
    weekly_frequency_val = round(active_days_count / weeks_elapsed, 1) if active_days_count > 0 else 0.0
    most_frequent_gate = max(gate_counts, key=lambda g: gate_counts[g]) if gate_counts else "No entries yet"
    peak_slot: Optional[Dict[str, Any]] = max(hourly_distribution, key=lambda s: s["trips"]) if total_trips > 0 else None
    peak_window_label = str(peak_slot["slot"]) if (peak_slot is not None and int(peak_slot["trips"]) > 0) else "No trips yet"

    return {
        "summary": {
            "total_trips_this_month": total_trips,
            "registered_vehicles_count": len(registered_vehicles),
            "days_active_this_month": active_days_count,
            "weekly_travel_frequency": f"{weekly_frequency_val} days / week",
            "peak_travel_window": peak_window_label,
            "avg_daily_trips": round(total_trips / max(1, active_days_count), 1) if active_days_count > 0 else 0.0,
            "on_time_ingress_rate": "N/A",
            "avg_barrier_lift_ms": "N/A",
            "most_frequent_gate": most_frequent_gate
        },
        "registered_vehicles": registered_vehicles,
        "daily_ingress_trend": daily_trend,
        "hourly_distribution": hourly_distribution,
        "gate_distribution": gate_distribution,
        "recent_entries": recent_entries
    }
