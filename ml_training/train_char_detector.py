"""
Synthetic + Augmented 36-Class License Plate Character Detector Trainer.

Generates realistic single-row (Indian HSRP, BH-series, UK/EU) and two-row
license plate crops with exact homography-transformed character bounding boxes,
matches the preprocessing used by `YOLOCharacterEngine`, and trains a YOLO11n
character detector (`char_detector.pt`) without horizontal/vertical flips.
"""

import os
import random
import shutil
import string
from pathlib import Path
from typing import List, Tuple

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

# Ensure Ultralytics config stays inside workspace
REPO_ROOT = Path(__file__).resolve().parent.parent
os.environ.setdefault("YOLO_CONFIG_DIR", str(REPO_ROOT / ".ultralytics"))

from ultralytics import YOLO

CLASSES = list(string.digits) + list(string.ascii_uppercase)  # 0-9 (0..9), A-Z (10..35)
CHAR_TO_ID = {ch: idx for idx, ch in enumerate(CLASSES)}

FONT_DIR = Path(r"C:\Windows\Fonts")
PLATE_FONTS = [
    "arialbd.ttf",
    "ARIALNB.TTF",
    "bahnschrift.ttf",
    "impact.ttf",
    "consolab.ttf",
    "calibrib.ttf",
    "verdanab.ttf",
    "tahomabd.ttf",
    "segoeuib.ttf",
    "framd.ttf",
]


def load_fonts() -> List[ImageFont.FreeTypeFont]:
    loaded = []
    for fname in PLATE_FONTS:
        fpath = FONT_DIR / fname
        if fpath.exists():
            for size in (46, 52, 58):
                try:
                    loaded.append(ImageFont.truetype(str(fpath), size=size))
                except Exception:
                    pass
    if not loaded:
        loaded.append(ImageFont.load_default())
    return loaded


def sample_plate_lines(rng: random.Random) -> Tuple[List[str], bool]:
    """Generates balanced character-frequency plate strings (single-row or 2-row)."""
    style = rng.choice(["indian_1row", "indian_1row", "uk_1row", "uk_1row", "indian_2row", "balanced_rand"])
    digits = string.digits
    letters = string.ascii_uppercase

    if style == "indian_1row":
        if rng.random() < 0.15:
            # Bharat series: 22BH1234AA
            s = f"{rng.choice(digits)}{rng.choice(digits)}BH{''.join(rng.choices(digits, k=4))}{''.join(rng.choices(letters, k=2))}"
        else:
            s = f"{''.join(rng.choices(letters, k=2))}{''.join(rng.choices(digits, k=2))}{''.join(rng.choices(letters, k=rng.choice([1, 2])))}{''.join(rng.choices(digits, k=4))}"
        return [s], False
    elif style == "uk_1row":
        p1 = f"{''.join(rng.choices(letters, k=2))}{''.join(rng.choices(digits, k=2))}"
        p2 = f"{''.join(rng.choices(letters, k=3))}"
        return [f"{p1} {p2}"], False
    elif style == "indian_2row":
        l1 = f"{''.join(rng.choices(letters, k=2))}{''.join(rng.choices(digits, k=2))}"
        l2 = f"{''.join(rng.choices(letters, k=2))}{''.join(rng.choices(digits, k=4))}"
        return [l1, l2], True
    else:
        # Uniform random characters so rare letters (Q, X, Z, J, K) get equal coverage
        n = rng.randint(6, 9)
        s = "".join(rng.choices(CLASSES, k=n))
        return [s], False


