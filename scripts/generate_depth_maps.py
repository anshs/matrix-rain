"""Pre-generates normalized grayscale depth maps for the default server images.

Uses Depth Anything V2 Small (Apache 2.0) to write compact 8-bit PNG depth maps
to src/assets/depth/ so the built-in images render in 3D instantly on load.
"""

from pathlib import Path
import numpy as np
from PIL import Image
from transformers import pipeline

MODEL_ID = "depth-anything/Depth-Anything-V2-Small-hf"
MAX_SIZE = 512
SUPPORTED_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def normalize_depth(depth_array: np.ndarray) -> np.ndarray:
    """Normalizes a 2D float depth array to uint8 0..255 (0=far, 255=near)."""
    min_val = float(depth_array.min())
    max_val = float(depth_array.max())
    if max_val <= min_val:
        return np.full(depth_array.shape, 128, dtype=np.uint8)
    scaled = (depth_array - min_val) / (max_val - min_val) * 255.0
    return np.clip(scaled, 0, 255).astype(np.uint8)


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    input_dir = repo_root / "src" / "assets" / "images"
    output_dir = repo_root / "src" / "assets" / "depth"
    output_dir.mkdir(parents=True, exist_ok=True)

    images = sorted(
        p for p in input_dir.iterdir()
        if p.is_file() and p.suffix.lower() in SUPPORTED_EXTS
    )
    print(f"Loading {MODEL_ID} for {len(images)} images...")
    estimator = pipeline("depth-estimation", model=MODEL_ID)

    for img_path in images:
        print(f"Processing {img_path.name}...")
        with Image.open(img_path) as img:
            rgb = img.convert("RGB")
            rgb.thumbnail((MAX_SIZE, MAX_SIZE), Image.Resampling.LANCZOS)
            result = estimator(rgb)
            depth_arr = np.array(result["depth"], dtype=np.float32)
            out_path = output_dir / f"{img_path.stem}-depth.png"
            Image.fromarray(normalize_depth(depth_arr), mode="L").save(out_path, optimize=True)
            print(f"  Saved {out_path.relative_to(repo_root)} ({out_path.stat().st_size // 1024} KB)")

    print("Done.")


if __name__ == "__main__":
    main()
