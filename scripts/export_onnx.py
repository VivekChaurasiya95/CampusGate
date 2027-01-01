"""
One-time export script: converts CampusGate YOLOv11 `.pt` weights to `.onnx`
for faster, lighter CPU inference via `onnxruntime`.

Usage:
    pip install onnx onnxruntime
    python scripts/export_onnx.py
"""

from pathlib import Path
from ultralytics import YOLO

WEIGHTS_DIR = Path(__file__).resolve().parent.parent / "backend" / "vision" / "weights"
MODELS = ["best.pt", "char_detector.pt"]


def main() -> None:
    for name in MODELS:
        pt_path = WEIGHTS_DIR / name
        if not pt_path.exists():
            print(f"[SKIP] {pt_path} not found.")
            continue
        print(f"[EXPORT] Exporting {pt_path.name} -> ONNX (imgsz=640)...")
        model = YOLO(str(pt_path))
        out = model.export(format="onnx", imgsz=640, simplify=True, dynamic=False)
        print(f"[DONE] Saved: {out}")


if __name__ == "__main__":
    main()

