#!/usr/bin/env python3
"""
Download and pre-process the CC0 assets used by the game (Poly Haven).

The processed files are committed under public/assets/, so this script is only
needed to change or add assets. Requires Python 3.10+, Pillow and NumPy.

    python3 scripts/fetch_assets.py            # fetch everything missing
    python3 scripts/fetch_assets.py --force    # re-fetch and re-process

All sources are CC0 (public domain): https://polyhaven.com/license
"""
from __future__ import annotations

import io
import json
import math
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "assets")
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".asset-cache")
UA = {"User-Agent": "solenne-bay-asset-fetch/1.0"}
FORCE = "--force" in sys.argv

# ---------------------------------------------------------------- catalogue

# Surface textures: (poly haven id, output name, resolution, maps)
TEXTURES = [
    ("asphalt_02", "asphalt", 1024),
    ("concrete_pavement_02", "sidewalk", 1024),
    ("herringbone_pavement", "promenade", 1024),
    ("concrete_pavers", "plaza", 1024),
    ("grass_ground", "grass", 1024),
    ("coast_sand_01", "sand", 1024),
    ("dry_ground_rocks", "dirt", 1024),
    ("rock_face", "rock", 1024),
    ("concrete_wall_004", "facade_concrete", 1024),
    ("white_plaster_02", "facade_plaster", 1024),
    ("rough_concrete", "roof", 512),
    ("wood_planks_grey", "planks", 1024),
    ("clay_roof_tiles_02", "roof_tiles", 512),
    ("box_profile_metal_sheet", "metal_sheet", 512),
    ("painted_plaster_wall", "facade_paint", 1024),
]

# Sky keyframes: (key, hour, sky-only HDRI for the background, full HDRI for lighting)
SKIES = [
    ("night", 0.0, "kloppenheim_02_puresky", "kloppenheim_02"),
    ("dawn", 6.2, "qwantani_dawn_puresky", "qwantani_dawn"),
    ("morning", 9.0, "qwantani_mid_morning_puresky", "qwantani_mid_morning"),
    ("noon", 13.0, "kloofendal_48d_partly_cloudy_puresky", "kloofendal_48d_partly_cloudy"),
    ("afternoon", 16.3, "qwantani_late_afternoon_puresky", "qwantani_late_afternoon"),
    ("dusk", 18.8, "qwantani_dusk_2_puresky", "qwantani_dusk_2"),
    ("overcast", -1.0, "kloofendal_overcast_puresky", "kloofendal_overcast"),
]
SKY_WIDTH = 4096          # background panorama width
SKY_CROP = 0.56           # keep the top 56% (sky + a little below the horizon)
ENV_WIDTH = 512           # lighting panorama width (PMREM input)
ENV_CAP = 16.0            # clamp the sun in lighting maps: the directional light provides it (with shadows)


def get(url: str) -> bytes:
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, url.rsplit("/", 1)[-1].replace("%20", "_"))
    if os.path.exists(path):
        with open(path, "rb") as f:
            return f.read()
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA)) as r:
        data = r.read()
    with open(path, "wb") as f:
        f.write(data)
    return data


def files(asset: str) -> dict:
    return json.loads(get(f"https://api.polyhaven.com/files/{asset}"))


# ---------------------------------------------------------------- Radiance RGBE

def read_hdr(data: bytes) -> np.ndarray:
    """Decode a Radiance .hdr (RLE or flat) into float32 HxWx3."""
    f = io.BytesIO(data)
    while True:
        line = f.readline().strip()
        if line == b"":
            break
    dims = f.readline().split()
    h, w = int(dims[1]), int(dims[3])
    out = np.zeros((h, w, 4), dtype=np.uint8)
    buf = f.read()
    p = 0
    for y in range(h):
        if w >= 8 and buf[p] == 2 and buf[p + 1] == 2 and (buf[p + 2] << 8 | buf[p + 3]) == w:
            p += 4
            for c in range(4):
                x = 0
                while x < w:
                    n = buf[p]
                    p += 1
                    if n > 128:
                        n -= 128
                        out[y, x : x + n, c] = buf[p]
                        p += 1
                    else:
                        out[y, x : x + n, c] = np.frombuffer(buf, np.uint8, n, p)
                        p += n
                    x += n
        else:
            out[y] = np.frombuffer(buf, np.uint8, w * 4, p).reshape(w, 4)
            p += w * 4
    e = out[..., 3].astype(np.int32)
    scale = np.where(e > 0, np.ldexp(1.0, e - 136), 0.0).astype(np.float32)
    return out[..., :3].astype(np.float32) * scale[..., None]


