"""Tamirhane panoramalarını uygulamanın kullandığı dosyalara çevirir.

Kaynak: Poly Haven (CC0), https://polyhaven.com/a/autoshop_01 ve https://polyhaven.com/a/auto_service
Her biri için iki dosya gerekir: "Tonemapped JPG" (8192x4096) ve 1K HDR.

    py prepare.py <kaynak-klasör> <hedef-klasör>        # Pillow + numpy ister

Çıktı (her ortam için):
    <ad>-8k.webp / <ad>-4k.webp   görünen arka plan (büyük / küçük ekran)
    <ad>-light.hdr                araca düşen ışık ve yansıma (512x256)
    <ad>-thumb.webp               menü küçük resmi
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

# kaynak ad, hedef ad, küçük resim için kırpma merkezi (0..1 yatay)
SOURCES = [("autoshop_01", "servis", 0.12), ("auto_service", "tamirhane", 0.42)]


def read_hdr(path):
    data = path.read_bytes()
    head = data.index(b"\n\n") + 2
    end = data.index(b"\n", head)
    _, h, _, w = data[head:end].split()
    h, w = int(h), int(w)
    out = np.zeros((h, 4, w), np.uint8)
    p = end + 1
    for y in range(h):
        if data[p] != 2 or data[p + 1] != 2:
            raise ValueError("beklenen RLE satırı yok")
        p += 4
        for c in range(4):
            x = 0
            while x < w:
                n = data[p]
                if n > 128:
                    out[y, c, x:x + n - 128] = data[p + 1]
                    x += n - 128
                    p += 2
                else:
                    out[y, c, x:x + n] = np.frombuffer(data, np.uint8, n, p + 1)
                    x += n
                    p += n + 1
    rgbe = out.transpose(0, 2, 1).astype(np.float64)
    return rgbe[..., :3] * np.exp2(rgbe[..., 3:] - 136)


def write_hdr(path, rgb):
    h, w, _ = rgb.shape
    peak = np.maximum(rgb.max(axis=2), 1e-32)
    exp = np.ceil(np.log2(peak))
    mant = np.clip(rgb * np.exp2(8 - exp)[..., None], 0, 255)
    rgbe = np.dstack([mant, exp + 128]).astype(np.uint8)
    path.write_bytes(b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y %d +X %d\n" % (h, w) + rgbe.tobytes())


def main():
    src, dst = Path(sys.argv[1]), Path(sys.argv[2])
    dst.mkdir(parents=True, exist_ok=True)
    for source, name, focus in SOURCES:
        pano = Image.open(src / f"{source}.jpg").convert("RGB")
        w, h = pano.size
        pano.save(dst / f"{name}-8k.webp", quality=78, method=5)
        pano.resize((4096, 2048), Image.LANCZOS).save(dst / f"{name}-4k.webp", quality=78, method=5)
        cw, ch = int(w * 0.256), int(w * 0.144)
        x, y = max(0, int(w * focus - cw / 2)), int(h * 0.5 - ch * 0.62)
        pano.crop((x, y, x + cw, y + ch)).resize((224, 126), Image.LANCZOS).save(dst / f"{name}-thumb.webp", quality=76)
        hdr = read_hdr(src / f"{source}_1k.hdr")
        write_hdr(dst / f"{name}-light.hdr", hdr.reshape(256, 2, 512, 2, 3).mean(axis=(1, 3)))


main()
