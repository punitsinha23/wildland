"""
Packs each zombie's colour textures into one image (the game draws a zombie with a single texture).
The cells here must match ATLAS in build-people.mjs.

  python3 -I scripts/zombie-textures.py assets/models/characters/fuse_female_zombie_1.glb assets/models/characters/Zombie_Male_AAA
"""
import io, json, struct, sys
from PIL import Image, ImageFilter

SIZE = 2048
OUT = 'public/textures/'

def glb_images(path):
    raw = open(path, 'rb').read()
    n = struct.unpack('<I', raw[12:16])[0]
    j, blob = json.loads(raw[20:20 + n]), raw[28 + n:]
    for m in j['materials']:
        tex = j['textures'][m['pbrMetallicRoughness']['baseColorTexture']['index']]
        view = j['bufferViews'][j['images'][tex['source']]['bufferView']]
        start = view.get('byteOffset', 0)
        yield m['name'], Image.open(io.BytesIO(blob[start:start + view['byteLength']]))

def solid(im):
    """Colour under the transparent parts stays as it is, so edges don't pick up a fringe."""
    return im.convert('RGBA')

def thicker(im):
    """Strands too fine to survive being drawn small: widen them."""
    im = im.convert('RGBA')
    im.putalpha(im.getchannel('A').filter(ImageFilter.MaxFilter(9)).point(lambda a: min(255, a * 2)))
    return im

def pack(cells, out):
    """cells: (image, x, y, w, h, keep the alpha?) in pixels."""
    sheet = Image.new('RGBA', (SIZE, SIZE), (60, 45, 38, 255))
    for im, x, y, w, h, alpha in cells:
        im = solid(im).resize((w, h), Image.LANCZOS)
        if not alpha: im.putalpha(255)
        sheet.paste(im, (x, y))
    sheet.save(OUT + out, 'WEBP', quality=86, method=6)
    print(out, sheet.size)

woman = dict(glb_images(sys.argv[1]))
pack([(woman['Body'], 0, 0, 1024, 1024, False), (woman['Hair'], 1024, 0, 1024, 1024, True),
      (woman['Bottom'], 0, 1024, 1024, 1024, False), (woman['material'], 1024, 1024, 1024, 1024, False)], 'zombie-woman.webp')

D = sys.argv[2] + '/images/'
man = lambda f: Image.open(D + f)
pack([(man('ZombieMan_Body_MAT_albedo.jpg'), 0, 0, 1024, 1024, False),
      (man('ZombieMale_Head_V2_MAT_albedo.jpg'), 1024, 0, 1024, 1024, False),
      (man('ZombieMan_LowerBody_MAT_albedo.jpg_rgba.png'), 0, 1024, 1024, 1024, True),
      (man('ZombieMan_ShortClothes_MAT_albedo.jpg_rgba.png'), 1024, 1024, 512, 1024, True),
      (thicker(man('Hair_MAT_albedo.jpg_rgba.png')), 1536, 1024, 512, 768, True),
      (man('Zombie_Eyes_MAT_albedo.jpg'), 1536, 1792, 256, 256, False)], 'zombie-man.webp')
