#!/usr/bin/env python3
"""
Build the ground's PBR textures (see src/world/GroundTextures.ts) from Poly Haven scans (CC0).

    python3 -I scripts/build-ground.py [--size 1024]

Downloads the 1K maps and writes two WebP strips to public/textures/, one square per layer from top
to bottom, in LAYERS' order:
  ground-color.webp    colour (sRGB) with the ambient occlusion multiplied in
  ground-normal.webp   R, G = normal x, y (OpenGL: green points to the top of the image), B = roughness
and the town's pavement (src/world/StreetDetails.ts): sidewalk-color.webp, sidewalk-normal.webp.
"""
import argparse, io, json, pathlib, urllib.request
from PIL import Image, ImageChops, ImageEnhance

# Order matters: the first four match the terrain's surface weights (grass, dirt, rock, mud).
LAYERS = ['forrest_ground_01', 'brown_mud_dry', 'rock_face_03', 'brown_mud_02', 'asphalt_01']
OUT = pathlib.Path(__file__).resolve().parent.parent / 'public' / 'textures'


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={'User-Agent': 'texture-build-script'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--size', type=int, default=1024)
    size = ap.parse_args().size
    colour = Image.new('RGB', (size, size * len(LAYERS)))
    normal = Image.new('RGB', (size, size * len(LAYERS)))
    for i, name in enumerate(LAYERS):
        files = json.loads(fetch(f'https://api.polyhaven.com/files/{name}'))

        def load(kind: str, mode: str) -> Image.Image:
            img = Image.open(io.BytesIO(fetch(files[kind]['1k']['jpg']['url'])))
            return img.convert(mode).resize((size, size), Image.LANCZOS)

        colour.paste(ImageChops.multiply(load('Diffuse', 'RGB'), load('AO', 'L').convert('RGB')), (0, i * size))
        nx, ny, _ = load('nor_gl', 'RGB').split()
        normal.paste(Image.merge('RGB', (nx, ny, load('Rough', 'L'))), (0, i * size))
        print(name)
    files = json.loads(fetch('https://api.polyhaven.com/files/concrete_pavement'))
    for kind, out in (('Diffuse', 'color'), ('nor_gl', 'normal')):
        img = Image.open(io.BytesIO(fetch(files[kind]['1k']['jpg']['url']))).convert('RGB').resize((512, 512), Image.LANCZOS)
        if kind == 'Diffuse':
            img = ImageEnhance.Color(img).enhance(0.45)  # greyer: old concrete, not sandstone
        img.save(OUT / f'sidewalk-{out}.webp', quality=84, method=6)
    colour.save(OUT / 'ground-color.webp', quality=82, method=6)
    normal.save(OUT / 'ground-normal.webp', quality=88, method=6)


if __name__ == '__main__':
    main()