def write_hdr(path: str, img: np.ndarray) -> None:
    """Write flat (uncompressed) RGBE; three.js RGBELoader reads it, and HTTP gzip shrinks it."""
    h, w, _ = img.shape
    m = img.max(axis=2)
    mant, exp = np.frexp(m)
    valid = m > 1e-32
    scale = np.where(valid, mant * 256.0 / np.where(valid, m, 1), 0)
    rgbe = np.zeros((h, w, 4), dtype=np.uint8)
    rgbe[..., :3] = np.clip(img * scale[..., None], 0, 255).astype(np.uint8)
    rgbe[..., 3] = np.where(valid, exp + 128, 0).astype(np.uint8)
    with open(path, "wb") as f:
        f.write(b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n")
        f.write(f"-Y {h} +X {w}\n".encode())
        f.write(rgbe.tobytes())


def downsample(img: np.ndarray, width: int) -> np.ndarray:
    h, w, _ = img.shape
    k = w // width
    return img[: h // k * k, : w // k * k].reshape(h // k, k, w // k, k, 3).mean(axis=(1, 3))


def sun_direction(img: np.ndarray) -> tuple[float, float, float]:
    """Azimuth (radians, equirect u*2pi), elevation (radians) and relative strength of the brightest spot."""
    lum = img @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    h, w = lum.shape
    y, x = np.unravel_index(np.argmax(lum), lum.shape)
    u = (x + 0.5) / w
    v = (y + 0.5) / h
    return u * 2 * math.pi, (0.5 - v) * math.pi, float(lum[y, x] / max(1e-6, np.median(lum)))


# ---------------------------------------------------------------- jobs

def texture_job(spec):
    asset, name, res = spec
    out_dir = os.path.join(ROOT, "tex")
    os.makedirs(out_dir, exist_ok=True)
    meta = files(asset)
    for key, suffix in (("Diffuse", "diff"), ("nor_gl", "nor"), ("arm", "arm")):
        target = os.path.join(out_dir, f"{name}_{suffix}.jpg")
        if os.path.exists(target) and not FORCE:
            continue
        url = meta[key]["1k"]["jpg"]["url"]
        im = Image.open(io.BytesIO(get(url))).convert("RGB")
        if im.width != res:
            im = im.resize((res, res), Image.LANCZOS)
        im.save(target, quality=82 if suffix == "diff" else 86, optimize=True, progressive=False)
    return name


def horizon_color(bg: Image.Image) -> list[float]:
    """Average colour of the band just above the horizon (sRGB 0-1), used for fog."""
    w, h = bg.size
    horizon = int(h / SKY_CROP * 0.5)
    band = np.asarray(bg.crop((0, max(0, horizon - h // 40), w, horizon)).resize((64, 4)), dtype=np.float32) / 255
    return [round(float(c), 4) for c in band.reshape(-1, 3).mean(axis=0)]


def sky_job(spec):
    key, hour, bg_id, env_id = spec
    out_dir = os.path.join(ROOT, "sky")
    os.makedirs(out_dir, exist_ok=True)
    bg_path = os.path.join(out_dir, f"{key}.jpg")
    if FORCE or not os.path.exists(bg_path):
        tm = files(bg_id)["tonemapped"]["url"]
        im = Image.open(io.BytesIO(get(tm)))
        im.draft("RGB", (SKY_WIDTH, SKY_WIDTH // 2))  # DCT downscale while decoding
        im = im.convert("RGB").resize((SKY_WIDTH, SKY_WIDTH // 2), Image.LANCZOS)
        im = im.crop((0, 0, SKY_WIDTH, int(SKY_WIDTH // 2 * SKY_CROP)))
        im.save(bg_path, quality=84, optimize=True)
    env = read_hdr(get(files(env_id)["hdri"]["1k"]["hdr"]["url"]))
    env_small = downsample(env, ENV_WIDTH)
    lum = env_small @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    env_small = env_small * np.minimum(1.0, ENV_CAP / np.maximum(lum, 1e-6))[..., None]
    env_path = os.path.join(out_dir, f"{key}_env.hdr")
    if FORCE or not os.path.exists(env_path):
        write_hdr(env_path, env_small)
    az, el, strength = sun_direction(downsample(env, 256))
    return {"key": key, "hour": hour, "horizon": horizon_color(Image.open(bg_path).convert("RGB")), "sunAzimuth": round(float(az), 4), "sunElevation": round(float(el), 4), "sunStrength": round(float(strength), 1), "source": [bg_id, env_id]}


def main():
    with ThreadPoolExecutor(6) as ex:
        for name in ex.map(texture_job, TEXTURES):
            print("texture", name)
        skies = list(ex.map(sky_job, SKIES))
    for s in skies:
        print("sky", s)
    with open(os.path.join(ROOT, "sky", "skies.json"), "w") as f:
        json.dump({"crop": SKY_CROP, "skies": skies}, f, indent=1)
    with open(os.path.join(ROOT, "SOURCES.json"), "w") as f:
        json.dump(
            {
                "license": "CC0 1.0 (public domain) — https://polyhaven.com/license",
                "textures": {n: f"https://polyhaven.com/a/{a}" for a, n, _ in TEXTURES},
                "skies": {s[0]: [f"https://polyhaven.com/a/{s[2]}", f"https://polyhaven.com/a/{s[3]}"] for s in SKIES},
            },
            f,
            indent=1,
        )


if __name__ == "__main__":
    main()
