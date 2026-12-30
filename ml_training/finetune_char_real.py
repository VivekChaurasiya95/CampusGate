"""
Fine-tunes char_detector.pt on real Indian license plate character crops
(kaggle_plate_chars_ocr: 209 plates, 2,026 VOC XML character boxes) mixed with
a balanced synthetic subset from ml_training/datasets/char_detector.
"""

import os
import random
import shutil
import string
import xml.etree.ElementTree as ET
from pathlib import Path

from typing import Dict, List, Tuple

import cv2

REPO_ROOT = Path(__file__).resolve().parent.parent
os.environ.setdefault("YOLO_CONFIG_DIR", str(REPO_ROOT / ".ultralytics"))

from ultralytics import YOLO

CLASSES = list(string.digits) + list(string.ascii_uppercase)
CHAR_TO_ID = {ch: idx for idx, ch in enumerate(CLASSES)}


def convert_voc_to_yolo(
    xml_path: Path, img_w: int, img_h: int
) -> List[Tuple[int, float, float, float, float]]:
    root = ET.parse(xml_path).getroot()
    labels: List[Tuple[int, float, float, float, float]] = []
    for obj in root.findall("object"):
        name = (obj.findtext("name") or "").strip().upper()
        if name not in CHAR_TO_ID:
            continue
        bnd = obj.find("bndbox")
        if bnd is None:
            continue
        xmin = float(bnd.findtext("xmin", "0"))
        ymin = float(bnd.findtext("ymin", "0"))
        xmax = float(bnd.findtext("xmax", "0"))
        ymax = float(bnd.findtext("ymax", "0"))
        cx = max(0.0, min(1.0, ((xmin + xmax) / 2.0) / img_w))
        cy = max(0.0, min(1.0, ((ymin + ymax) / 2.0) / img_h))
        bw = max(0.001, min(1.0, (xmax - xmin) / img_w))
        bh = max(0.001, min(1.0, (ymax - ymin) / img_h))
        labels.append((CHAR_TO_ID[name], cx, cy, bw, bh))
    return labels