def pick_plate_colors(rng: random.Random) -> Tuple[Tuple[int, int, int], Tuple[int, int, int]]:
    scheme = rng.choice(["white", "white", "yellow", "green_ev", "black_rental"])
    if scheme == "white":
        bg = (rng.randint(215, 248), rng.randint(215, 248), rng.randint(215, 248))
        fg = (rng.randint(10, 40), rng.randint(10, 40), rng.randint(10, 40))
    elif scheme == "yellow":
        bg = (rng.randint(220, 250), rng.randint(185, 225), rng.randint(30, 80))
        fg = (rng.randint(10, 40), rng.randint(10, 40), rng.randint(10, 40))
    elif scheme == "green_ev":
        bg = (rng.randint(15, 45), rng.randint(100, 150), rng.randint(45, 85))
        fg = (rng.randint(220, 250), rng.randint(220, 250), rng.randint(220, 250))
    else:
        bg = (rng.randint(15, 40), rng.randint(15, 40), rng.randint(15, 40))
        fg = (rng.randint(220, 250), rng.randint(200, 245), rng.randint(60, 245))
    return bg, fg


def render_plate_sample(
    rng: random.Random,
    fonts: List[ImageFont.FreeTypeFont],
) -> Tuple[np.ndarray, List[Tuple[int, float, float, float, float]]]:
    """Renders a plate image (BGR) and returns YOLO labels [(cls_id, cx, cy, bw, bh), ...]."""
    lines, is_two_row = sample_plate_lines(rng)
    bg_rgb, fg_rgb = pick_plate_colors(rng)
    font = rng.choice(fonts)

    add_left_badge = rng.random() < 0.35
    badge_w = rng.randint(22, 34) if add_left_badge else 0
    pad_x = rng.randint(14, 28)
    pad_y = rng.randint(10, 22)
    char_gap = rng.randint(2, 8)
    line_gap = rng.randint(8, 16)

    # Measure each glyph bounding box
    dummy_img = Image.new("RGB", (10, 10))
    dummy_draw = ImageDraw.Draw(dummy_img)

    line_glyphs = []
    max_line_w = 0
    total_h = 0
    line_heights = []

    for line in lines:
        glyphs = []
        cur_w = 0
        max_gh = 0
        for ch in line:
            if ch == " ":
                cur_w += rng.randint(10, 20)
                continue
            bbox = dummy_draw.textbbox((0, 0), ch, font=font)
            gw = max(1, bbox[2] - bbox[0])
            gh = max(1, bbox[3] - bbox[1])
            glyphs.append((ch, cur_w, bbox[0], bbox[1], gw, gh))
            cur_w += gw + char_gap
            max_gh = max(max_gh, gh)
        if glyphs:
            cur_w -= char_gap
        max_line_w = max(max_line_w, cur_w)
        line_glyphs.append((glyphs, cur_w, max_gh))
        line_heights.append(max_gh)
        total_h += max_gh

    if len(lines) > 1:
        total_h += line_gap * (len(lines) - 1)

    plate_w = badge_w + pad_x * 2 + max(max_line_w, 80)
    plate_h = pad_y * 2 + max(total_h, 40)

    canvas = Image.new("RGB", (plate_w, plate_h), bg_rgb)
    draw = ImageDraw.Draw(canvas)

    # Optional plate border
    if rng.random() < 0.7:
        draw.rectangle([2, 2, plate_w - 3, plate_h - 3], outline=fg_rgb, width=rng.randint(1, 3))

    # Optional left blue IND/GB strip (not labeled as characters)
    if add_left_badge:
        draw.rectangle([0, 0, badge_w, plate_h], fill=(20, 65, 165))

    raw_boxes = []  # (cls_id, x1, y1, x2, y2)
    cur_y = pad_y
    for (glyphs, lw, lh) in line_glyphs:
        start_x = badge_w + pad_x + (max_line_w - lw) // 2
        for ch, rel_x, ox, oy, gw, gh in glyphs:
            gx = start_x + rel_x
            gy = cur_y + (lh - gh) // 2
            draw.text((gx - ox, gy - oy), ch, font=font, fill=fg_rgb)
            if ch in CHAR_TO_ID:
                raw_boxes.append((CHAR_TO_ID[ch], float(gx), float(gy), float(gx + gw), float(gy + gh)))
        cur_y += lh + line_gap

    img_bgr = cv2.cvtColor(np.array(canvas), cv2.COLOR_RGB2BGR)

    # Add realistic surrounding bumper/border padding so characters aren't flush against image edges
    b_top = rng.randint(6, 20)
    b_bot = rng.randint(6, 20)
    b_left = rng.randint(8, 24)
    b_right = rng.randint(8, 24)
    border_col = (rng.randint(30, 140), rng.randint(30, 140), rng.randint(30, 140))
    img_bgr = cv2.copyMakeBorder(img_bgr, b_top, b_bot, b_left, b_right, cv2.BORDER_CONSTANT, value=border_col)
    raw_boxes = [(cid, x1 + b_left, y1 + b_top, x2 + b_left, y2 + b_top) for cid, x1, y1, x2, y2 in raw_boxes]

    h, w = img_bgr.shape[:2]

    # Perspective + rotation homography
    src_pts = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    jitter_x = w * 0.06
    jitter_y = h * 0.10
    dst_pts = np.float32([
        [rng.uniform(-jitter_x * 0.4, jitter_x), rng.uniform(-jitter_y * 0.4, jitter_y)],
        [w - rng.uniform(-jitter_x * 0.4, jitter_x), rng.uniform(-jitter_y * 0.4, jitter_y)],
        [w - rng.uniform(-jitter_x * 0.4, jitter_x), h - rng.uniform(-jitter_y * 0.4, jitter_y)],
        [rng.uniform(-jitter_x * 0.4, jitter_x), h - rng.uniform(-jitter_y * 0.4, jitter_y)],
    ])
    M = cv2.getPerspectiveTransform(src_pts, dst_pts)

    # Optional planar tilt (-12 to +12 deg)
    angle = rng.uniform(-12.0, 12.0)
    R = np.eye(3, dtype=np.float32)
    R[:2, :] = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, 1.0)
    H = R @ M

    warped = cv2.warpPerspective(img_bgr, H, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)

    # Transform bounding boxes through H
    yolo_labels = []
    for cid, x1, y1, x2, y2 in raw_boxes:
        corners = np.float32([[[x1, y1], [x2, y1], [x2, y2], [x1, y2]]])
        t_corners = cv2.perspectiveTransform(corners, H)[0]
        nx1 = max(0.0, min(float(w - 1), float(np.min(t_corners[:, 0]))))
        ny1 = max(0.0, min(float(h - 1), float(np.min(t_corners[:, 1]))))
        nx2 = max(0.0, min(float(w - 1), float(np.max(t_corners[:, 0]))))
        ny2 = max(0.0, min(float(h - 1), float(np.max(t_corners[:, 1]))))
        bw = (nx2 - nx1) / w
        bh = (ny2 - ny1) / h
        if bw > 0.015 and bh > 0.05:
            cx = ((nx1 + nx2) / 2.0) / w
            cy = ((ny1 + ny2) / 2.0) / h
            yolo_labels.append((cid, cx, cy, bw, bh))

    # Realistic camera degradations: blur, downscale-upscale (H.264 / low-res CCTV), noise, CLAHE
    if rng.random() < 0.55:
        scale_down = rng.uniform(0.45, 0.85)
        sw = max(48, int(w * scale_down))
        sh = max(20, int(h * scale_down))
        warped = cv2.resize(warped, (sw, sh), interpolation=cv2.INTER_AREA)
        warped = cv2.resize(warped, (w, h), interpolation=cv2.INTER_CUBIC)

    if rng.random() < 0.45:
        k = rng.choice([3, 5])
        warped = cv2.GaussianBlur(warped, (k, k), rng.uniform(0.3, 1.1))

    if rng.random() < 0.5:
        alpha = rng.uniform(0.7, 1.35)
        beta = rng.randint(-30, 30)
        warped = cv2.convertScaleAbs(warped, alpha=alpha, beta=beta)

    # Match YOLOCharacterEngine lighting-invariant enhancement on ~40% of samples
    if rng.random() < 0.4:
        lab = cv2.cvtColor(warped, cv2.COLOR_BGR2LAB)
        l_ch, a_ch, b_ch = cv2.split(lab)
        clahe = cv2.createCLAHE(clipLimit=2.4, tileGridSize=(8, 8))
        warped = cv2.cvtColor(cv2.merge((clahe.apply(l_ch), a_ch, b_ch)), cv2.COLOR_LAB2BGR)

    if rng.random() < 0.2:
        warped = cv2.bitwise_not(warped)

    # Add light Gaussian sensor noise
    if rng.random() < 0.5:
        noise = np.random.normal(0, rng.uniform(2.0, 8.0), warped.shape).astype(np.float32)
        warped = np.clip(warped.astype(np.float32) + noise, 0, 255).astype(np.uint8)

    return warped, yolo_labels


