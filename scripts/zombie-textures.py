"""
Packs each zombie's colour textures into one image (the game draws a zombie with a single texture).
The cells here must match ATLAS in build-people.mjs.

  python3 -I scripts/zombie-textures.py assets/models/characters/fuse_female_zombie_1.glb assets/models/characters/Zombie_Male_AAA assets/models/characters/zombie_dog_animation.glb
"""
import io, json, struct, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SIZE = 2048
OUT = 'public/textures/'

def glb_images(path, get=lambda m: m['pbrMetallicRoughness']['baseColorTexture']):
    raw = open(path, 'rb').read()
    n = struct.unpack('<I', raw[12:16])[0]
    j, blob = json.loads(raw[20:20 + n]), raw[28 + n:]
    for m in j['materials']:
        tex = j['textures'][get(m)['index']]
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

def drained(im, k, tone=(1.06, 1.04, 0.94)):
    """Dead: `k` of its colour gone, towards a sallow grey."""
    im = im.convert('RGBA'); a = np.asarray(im).astype(float)
    grey = a[..., :3] @ [0.3, 0.59, 0.11]
    a[..., :3] = a[..., :3] * (1 - k) + grey[..., None] * np.array(tone) * k
    return Image.fromarray(a.clip(0, 255).astype('uint8'), 'RGBA')

def clouded(im, eyes, iris):
    """Blind white eyes over the ones painted at `eyes` (centres in pixels), `iris` pixels across the coloured part."""
    im = im.convert('RGBA'); film = Image.new('L', im.size, 0); d = ImageDraw.Draw(film)
    for x, y in eyes: d.ellipse((x - iris, y - iris, x + iris, y + iris), fill=225)
    im.paste(Image.new('RGBA', im.size, (168, 170, 158, 255)), (0, 0), film.filter(ImageFilter.GaussianBlur(iris / 6)))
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
EYES = [(563, 870), (563, 973)] # on her 1024 px skin
# Her skin is painted dark: lifted, so there's a face to see under the hair.
skin = drained(woman['Body'], 0.35); alpha = skin.getchannel('A')
skin = skin.convert('RGB').point(lambda v: int(255 * (v / 255) ** 0.8)); skin.putalpha(alpha)
pack([(clouded(skin, EYES, 30), 0, 0, 1024, 1024, False), (drained(woman['Hair'], 0.55, (0.8, 0.72, 0.66)), 1024, 0, 1024, 1024, True),
      (woman['Bottom'], 0, 1024, 1024, 1024, False), (woman['material'], 1024, 1024, 1024, 1024, False)], 'zombie-woman.webp')

D = sys.argv[2] + '/images/'
man = lambda f: Image.open(D + f)
pack([(drained(man('ZombieMan_Body_MAT_albedo.jpg'), 0.4), 0, 0, 1024, 1024, False),
      (drained(man('ZombieMale_Head_V2_MAT_albedo.jpg'), 0.4), 1024, 0, 1024, 1024, False),
      (man('ZombieMan_LowerBody_MAT_albedo.jpg_rgba.png'), 0, 1024, 1024, 1024, True),
      (man('ZombieMan_ShortClothes_MAT_albedo.jpg_rgba.png'), 1024, 1024, 512, 1024, True),
      (thicker(man('Hair_MAT_albedo.jpg_rgba.png')), 1536, 1024, 512, 768, True),
      (Image.blend(man('Zombie_Eyes_MAT_albedo.jpg').convert('RGB'), Image.new('RGB', man('Zombie_Eyes_MAT_albedo.jpg').size, (162, 164, 156)), 0.75), 1536, 1792, 256, 256, False)], 'zombie-man.webp')

def pack_detail(cells, out):
    """Same cells as the colours. Red, green: the normal map's x and y (OpenGL); blue: roughness. The shader works out z."""
    sheet = Image.new('RGB', (SIZE, SIZE), (128, 128, 217))
    for normal, rough, x, y, w, h in cells:
        r, g, _ = normal.convert('RGB').resize((w, h), Image.LANCZOS).split()
        b = rough.convert('RGB').getchannel('G').resize((w, h), Image.LANCZOS) if rough else Image.new('L', (w, h), 36)
        sheet.paste(Image.merge('RGB', (r, g, b)), (x, y))
    sheet.save(OUT + out, 'WEBP', quality=88, method=6)
    print(out, sheet.size)

def bumps(name, x, y, w, h, rough=True):
    return (man(name + '_normal.png_normal_gl.png'), man(name + '_metallic.jpg_metalrough.png') if rough else None, x, y, w, h)
