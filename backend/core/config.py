import os
from pathlib import Path
from dotenv import load_dotenv

# Load .env file from project root
_BASE_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(_BASE_DIR / ".env")

if "YOLO_CONFIG_DIR" not in os.environ:
    os.environ["YOLO_CONFIG_DIR"] = str(_BASE_DIR / ".ultralytics")

class Settings:
    BASE_DIR: Path = _BASE_DIR
    
    # Database
    raw_db_url = os.getenv(
        "DATABASE_URL", 
        "postgresql+psycopg2://campusgate:campusgate_secret@localhost:5433/campusgate_db"
    )
    if raw_db_url.startswith("postgresql://"):
        raw_db_url = raw_db_url.replace("postgresql://", "postgresql+psycopg2://", 1)
        
    DATABASE_URL: str = raw_db_url
    FALLBACK_SQLITE_URL: str = os.getenv(
        "FALLBACK_SQLITE_URL",
        f"sqlite:///{(_BASE_DIR / 'campusgate.db').as_posix()}",
    )

    # Vision
    WEIGHTS_PATH: Path = BASE_DIR / os.getenv("VISION_WEIGHTS_PATH", "backend/vision/weights/best.pt")
    DETECTION_CONF_THRESHOLD: float = float(os.getenv("DETECTION_CONF_THRESHOLD", "0.35"))
    DETECTION_IMGSZ: int = int(os.getenv("DETECTION_IMGSZ", "640"))
    VISION_DEVICE: str = os.getenv("VISION_DEVICE", "auto")
    PLATE_QUALITY_MIN_SCORE: float = float(os.getenv("PLATE_QUALITY_MIN_SCORE", "0.40"))
    ALLOW_UNVALIDATED_PLATES: bool = os.getenv("ALLOW_UNVALIDATED_PLATES", "true").lower() in ("1", "true", "yes")
    ENABLE_IN_PROCESS_ANPR: bool = os.getenv("ENABLE_IN_PROCESS_ANPR", "true").lower() in ("1", "true", "yes")
    CLEANUP_DEMO_CAMERAS: bool = os.getenv("CLEANUP_DEMO_CAMERAS", "false").lower() in ("1", "true", "yes")
    VISION_INGEST_SECRET: str = os.getenv("VISION_INGEST_SECRET", "")
    
    # Redis & Crop Cache
    REDIS_URL: str = os.getenv("REDIS_URL", "redis://localhost:6379/0")
    CROP_RETENTION_HOURS: int = int(os.getenv("CROP_RETENTION_HOURS", "24"))
    
    # App & Security
    ENVIRONMENT: str = os.getenv("ENVIRONMENT", "development")
    API_PORT: int = int(os.getenv("API_PORT", "8000"))
    API_HOST: str = os.getenv("API_HOST", "0.0.0.0")
    raw_cors = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:3000,http://localhost:5173,http://127.0.0.1:3000,http://127.0.0.1:5173"
    )
    CORS_ORIGINS: list = [
        origin.strip() for origin in raw_cors.split(",") 
        if origin.strip() and origin.strip() != "*"
    ]
    if not CORS_ORIGINS:
        CORS_ORIGINS = ["http://localhost:3000", "http://localhost:5173", "http://127.0.0.1:3000", "http://127.0.0.1:5173"]

    # Official Google OAuth & Superadmin Whitelist
    GOOGLE_CLIENT_ID: str = os.getenv("GOOGLE_CLIENT_ID", "")
    GOOGLE_CLIENT_SECRET: str = os.getenv("GOOGLE_CLIENT_SECRET", "")
    JWT_SECRET_KEY: str = os.getenv("JWT_SECRET_KEY", "campusgate_super_secret_jwt_key_2026_ai")
    
    # Project Contributors permanently elevated to Superadmin
    SUPERADMIN_EMAILS: list = [
        email.strip().lower() for email in os.getenv(
            "SUPERADMIN_EMAILS",
            "24cd10ar15@mitsgwl.ac.in,vivekchaurasiya943@gmail.com,sarveshsingh8462@gmail.com,arin.gupta@mits.ac.in,admin@campusgate.edu"
        ).split(",") if email.strip()
    ]

settings = Settings()


def resolve_preferred_weights(pt_path: Path) -> Path:
    """
    Prefers an exported `.onnx` model alongside `pt_path` when `onnxruntime`
    is installed for faster CPU inference. Falls back safely to `.pt`.
    """
    import importlib.util

    onnx_candidate = pt_path.with_suffix(".onnx")
    if onnx_candidate.exists() and importlib.util.find_spec("onnxruntime") is not None:
        return onnx_candidate
    return pt_path