def build_dataset(dataset_dir: Path, n_train: int = 2000, n_val: int = 350, seed: int = 42) -> Path:
    rng = random.Random(seed)
    np.random.seed(seed)
    fonts = load_fonts()

    if dataset_dir.exists():
        shutil.rmtree(dataset_dir)

    for split, count in (("train", n_train), ("val", n_val)):
        img_dir = dataset_dir / "images" / split
        lbl_dir = dataset_dir / "labels" / split
        img_dir.mkdir(parents=True, exist_ok=True)
        lbl_dir.mkdir(parents=True, exist_ok=True)

        for idx in range(count):
            img, labels = render_plate_sample(rng, fonts)
            stem = f"plate_{split}_{idx:05d}"
            cv2.imwrite(str(img_dir / f"{stem}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, rng.randint(65, 96)])
            with open(lbl_dir / f"{stem}.txt", "w", encoding="utf-8") as f:
                for cid, cx, cy, bw, bh in labels:
                    f.write(f"{cid} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}\n")

    yaml_path = dataset_dir / "char_data.yaml"
    names_block = "\n".join(f"  {i}: '{ch}'" for i, ch in enumerate(CLASSES))
    yaml_content = (
        f"path: {dataset_dir.as_posix()}\n"
        f"train: images/train\n"
        f"val: images/val\n"
        f"nc: {len(CLASSES)}\n"
        f"names:\n{names_block}\n"
    )
    yaml_path.write_text(yaml_content, encoding="utf-8")
    print(f"[✓] Generated {n_train} train + {n_val} val plate crops at {dataset_dir}")
    return yaml_path


def train_char_detector():
    dataset_dir = REPO_ROOT / "ml_training" / "datasets" / "char_detector"
    yaml_path = build_dataset(dataset_dir, n_train=2000, n_val=350, seed=42)

    base_weights = REPO_ROOT / "backend" / "vision" / "weights" / "best.pt"
    print(f"[*] Initializing YOLO11n character detector from backbone: {base_weights}")
    model = YOLO(str(base_weights))

    runs_dir = REPO_ROOT / "ml_training" / "runs"
    results = model.train(
        data=str(yaml_path),
        epochs=18,
        imgsz=320,
        batch=32,
        workers=4,
        patience=6,
        device="cpu",
        project=str(runs_dir),
        name="char_detector",
        exist_ok=True,
        fliplr=0.0,   # Never flip characters horizontally
        flipud=0.0,   # Never flip characters vertically
        mosaic=0.0,   # Keep full plate geometry intact
        mixup=0.0,
        degrees=5.0,
        scale=0.15,
        translate=0.05,
        verbose=True,
    )

    best_ckpt = Path(results.save_dir) / "weights" / "best.pt"
    if not best_ckpt.exists():
        raise FileNotFoundError(f"Expected trained checkpoint not found at {best_ckpt}")

    target_backend = REPO_ROOT / "backend" / "vision" / "weights" / "char_detector.pt"
    target_ml = REPO_ROOT / "ml_training" / "weights" / "char_detector.pt"
    target_backend.parent.mkdir(parents=True, exist_ok=True)
    target_ml.parent.mkdir(parents=True, exist_ok=True)

    shutil.copy2(best_ckpt, target_backend)
    shutil.copy2(best_ckpt, target_ml)
    print(f"[✓] Saved char_detector.pt to {target_backend} and {target_ml}")


if __name__ == "__main__":
    train_char_detector()
