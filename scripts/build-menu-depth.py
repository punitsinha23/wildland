"""
Builds public/images/menu-map.png for the title screen's animated backdrop (src/ui/MenuBackdrop.ts)
from the key art public/images/menu-bg.webp. One RGBA image, same size as the art:
  R  depth       0 = far (sky), 1 = nearest (foreground rocks): how far each pixel shifts with the mouse
  G  sky         1 where clouds may drift
  B  horde       1 on the zombies in the middle distance (they sway a little)
  A  water       1 on the sunset puddles (they ripple)
Regions are drawn by hand in the art's own pixels (1672 x 941). Run: python3 scripts/build-menu-depth.py
"""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ART = 'public/images/menu-bg.webp'
OUT = 'public/images/menu-map.png'
art = Image.open(ART).convert('RGB')
W, H = art.size
rgb = np.asarray(art).astype(np.float32) / 255
lum = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
sx, sy = W / 1672, H / 941  # the polygons below are in 1672 x 941

def poly(points, size=(W, H)):
    m = Image.new('L', size, 0)
    ImageDraw.Draw(m).polygon([(x * sx, y * sy) for x, y in points], fill=255)
    return np.asarray(m).astype(np.float32) / 255

def soft(a, r):
    return np.asarray(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255

HORIZON = 560 * sy

# --- sky: bright-ish pixels above the horizon, minus the things standing in front of it ---
tree = poly([(0, 0), (590, 0), (595, 150), (470, 265), (330, 300), (255, 335), (250, 700), (195, 700), (60, 540), (0, 540)])
tower = poly([(1135, 300), (1205, 285), (1270, 310), (1265, 600), (1140, 600)])
right_bldg = poly([(1290, 420), (1330, 380), (1672, 360), (1672, 680), (1290, 680)])
survivor = poly([(628, 285), (660, 263), (692, 283), (697, 320), (712, 335), (738, 360), (746, 440), (752, 520), (760, 575), (775, 640), (800, 700),
                 (828, 800), (800, 808), (760, 705), (742, 700), (737, 780), (742, 862), (698, 866), (688, 762), (642, 702), (600, 702), (563, 792),
                 (518, 792), (530, 700), (545, 642), (523, 612), (518, 522), (506, 502), (511, 440), (540, 368), (575, 338), (610, 328), (624, 308)])
# Above the horizon the outline follows the real silhouette: dark pixels inside a slightly grown outline.
def grow(mask, r):
    return np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(r))).astype(np.float32) / 255
def clean(mask):
    return np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5))).astype(np.float32) / 255
def shrink(mask, r):
    return np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(r))).astype(np.float32) / 255
outline = survivor
survivor = np.where(ys < HORIZON + 40 * sy, clean(grow(outline, 25) * (lum < 0.3)), outline)
survivor = np.maximum(survivor, shrink(outline, 21))  # no holes where the backpack catches the light
# Same for the watchtower and the building on the right where they stand against the sky.
def silhouette(mask, grow_r=9, solid_r=15):
    return np.where(ys < HORIZON, np.maximum(clean(grow(mask, grow_r) * (lum < 0.3)), shrink(mask, solid_r) * (lum < 0.45)), mask)
tower = silhouette(tower)
right_bldg = silhouette(right_bldg)
above = (ys < HORIZON).astype(np.float32)
# Sky: bright pixels, and the dark storm clouds high up (well above the tree line), outside the tree.
high_cloud = soft((ys < 330 * sy) * (1 - tree), 40)  # feathered both ways: no straight edge along the outline
sky = above * np.maximum((lum > 0.22).astype(np.float32), high_cloud) * (1 - survivor) * (1 - tower) * (1 - right_bldg)
# Inside the tree's outline only clearly bright gaps are sky.
sky = np.where(tree > 0, np.maximum(sky * (lum > 0.32), high_cloud * (lum < 0.32) * (lum > 0.12)), sky)
sky = np.asarray(Image.fromarray((sky * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5))).astype(np.float32) / 255
sky = soft(sky, 2)

# --- depth ---
ground = np.clip((ys - HORIZON) / (H - HORIZON), 0, 1)
depth = np.where(ys < HORIZON, 0.12, 0.25 + 0.6 * ground ** 1.2)  # distant silhouettes 0.12, the ground nearer as it comes down
def put(mask, d, blur=3):
    global depth
    m = soft(mask, blur)
    depth = depth * (1 - m) + d * m
put(tower, 0.22)
put(right_bldg, 0.38)
put(poly([(230, 455), (500, 470), (505, 700), (230, 700)]), 0.4)            # left buildings and their cars
put(poly([(1100, 700), (1200, 660), (1260, 633), (1420, 633), (1530, 680), (1648, 710), (1658, 795), (1350, 805), (1108, 785)]), 0.72)  # wrecked car
put(tree * (1 - sky), 0.66, 2)                                              # the tree and the sign on the left
put(survivor, 0.8, 2)
put(poly([(0, 735), (130, 728), (250, 785), (640, 778), (705, 820), (725, 941), (0, 941)]), 1.0)  # rocks and logs
put(poly([(1425, 830), (1530, 822), (1672, 840), (1672, 941), (1420, 941)]), 1.0)               # barrel
depth = depth * (1 - sky) + 0.0 * sky
# Ramps rather than cliffs: at a soft edge the picture stretches instead of showing a doubled strip.
depth = soft(depth, 4)

# --- the horde: dark figures against the bright haze ---
band = poly([(770, 598), (1175, 598), (1175, 700), (770, 700)])
horde = soft(band * (lum < 0.3), 1.5)

# --- the puddles: bright orange reflections on the ground ---
r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
orange = (r > 0.55) & (r > g * 1.25) & (g > b)
water = soft(poly([(820, 690), (1180, 690), (1300, 900), (780, 900)]) * orange * (ys > 680 * sy), 3)

out = np.stack([depth, sky, horde, water], axis=-1)
Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8), 'RGBA').save(OUT, optimize=True)
# Previews to check by eye.
for i, name in enumerate(['depth', 'sky', 'horde', 'water']):
    Image.fromarray((np.clip(out[..., i], 0, 1) * 255).astype(np.uint8)).save(f'/tmp/claude-1000/s/402802015217/scratchpad/map-{name}.png')
print(OUT, W, H)