pack_detail([bumps('ZombieMan_Body_MAT', 0, 0, 1024, 1024), bumps('ZombieMale_Head_V2_MAT', 1024, 0, 1024, 1024),
             bumps('ZombieMan_LowerBody_MAT', 0, 1024, 1024, 1024), bumps('ZombieMan_ShortClothes_MAT', 1024, 1024, 512, 1024),
             bumps('Hair_MAT', 1536, 1024, 512, 768), bumps('Zombie_Eyes_MAT', 1536, 1792, 256, 256, False)], 'zombie-man-detail.webp')

bump = dict(glb_images(sys.argv[1], lambda m: m['normalTexture']))
rough = dict(glb_images(sys.argv[1], lambda m: m['pbrMetallicRoughness']['metallicRoughnessTexture']))
her = rough['Body'].convert('RGB'); d = ImageDraw.Draw(her)
for x, y in EYES: d.rectangle((x - 50, y - 50, x + 50, y + 50), fill=(0, 36, 0)) # wet
rough['Body'] = her
pack_detail([(bump[n], rough[n], x, y, 1024, 1024) for n, x, y in [('Body', 0, 0), ('Hair', 1024, 0), ('Bottom', 0, 1024), ('material', 1024, 1024)]], 'zombie-woman-detail.webp')

# The dog comes with one picture, as red as sweets: raw, dirty flesh and mangy fur instead, and bumps made from its shading.
a = np.asarray(next(glb_images(sys.argv[3]))[1].convert('RGB')).astype(float) / 255
rng = np.random.default_rng(7)
def cloud(cells):
    return np.asarray(Image.fromarray((rng.random((cells, cells)) * 255).astype('uint8')).resize((1024, 1024), Image.BICUBIC)).astype(float) / 255
light = a @ [0.3, 0.59, 0.11]
soft = np.asarray(Image.fromarray((a * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(3))).astype(float) / 255
red = np.clip((soft[..., 0] - soft[..., 1:].max(-1)) / 0.2, 0, 1) # how much of this is flesh
flesh = light[..., None] * np.array([1.02, 0.6, 0.5]) + np.array([0.03, 0.014, 0.012])
fine = np.asarray(Image.fromarray((rng.random((1024, 1024)) * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(2))).astype(float) / 255
fine = np.clip((fine - 0.5) * 5 + 0.5, 0, 1)
strands = np.asarray(Image.fromarray((rng.random((1024, 1024)) * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(1.2)).resize((4096, 1024)).crop((0, 0, 1024, 1024))).astype(float) / 255
strands = np.clip((strands - 0.5) * 3 + 0.5, 0, 1)
fur = np.array([0.135, 0.112, 0.09]) * (0.45 + 1.1 * strands)[..., None]
mange = np.clip((cloud(9) * 0.6 + cloud(40) * 0.4 - 0.47) * 7, 0, 1) * 0.8 # fur left on the flesh in patches
furry = np.where(red > 0.25, mange, np.where(light < 0.16, 0.85, 0))[..., None]
furry = np.asarray(Image.fromarray((furry[..., 0] * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(2))).astype(float)[..., None] / 255
base = a * (1 - red[..., None]) + flesh * red[..., None]
pale = np.asarray(Image.fromarray((light * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(3))).astype(float) / 255
furry = furry * (1 - np.clip((pale - 0.42) * 6, 0, 1) * (red < 0.4))[..., None] # not on teeth, claws or bone
grime = 0.62 + 0.55 * (cloud(14) * 0.6 + cloud(70) * 0.4)
c = (base * (1 - furry) + (fur + base * 0.18) * furry) * grime[..., None]
Image.fromarray((c.clip(0, 1) * 255).astype('uint8')).save(OUT + 'zombie-dog.webp', 'WEBP', quality=88, method=6)
h = np.asarray(Image.fromarray((light * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(1.5))).astype(float) / 255 * 9 + furry[..., 0] * strands * 1.1 + fine * 0.25
gy, gx = np.gradient(h)
nx, ny, nz = -gx, gy, np.ones_like(h)
l = np.sqrt(nx * nx + ny * ny + nz * nz)
r = np.clip(0.68 + 0.3 * furry[..., 0] + 0.1 * (fine - 0.5), 0.2, 1)
Image.fromarray((np.stack([nx / l * 0.5 + 0.5, ny / l * 0.5 + 0.5, r], -1) * 255).astype('uint8')).save(OUT + 'zombie-dog-detail.webp', 'WEBP', quality=86, method=6)
print('zombie-dog.webp, zombie-dog-detail.webp')
