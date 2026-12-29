import sys
from pathlib import Path

# Ensure project root is always in sys.path regardless of current working directory
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from contextlib import asynccontextmanager
from typing import Dict, Any
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from backend.core.config import settings
from backend.core.database import init_db, engine
from backend.core.ws_manager import ws_manager
from backend.core.auth import get_current_user
from backend.api import cameras, authorized, entries, vision, auth, gate
from backend.reconciliation.sweeper import handoff_sweeper


@asynccontextmanager
async def lifespan(app: FastAPI):
    import asyncio
    init_db()
    ws_manager.set_loop(asyncio.get_running_loop())
    from backend.core.database import SessionLocal
    from backend.api.cameras import cleanup_preexisting_test_cameras
    from backend.models.camera import Camera
    from backend.ingestion.stream_pool import camera_stream_pool
    db = SessionLocal()
    try:
        if settings.CLEANUP_DEMO_CAMERAS:
            cleanup_preexisting_test_cameras(db)
        active_cams = db.query(Camera).filter(Camera.is_active == True).all()
        for cam in active_cams:
            if cam.stream_url:
                camera_stream_pool.register_camera(cam.id, cam.stream_url, cam.name)
                if settings.ENABLE_IN_PROCESS_ANPR:
                    camera_stream_pool.start_camera_worker(cam.id)
    finally:
        db.close()
    handoff_sweeper.start()
    ws_manager.start_redis_listener()
    try:
        yield
    finally:
        ws_manager.stop_redis_listener()
        camera_stream_pool.stop_all()
        handoff_sweeper.stop()


app = FastAPI(
    title="Campus Gate - Central Vehicle Auditing Server",
    description="Multi-Camera Vehicle Identification and Entry Auditing API based on Final Project Blueprint.",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS setup - Hardened to disallow unrestricted wildcard origins with credentials
safe_cors_origins = [o for o in settings.CORS_ORIGINS if o != "*"]
if not safe_cors_origins:
    safe_cors_origins = ["http://localhost:3000", "http://localhost:5173", "http://127.0.0.1:3000", "http://127.0.0.1:5173"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=safe_cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allow_headers=["Authorization", "Content-Type", "Accept", "Origin", "X-Requested-With"],
)

# Defense-in-depth Security Headers Middleware
@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response

# Static crops and frontend distribution directories
static_dir = settings.BASE_DIR / "backend" / "static"
static_dir.mkdir(parents=True, exist_ok=True)
app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")

frontend_dist = settings.BASE_DIR / "frontend" / "dist"
if (frontend_dist / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(frontend_dist / "assets")), name="frontend_assets")

# Include Routers
app.include_router(auth.router)
app.include_router(cameras.router)
app.include_router(authorized.router)
app.include_router(entries.router)
app.include_router(vision.router)
app.include_router(gate.router)

@app.post("/api/sweeper/run", tags=["System Maintenance"])
def run_sweeper_pass(current_user: Dict[str, Any] = Depends(get_current_user)):
    """Triggers an explicit handoff sweeper pass. Requires operator credentials."""
    role = (current_user.get("role") or "").lower()
    if role not in ["admin", "guard"] and not current_user.get("is_superadmin"):
        raise HTTPException(
            status_code=403,
            detail=f"Access denied: Role '{role}' is not authorized to trigger system sweeper."
        )
    reconciled = handoff_sweeper.sweep_once()
    return {"status": "completed", "reconciled": reconciled}

@app.websocket("/ws/live-feed")
async def websocket_live_feed(websocket: WebSocket):
    await ws_manager.connect(websocket)
    try:
        while True:
            # Keep connection open and await any client heartbeat
            data = await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception:
        ws_manager.disconnect(websocket)

from fastapi.responses import FileResponse

@app.get("/health", tags=["System"])
def health_check():
    db_status = "healthy"
    try:
        with engine.connect() as conn:
            pass
    except Exception as e:
        db_status = f"degraded ({e})"

    return {
        "status": "online",
        "service": "Campus Gate Central Server",
        "database": db_status,
        "weights_present": settings.WEIGHTS_PATH.exists()
    }

@app.get("/", response_class=FileResponse, tags=["Dashboard"])
def get_dashboard():
    dist_index = frontend_dist / "index.html"
    if dist_index.exists():
        return FileResponse(str(dist_index))
    return FileResponse(str(static_dir / "index.html"))

@app.get("/dashboard", response_class=FileResponse, tags=["Dashboard"])
def get_dashboard_alias():
    dist_index = frontend_dist / "index.html"
    if dist_index.exists():
        return FileResponse(str(dist_index))
    return FileResponse(str(static_dir / "index.html"))

@app.get("/api", tags=["System"])
def api_info():
    return {
        "message": "Welcome to Campus Gate API Server",
        "docs_url": "/docs",
        "health_url": "/health",
        "dashboard_url": "/"
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host=settings.API_HOST, port=settings.API_PORT, reload=True)