def build_finetune_dataset(out_dir: Path, seed: int = 42) -> Path:
    rng = random.Random(seed)
    if out_dir.exists():
        shutil.rmtree(out_dir)

    for split in ("train", "val"):
        (out_dir / "images" / split).mkdir(parents=True, exist_ok=True)
        (out_dir / "labels" / split).mkdir(parents=True, exist_ok=True)

    # 1. Load real Kaggle VOC dataset (209 Indian plates)
    kaggle_root = REPO_ROOT / "ml_training" / "datasets" / "kaggle_plate_chars_ocr" / "LP-characters"
    xml_files = sorted(kaggle_root.rglob("*.xml"))
    img_by_stem: Dict[str, Path] = {}
    for ext in ("*.jpg", "*.jpeg", "*.png"):
        for p in kaggle_root.rglob(ext):
            img_by_stem[p.stem] = p

    paired = [(xml_p, img_by_stem[xml_p.stem]) for xml_p in xml_files if xml_p.stem in img_by_stem]
    rng.shuffle(paired)

    n_val_real = max(30, int(len(paired) * 0.16))
    real_splits = {"val": paired[:n_val_real], "train": paired[n_val_real:]}

    real_counts = {"train": 0, "val": 0}
    for split, items in real_splits.items():
        # Oversample real train plates (3x: raw + CLAHE + slight blur) so real domain dominates
        copies = 3 if split == "train" else 1
        for xml_p, img_p in items:
            img = cv2.imread(str(img_p))
            if img is None:
                continue
            h, w = img.shape[:2]
            labels = convert_voc_to_yolo(xml_p, w, h)
            if not labels:
                continue
            lbl_text = "\n".join(f"{c} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}" for c, cx, cy, bw, bh in labels) + "\n"

            for c_idx in range(copies):
                stem = f"real_{xml_p.stem}_{c_idx}"
                aug_img = img.copy()
                if c_idx == 1:
                    lab = cv2.cvtColor(aug_img, cv2.COLOR_BGR2LAB)
                    l_ch, a_ch, b_ch = cv2.split(lab)
                    clahe = cv2.createCLAHE(clipLimit=2.4, tileGridSize=(8, 8))
                    aug_img = cv2.cvtColor(cv2.merge([clahe.apply(l_ch), a_ch, b_ch]), cv2.COLOR_LAB2BGR)
                elif c_idx == 2:
                    aug_img = cv2.GaussianBlur(aug_img, (3, 3), 0.7)
                    aug_img = cv2.convertScaleAbs(aug_img, alpha=1.15, beta=-10)

                cv2.imwrite(str(out_dir / "images" / split / f"{stem}.jpg"), aug_img)
                (out_dir / "labels" / split / f"{stem}.txt").write_text(lbl_text, encoding="utf-8")
                real_counts[split] += 1

    # 2. Mix balanced synthetic samples so all 36 classes remain covered
    synth_root = REPO_ROOT / "ml_training" / "datasets" / "char_detector"
    synth_counts = {"train": 0, "val": 0}
    for split, limit in (("train", 600), ("val", 100)):
        s_imgs = sorted((synth_root / "images" / split).glob("*.jpg"))
        rng.shuffle(s_imgs)
        for p in s_imgs[:limit]:
            lbl = synth_root / "labels" / split / f"{p.stem}.txt"
            if not lbl.exists():
                continue
            shutil.copy2(p, out_dir / "images" / split / f"synth_{p.name}")
            shutil.copy2(lbl, out_dir / "labels" / split / f"synth_{p.stem}.txt")
            synth_counts[split] += 1

    yaml_path = out_dir / "char_finetune.yaml"
    names_block = "\n".join(f"  {i}: '{ch}'" for i, ch in enumerate(CLASSES))
    yaml_path.write_text(
        f"path: {out_dir.as_posix()}\n"
        f"train: images/train\n"
        f"val: images/val\n"
        f"nc: {len(CLASSES)}\n"
        f"names:\n{names_block}\n",
        encoding="utf-8",
    )
    print(f"[✓] Built fine-tune dataset: real={real_counts}, synth={synth_counts}")
    return yaml_path


def run_finetune():
    out_dir = REPO_ROOT / "ml_training" / "datasets" / "char_finetune_combined"
    yaml_path = build_finetune_dataset(out_dir)

    base_char = REPO_ROOT / "backend" / "vision" / "weights" / "char_detector.pt"
    print(f"[*] Fine-tuning from {base_char}...")
    model = YOLO(str(base_char))
    results = model.train(
        data=str(yaml_path),
        epochs=14,
        imgsz=320,
        batch=32,
        workers=4,
        lr0=0.002,
        patience=5,
        device="cpu",
        project=str(REPO_ROOT / "ml_training" / "runs"),
        name="char_detector_finetune",
        exist_ok=True,
        fliplr=0.0,
        flipud=0.0,
        mosaic=0.0,
        mixup=0.0,
        degrees=4.0,
        scale=0.12,
        translate=0.04,
        verbose=True,
    )

    save_dir = getattr(results, "save_dir", None) or (
        REPO_ROOT / "ml_training" / "runs" / "char_detector_finetune"
    )
    best_ckpt = Path(save_dir) / "weights" / "best.pt"
    if not best_ckpt.exists():
        raise FileNotFoundError(f"Missing fine-tuned checkpoint at {best_ckpt}")

    shutil.copy2(best_ckpt, REPO_ROOT / "backend" / "vision" / "weights" / "char_detector.pt")
    shutil.copy2(best_ckpt, REPO_ROOT / "ml_training" / "weights" / "char_detector.pt")
    print("[✓] Updated char_detector.pt with real-plate fine-tuned weights!")


if __name__ == "__main__":
    run_finetune()
