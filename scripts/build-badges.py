"""
Draws the badges that have no painted picture yet (BadgePlan.md §5) from the four painted kill
badges: their frames get new lettering and, in place of the skull, an emblem. The frame follows the
badge's XP: 200 olive, 500 steel, 1,000 red, 2,000 gold.

  CHROME=<chrome or chromium> python3 scripts/build-badges.py [badge id ...]

Writes public/images/badges/<id>.webp and prints each one's `shape` for config/Badges.ts.
Painted a better one? Put it there instead and take its line out of BADGES.
"""
import base64, io, os, random, re, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ART, OUT = ROOT / 'public/images', ROOT / 'public/images/badges'
CHROME = os.environ.get('CHROME', 'google-chrome')
W, PAD, WIDTH = 1100, 24, 560  # drawn this wide (plus a margin), saved WIDTH wide

# --- lettering: strokes 20 wide in a box 100 high; (advance, path) -----------------------------
GLYPHS = {
    '0': (60, 'M22 10H38L50 22V78L38 90H22L10 78V22Z'), '1': (40, 'M28 100V10H20L4 26'),
    '2': (60, 'M10 34V22L22 10H38L50 22V38L11 76V90H60'), '3': (60, 'M10 32V22L22 10H38L50 22V40L41 50L50 60V78L38 90H22L10 78V68M43 50H24'),
    '5': (60, 'M57 10H10V45H38L50 57V78L38 90H22L10 78V68'), '7': (60, 'M0 10H50V24L24 66V100'),
    'A': (60, 'M10 100V22L22 10H38L50 22V100M10 64H50'), 'B': (60, 'M10 50H42L50 40V22L38 10H10V90H38L50 78V60L42 50'),
    'C': (60, 'M50 36V22L38 10H22L10 22V78L22 90H38L50 78V64'), 'D': (60, 'M10 10H36L50 24V76L36 90H10Z'),
    'E': (54, 'M54 10H10V90H54M10 50H48'), 'F': (54, 'M54 10H10V100M10 53H48'),
    'G': (60, 'M50 34V22L38 10H22L10 22V78L22 90H50V54H31'), 'H': (60, 'M10 0V100M50 0V100M10 50H50'),
    'I': (20, 'M10 0V100'), 'K': (60, 'M10 0V100M50 0V20L20 50L50 80V100'), 'L': (52, 'M10 0V90H52'),
    'M': (76, 'M10 100V0M66 100V0M11 6L38 58L65 6'), 'N': (62, 'M10 100V0M52 0V100M12 8L50 92'),
    'O': (60, 'M22 10H38L50 22V78L38 90H22L10 78V22Z'), 'P': (60, 'M10 100V10H38L50 22V46L38 58H10'),
    'R': (60, 'M10 100V10H38L50 22V42L38 54H10M28 54L50 82V100'), 'S': (60, 'M50 34V22L38 10H22L10 22V40L22 50H38L50 60V78L38 90H22L10 78V66'),
    'T': (56, 'M0 10H56M28 10V100'), 'U': (60, 'M10 0V78L22 90H38L50 78V0'), 'V': (60, 'M10 0V46L25 90H35L50 46V0'),
    'W': (80, 'M10 0V78L22 88L40 62L58 88L70 78V0'), 'Y': (60, 'M10 0V34L30 56L50 34V0M30 50V100'), ' ': (26, ''),
}

def text_width(s, height, width, stretch):
    return min(height / 100 * stretch * (sum(GLYPHS[c][0] + 9 for c in s) - 9), width)

def text(s, cx, top, height, width, stretch=1.2):
    """Letters centred on cx, as wide as fits."""
    x, out = 0, []
    for ch in s:
        w, d = GLYPHS[ch]
        out.append(f'<path transform="translate({x})" d="{d}"/>')
        x += w + 9
    x -= 9
    sy = height / 100
    sx = text_width(s, height, width, stretch) / x
    return f'<g transform="translate({cx - x * sx / 2:.1f} {top}) scale({sx:.4f} {sy:.4f})" fill="none" stroke="#fff" stroke-width="20" stroke-miterlimit="8">{"".join(out)}</g>'

# --- frames ------------------------------------------------------------------------------------
FRAMES = {
    200: dict(src='100 Zombies Killed Badge.png', trim='#0b0c0c', ring='#858353', number=(549, 442, 276, 600), plate=(549, 806, 98, 880), skull=(549, 198, 196),
              covers=['M245 428H860L872 745H232Z'], bar=(85, 786, 930, 136)),
    500: dict(src='200 Zombies Killed Achievement Badge.png', trim='#0b0c0c', ring='#9a9080', number=(549, 234, 208, 520), plate=(549, 486, 80, 750), skull=(549, 121, 123),
              covers=['M279 226H820V453H279Z'], bar=(166, 474, 768, 100)),
    1000: dict(src='Grim Zombies Killed 500 Badge.png', trim='#a01713', ring='#a01713', number=(558, 236, 228, 650), plate=(555, 506, 80, 810), skull=(552, 119, 124),
               covers=['M222 226H897V474H222Z'], bar=(128, 494, 852, 100)),
    2000: dict(src='Zombie King_ 1000 Kills.png', trim='#b9862b', ring='#b9862b', number=(560, 264, 234, 690), plate=(552, 548, 76, 760), skull=(552, 186, 103),
               covers=['M192 238H934V517H200L186 380Z'], bar=(140, 534, 826, 100)),
}
# Kept from the painting, over the new parts: the king's crown and fingertips.
CROWN = 'M405 0H700V120L657 150Q628 106 552 104Q478 106 450 150L405 120Z'
FINGERS = ('M338 225L354 225L363 258L361 278L351 268Z M380 222L396 218L401 252L398 270L386 250Z M412 214L427 212L429 240L424 252L415 238Z '
           'M673 214L690 218L687 238L678 253L671 248Z M703 218L720 224L713 252L702 271L698 255Z M745 226L762 232L751 268L740 279L737 262Z')

# --- emblems, in a circle of radius 100 ----------------------------------------------------------
BONE, SHADE, DARK, RED, GOLD, STEEL = '#d8ccb2', '#8b826e', '#141516', '#9c1813', '#c8952f', '#6f7072'
guns = dict(re.findall(r"(\w+): `(<path.*?)`", (ROOT / 'src/ui/GunArt.ts').read_text()))
# No longer drawn in the HUD, still on the armory badge.
guns.setdefault('sniper', '<path d="M2 18h58v2.600H2zM2 16h9v6.500H2zM50 16h24v8H50zM74 14.500h24V25H74zM66 5.500h34v6H66zM62 4.500h6v8h-6zM98 4.500h6v8h-6zM74 11h3v4h-3zM90 11h3v4h-3zM78 25h9v7h-9zM96 15.500h12l28-1.500v18l-10 1-16-8h-5l2 9h-7z"/>')
guns.setdefault('rpg', '<path d="M2 18l12-6 12 2v10l-12 2zM26 16h84v7H26zM110 16l14-5v17l-14-5zM60 23h7l3 13h-7zM80 23h7l3 13h-7zM66 8h3v8h-3zM64 7h12v3H64z"/>')

def gun(name, angle, size=1.3, y=0, flip=1, color=BONE):
    return f'<g transform="translate(0 {y}) rotate({angle}) scale({size * flip} {size}) translate(-69 -20)" fill="{color}">{guns[name]}</g>'

def zombie(x, y, s, flip=1):
    return (f'<g transform="translate({x} {y}) scale({s * flip} {s})" fill="none" stroke="#0c0d0d" stroke-width="13" stroke-linecap="round"><circle cx="3" cy="-74" r="6"/>'
            '<path d="M0 -56L-3 -28" stroke-width="22"/><path d="M4 -56L30 -52L40 -38M-5 -54L-18 -36L-10 -20M0 -26L10 0M-6 -26L-14 0"/></g>')

def hand(x, y, s, rot=0):
    return (f'<g transform="translate({x} {y}) rotate({rot}) scale({s})" fill="none" stroke="{BONE}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round">'
            '<path d="M4 90L2 22" stroke-width="27" stroke-linecap="butt"/><path d="M0 22L4 8" stroke-width="32"/><path d="M-12 6L-20 -24L-12 -44M0 0L-2 -34L8 -56M11 2L17 -30L28 -44M18 14L36 -10L46 -14M-12 22L-34 8L-38 -10"/></g>')

def moon(color, dark, r=84, y=-2):
    craters = ''.join(f'<circle cx="{cx}" cy="{cy}" r="{cr}" fill="{dark}" opacity=".45"/>' for cx, cy, cr in [(-30, -34, 15), (18, -48, 9), (36, -12, 17), (-46, 8, 9), (-6, 4, 11), (4, -70, 6), (54, 22, 8)])
    return f'<circle cy="{y}" r="{r}" fill="{color}"/>{craters}'

TOWN = '<path fill="#0c0d0d" d="M-100 100V30L-82 26V10L-70 18L-60 6V34H-46V-14L-38 -20L-30 -8L-22 -16V40H-8V20L4 8L16 20V44H26V-30H30V-46H34V-30L44 -24V36H58V12L70 20L80 10V34L100 40V100Z"/>'

def rose(points, r, inner, a, b):
    import math
    out = ''
    for i in range(points):
        t = math.tau * i / points - math.pi / 2
        x, y = math.cos(t) * r, math.sin(t) * r
        for side, col in ((-1, a), (1, b)):
            u = t + side * math.pi / points
            out += f'<path fill="{col}" d="M0 0L{x:.1f} {y:.1f}L{math.cos(u) * inner:.1f} {math.sin(u) * inner:.1f}Z"/>'
    return out

def ticks(n, r1, r2, color, w):
    return f'<g stroke="{color}" stroke-width="{w}">' + ''.join(f'<path transform="rotate({360 * i / n:.1f})" d="M0 {-r1}V{-r2}"/>' for i in range(n)) + '</g>'

def wheel(r, spokes=5):
    return (ticks(28, r, r + 9, '#3a3a39', 8) + f'<circle r="{r - 9}" fill="none" stroke="#3a3a39" stroke-width="22"/><circle r="{r - 24}" fill="{SHADE}"/><circle r="{r - 30}" fill="{DARK}"/>'
            + ticks(spokes, 0, r - 26, BONE, 13) + f'<circle r="13" fill="{BONE}"/><circle r="5" fill="{DARK}"/>')

FLAME = '<path fill="#b3261a" d="M0 -98C14 -78 8 -70 24 -62C26 -76 40 -84 38 -96C58 -76 52 -58 66 -44C74 -52 78 -62 76 -74C100 -40 98 10 78 44C56 82 -56 82 -78 44C-98 8 -96 -34 -72 -66C-72 -54 -68 -48 -60 -42C-52 -60 -56 -74 -40 -94C-40 -80 -30 -72 -22 -64C-12 -74 -10 -86 0 -98Z"/><path fill="#dd8a25" d="M0 -70C10 -56 10 -48 24 -44C32 -50 36 -56 38 -64C54 -44 58 -20 70 -12C76 20 50 60 0 62C-50 60 -76 20 -68 -14C-56 -22 -52 -40 -40 -60C-36 -50 -30 -46 -22 -42C-10 -48 -6 -58 0 -70Z"/>'

CAR = (f'<path fill="{STEEL}" d="M-44 -50H44L60 -10L76 0V48H-76V0L-60 -10Z"/><path fill="{DARK}" d="M-37 -41H37L48 -12H-48Z"/><path fill="#50667a" opacity=".5" d="M-37 -41H-5L-22 -12H-48Z"/>'
       f'<path fill="{SHADE}" d="M-76 -2H76V8H-76Z"/><path fill="{DARK}" d="M-36 13H36V35H-36Z"/><g stroke="{BONE}" stroke-width="4"><path d="M-26 13V35M-13 13V35M0 13V35M13 13V35M26 13V35"/></g>'
       f'<circle cx="-56" cy="23" r="13" fill="{BONE}"/><circle cx="56" cy="23" r="13" fill="{BONE}"/><path fill="{BONE}" d="M-84 40H84V54H-84Z"/><path fill="#262626" d="M-72 54H-46V74H-72ZM46 54H72V74H46Z"/>')

BLOOD = f'<path fill="{RED}" d="M-40 -54L-22 -34L-30 -8L-8 6L-14 30L-2 52L8 28L22 34L18 10L44 16L26 -8L34 -30L12 -22L4 -50L-8 -28Z"/><g fill="{RED}"><circle cx="50" cy="-34" r="6"/><circle cx="-52" cy="8" r="7"/><circle cx="60" cy="40" r="5"/><circle cx="-20" cy="60" r="5"/></g>'
WRENCH = '<path d="M-9 70V-40L-26 -52V-82L-10 -66H10L26 -82V-52L9 -40V70Q0 80 -9 70Z"/>'

EMBLEMS = {
    'moon-hand': f'<path fill="{BONE}" d="M-14 -80A82 82 0 1 0 78 24A66 66 0 1 1 -14 -80Z"/>' + hand(22, 34, .78),
    'full-moon': moon('#cfc7ae', SHADE) + zombie(-38, 66, .72) + zombie(18, 80, 1.1) + '<path fill="#0c0d0d" d="M-100 66Q0 52 100 68V100H-100Z"/>',
    'blood-moon': moon('#a3211a', '#560a08') + TOWN,
    'moon-hands': moon('#b3271c', '#5c0b08') + hand(-40, 50, .62, -10) + hand(42, 52, .6, 12) + hand(2, 34, .8),
    'compass': f'<circle r="82" fill="{SHADE}"/><circle r="70" fill="#25272a"/>' + ticks(12, 66, 56, BONE, 5) + f'<g transform="rotate(28)"><path fill="{RED}" d="M0 -60L15 0H-15Z"/><path fill="{BONE}" d="M0 60L15 0H-15Z"/></g><circle r="8" fill="{DARK}"/>',
    'mountains': f'<path fill="{SHADE}" d="M-96 56L-46 -22L-10 30L26 -60L96 56Z"/><path fill="{BONE}" d="M26 -60L0 4L16 -6L28 8L40 -8L56 -10ZM-46 -22L-66 8L-50 2L-40 10L-26 6Z"/><path fill="{RED}" d="M-100 56H100V70H-100Z"/><g transform="translate(-44 -58) scale(.36)">{rose(4, 90, 34, BONE, SHADE)}</g>',
    'road': f'<path fill="#3c4246" d="M-84 -20C-100 -54 -62 -74 -42 -58C-34 -90 18 -92 26 -62C50 -82 94 -56 80 -20Z"/><path fill="#e2b23c" d="M14 -32L-16 -2H2L-10 24L26 -12H8L22 -32Z"/><path fill="{SHADE}" d="M-14 14H14L78 92H-78Z"/><path fill="{BONE}" d="M-3 24H3L5 38H-5ZM-6 48H6L9 68H-9ZM-11 78H11L13 92H-13Z"/>',
    'rose': f'<circle r="80" fill="none" stroke="{GOLD}" stroke-width="10"/><g transform="rotate(45)">{rose(4, 66, 26, SHADE, "#4b4639")}</g>{rose(4, 92, 26, "#e7c266", "#8e6118")}<circle r="10" fill="{RED}"/>',
    'tyre': wheel(76),
    'steering': f'<circle r="74" fill="none" stroke="{SHADE}" stroke-width="20"/><circle r="74" fill="none" stroke="{BONE}" stroke-width="5" stroke-dasharray="34 24"/><path fill="none" stroke="{STEEL}" stroke-width="20" d="M-66 -4H66M0 0V66"/><circle r="27" fill="{BONE}"/><path fill="{RED}" d="M0 -16L5 -5H16L7 3L10 15L0 8L-10 15L-7 3L-16 -5H-5Z"/>',
    'fire-wheel': FLAME + f'<g transform="translate(0 16) scale(.74)">{wheel(76, 6)}</g>',
    'bumper': CAR + BLOOD,
    'grenade': rose(10, 98, 56, '#c0331f', '#dd8a25') + f'<path fill="#59613a" d="M-34 -16Q-34 -30 -18 -30H18Q34 -30 34 -16V36Q34 64 0 68Q-34 64 -34 36Z"/><path stroke="#2c311b" stroke-width="6" fill="none" d="M-34 -4H34M-34 18H34M-32 42H32M-12 -30V64M12 -30V64"/><path fill="{STEEL}" d="M-14 -50H14V-30H-14Z"/><path fill="none" stroke="{BONE}" stroke-width="9" d="M10 -54H-10L-36 -46L-46 -10"/><circle cx="30" cy="-52" r="13" fill="none" stroke="{BONE}" stroke-width="6"/>',
    'burning-car': f'<g transform="translate(0 -14)">{FLAME}</g><path fill="#2b2b2b" d="M-92 52V28L-76 14L-48 8L-26 -16H26L50 8L84 16L92 34V52Z"/><path fill="#dd8a25" d="M-34 8L-20 -8H-4V8ZM4 8V-8H22L36 8Z"/><circle cx="-52" cy="54" r="19" fill="{DARK}"/><circle cx="52" cy="54" r="19" fill="{DARK}"/><circle cx="-52" cy="54" r="9" fill="{SHADE}"/><circle cx="52" cy="54" r="9" fill="{SHADE}"/>',
    'keys': f'<circle cy="-46" r="30" fill="none" stroke="{SHADE}" stroke-width="10"/><g transform="rotate(24 0 -20)"><path fill="#2a2b2c" d="M-20 -24H20V18L12 26H-12L-20 18Z"/><path fill="{RED}" d="M-10 -12H10V4H-10Z"/><path fill="{BONE}" d="M-8 26H8V84L0 92L-8 84Z"/><path fill="{BONE}" d="M8 40H15V50H8ZM8 58H18V70H8Z"/></g><g transform="rotate(-34 0 -20)"><circle cy="2" r="24" fill="{GOLD}"/><circle cy="-6" r="8" fill="{DARK}"/><path fill="{GOLD}" d="M-7 22H7V78L0 86L-7 78Z"/><path fill="{GOLD}" d="M-17 44H-7V54H-17ZM-15 62H-7V72H-15Z"/></g>',
    'garage': f'<g fill="{BONE}"><g transform="rotate(45) scale(1.15)">{WRENCH}</g><g transform="rotate(-45) scale(1.15)">{WRENCH}</g></g><g transform="translate(0 12) scale(.8)">{CAR}</g>',
    'armory': gun('rpg', 90, 1.3, 0, 1, SHADE) + gun('m4', 38, 1.3) + gun('sniper', -38, 1.3, 0, -1),
    'flag': gun('m4', 40, 1.3, 14, 1, SHADE) + gun('m4', -40, 1.3, 14, -1, SHADE) + f'<path fill="{BONE}" d="M-40 -84H-32V78H-40Z"/><path fill="{RED}" d="M-32 -78Q-6 -92 18 -76T70 -76L58 -58L72 -44L56 -30L64 -8Q42 -18 18 -8T-32 -8Z"/><g transform="translate(16 -44) scale(.3)">{rose(5, 80, 34, BONE, BONE)}</g>',
    # The Brute: a small head sunk between huge shoulders, eyes lit, tusks up, bleeding from the crown.
    'brute': (f'<path fill="#47443e" d="M-104 104V40Q-100 -8 -52 -18L-30 -30H30L52 -18Q100 -8 104 40V104Z"/><path fill="#312f2b" d="M-104 104V66Q-70 30 -44 44Q-20 62 0 50Q20 62 44 44Q70 30 104 66V104Z"/>'
              f'<path fill="{BONE}" d="M-96 18L-88 -26L-70 2ZM-72 0L-58 -42L-46 -12ZM96 18L88 -26L70 2ZM72 0L58 -42L46 -12Z"/>'
              f'<path fill="#8f8877" stroke="#141516" stroke-width="5" d="M-36 -50Q-34 -86 0 -88Q34 -86 36 -50L42 -14L30 26H-30L-42 -14Z"/><path fill="#686254" d="M-30 26L-38 -4H38L30 26Z"/>'
              f'<path fill="#141516" d="M-34 -48L-6 -34V-20H-30ZM34 -48L6 -34V-20H30ZM-6 -14L0 -22L6 -14ZM-26 0H26L20 18H-20Z"/><path fill="#ff3b24" d="M-26 -36L-9 -28V-23H-24ZM26 -36L9 -28V-23H24Z"/>'
              f'<path fill="{BONE}" d="M-27 16L-20 -14L-13 16ZM27 16L20 -14L13 16ZM-9 0H-2L-5 9ZM2 0H9L5 9Z"/><path fill="{RED}" d="M6 -88L16 -86L8 -66L18 -58L4 -40L8 -58L-2 -66Z"/>'),
    'blades': (f'<path fill="{RED}" opacity=".7" d="M-70 -30L-30 -50L0 -30L40 -60L74 -20L50 10L78 46L30 40L0 74L-26 40L-72 50L-48 8Z"/>'
               f'<g transform="rotate(40)"><path fill="{BONE}" d="M-13 30V-72L6 -94Q17 -60 14 30Z"/><path fill="{SHADE}" d="M-13 30V-72L-6 -80V30Z"/><path fill="{DARK}" d="M-19 28H19V37H-19Z"/><path fill="#6b4326" d="M-9 37H9L12 88H-10Z"/></g>'
               f'<g transform="rotate(-40)"><path fill="#8a6238" d="M-6 -84H6V90H-6Z"/><path fill="{RED}" d="M-14 -80H16V-46H-14L-30 -40V-88Z"/><path fill="{BONE}" d="M-30 -90V-38Q-52 -40 -56 -30Q-62 -64 -54 -98Q-46 -88 -30 -90ZM16 -74L38 -63L16 -52Z"/></g>'),
    'bullet': ''.join(f'<g transform="translate({x} {y}) rotate(18)"><path fill="{GOLD}" d="M-13 0H13V58H-13Z"/><path fill="{BONE}" d="M-13 -4Q-12 -44 0 -58Q12 -44 13 -4Z"/><path fill="#8e6118" d="M4 0H13V58H4ZM-16 58H16V66H-16Z"/></g>' for x, y in ((-34, 4), (34, -4))),
    'trophy': f'<path fill="none" stroke="{SHADE}" stroke-width="12" d="M-42 -58H-74Q-76 -12 -32 -2M42 -58H74Q76 -12 32 -2"/><path fill="{GOLD}" d="M-48 -74H48Q50 6 10 22V46H30V58H-30V46H-10V22Q-50 6 -48 -74Z"/><path fill="#8e6118" d="M18 -74H48Q50 6 10 22V46H2Q22 0 18 -74Z"/><path fill="{SHADE}" d="M-44 58H44V80H-44Z"/><g transform="translate(-4 -36) scale(.3)">{rose(5, 90, 38, BONE, "#fff3d6")}</g>',
}

# --- badges: XP, big text (a list: one line each), banner, emblem (None: the painted skull) -------
BADGES = {
    'career-kills-1000': (500, ['1K'], 'CAREER KILLS', None), 'career-kills-5000': (1000, ['5K'], 'CAREER KILLS', None),
    'career-kills-10000': (2000, ['10K'], 'CAREER KILLS', None),
    'giant-slayer': (500, ['GIANT', 'SLAYER'], 'THE BRUTE KILLED', 'brute'),
    'headshots-25': (200, ['25'], 'HEADSHOTS', 'aim'), 'headshots-50': (500, ['50'], 'HEADSHOTS', 'aim'), 'headshots-100': (500, ['100'], 'HEADSHOTS', 'aim'),
    'career-headshots-500': (1000, ['500'], 'CAREER HEADSHOTS', 'aim'), 'career-headshots-1000': (2000, ['1000'], 'CAREER HEADSHOTS', 'aim'),
    'nights-3': (500, ['3'], 'NIGHTS SURVIVED', 'moon-hand'), 'nights-5': (500, ['5'], 'NIGHTS SURVIVED', 'full-moon'),
    'nights-7': (1000, ['7'], 'NIGHTS SURVIVED', 'blood-moon'), 'nights-10': (2000, ['10'], 'NIGHTS SURVIVED', 'moon-hands'),
    'impossible-3': (2000, ['IMPOSSIBLE'], '3 NIGHTS SURVIVED', None),
    'far-2': (200, ['2 KM'], 'FROM HOME', 'compass'), 'far-5': (500, ['5 KM'], 'FROM HOME', 'mountains'),
    'far-10': (1000, ['10 KM'], 'FROM HOME', 'road'), 'far-25': (2000, ['25 KM'], 'FROM HOME', 'rose'),
    'drive-10': (200, ['10 KM'], 'DRIVEN', 'tyre'), 'drive-50': (500, ['50 KM'], 'DRIVEN', 'steering'),
    'career-drive-250': (1000, ['250 KM'], 'CAREER DRIVEN', 'fire-wheel'),
    'roadkill-50': (200, ['50'], 'ROADKILLS', 'bumper'), 'blast-10': (500, ['10'], 'KILLS IN ONE BLAST', 'grenade'),
    'slasher': (200, ['SLASHER'], '10 BLADE KILLS', 'blades'), 'slasher-50': (500, ['50'], 'SLASHER KILLS', 'blades'), 'slasher-100': (1000, ['100'], 'SLASHER KILLS', 'blades'),
    'double-kill': (200, ['DOUBLE', 'KILL'], 'WITH ONE SHOT', 'bullet'), 'triple-kill': (500, ['TRIPLE', 'KILL'], 'WITH ONE SHOT', 'bullet'),
    'rivals-5': (500, ['5'], 'RIVALS KILLED', 'burning-car'), 'career-rivals-50': (1000, ['50'], 'CAREER RIVALS KILLED', 'mask'),
    'found-car': (200, ['FINDERS', 'KEEPERS'], 'CAR CLAIMED', 'keys'), 'all-vehicles': (1000, ['FULL', 'GARAGE'], 'ALL VEHICLES OWNED', 'garage'),
    'all-weapons': (1000, ['FULL', 'ARMORY'], 'ALL WEAPONS OWNED', 'armory'), 'battle-1': (500, ['VICTORY'], 'BATTLE WON', 'flag'),
    'battle-10': (1000, ['10'], 'BATTLES WON', 'trophy'),
}

def frame_art(f):
    im = Image.open(ART / f['src']).convert('RGBA')
    im = im.crop(im.getchannel('A').point(lambda a: 255 * (a > 20)).getbbox())
    im = im.resize((W, round(im.height * W / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode(), im.height

def svg(bid, frames):
    xp, lines, banner, emblem = BADGES[bid]
    f, (art, height) = FRAMES[xp], frames[xp]
    rng = random.Random(bid)
    cx, top, high, wide = f['number']
    gap = 16 if len(lines) > 1 else 0
    each = (high - gap * (len(lines) - 1)) / len(lines)
    if lines == ['IMPOSSIBLE']:
        top, each = top + 30, high - 60
    big = ''.join(text(s, cx, top + i * (each + gap), each, wide, 1.15 if len(s) < 5 else 1.7) for i, s in enumerate(lines))
    px, py, ph, pw = f['plate']
    small = text(banner, px, py, ph, pw, 1.3)
    sx, sy, sr = f['skull']

    # Short numbers: steel bars fill the room beside them, like the ones at the foot of the frames.
    used, full = max(text_width(s, each, wide, 1.15) for s in lines), wide + 20
    room = (full - used) / 2 - 44
    bars = ''
    if len(lines) == 1 and room > 45:
        for i, part in enumerate((1, .8, .6)):
            y, n = top + high * (.3 + .2 * i), room * part
            for side in (-1, 1):
                bars += f'<path transform="translate({cx + side * (used / 2 + 34):.0f} {y:.0f}) scale({side} 1)" d="M0 -9H{n:.0f}L{n - 16:.0f} 9H0Z"/>'
    blots = ''.join(f'<circle cx="{cx + side * rng.uniform(.25, .5) * used:.0f}" cy="{top + rng.choice([.05, .95]) * high:.0f}" r="{rng.uniform(55, 105):.0f}" fill="url(#blot)"/>' for side in (-1, 1, rng.choice([-1, 1])))
    cracks = ''
    for _ in range(5):
        x, y = cx + rng.uniform(-.48, .48) * wide, top + rng.uniform(.05, .9) * high
        d, a = f'M{x:.0f} {y:.0f}', rng.choice([-1, 1])
        for _ in range(4):
            x, y = x + a * rng.uniform(8, 30), y + rng.uniform(-22, 8)
            d += f'L{x:.0f} {y:.0f}'
        cracks += f'<path d="{d}"/>'

    over = ''
    if emblem == 'aim':
        r, w = sr * .8, sr / 11
        cross = f'<circle r="{r}"/><path d="M0 {-r * 1.2}V{-r * .62}M0 {r * .62}V{r * 1.16}M{-r * 1.28} 0H{-r * .66}M{r * .66} 0H{r * 1.28}"/>'
        over = f'<g transform="translate({sx} {sy + sr * .06})" fill="none"><g stroke="#0b0c0c" stroke-width="{w * 2}">{cross}</g><g stroke="#c3201a" stroke-width="{w}" filter="url(#worn)">{cross}</g></g>'
    elif emblem == 'mask':
        over = ('<g filter="url(#edge)"><g filter="url(#worn)"><path fill="#9c1813" d="M452 160Q552 190 652 160L644 206Q600 229 552 230Q504 229 460 206Z"/>'
                '<path fill="none" stroke="#4e0a08" stroke-width="5" d="M470 176Q520 200 540 226M634 176Q584 200 566 226M500 190Q552 206 604 190"/></g></g>')
    elif emblem:
        over = (f'<g transform="translate({sx} {sy}) scale({sr / 100})"><circle r="100" fill="#0b0c0c"/><circle r="91" fill="url(#disc)"/><circle r="91" fill="none" stroke="{f["ring"]}" stroke-width="8" filter="url(#worn)"/>'
                f'<g clip-path="url(#inside)"><g transform="scale(.86)" filter="url(#edge)"><g filter="url(#worn)">{EMBLEMS[emblem]}</g></g></g></g>')
    kept = f'<clipPath id="kept"><path d="{FINGERS} {CROWN if over and emblem != "aim" else ""}"/></clipPath><image href="{art}" width="{W}" height="{height}" clip-path="url(#kept)"/>' if xp == 2000 else ''
    # The skull goes first where an emblem takes its place (it would stick out behind).
    hole = f'<circle cx="{sx}" cy="{sy}" r="{sr - 3}" fill="#000"/>' if emblem not in (None, 'aim', 'mask') else ''
    # …and so do the fangs below it, on the frame with the big skull.
    fangs = '<path d="M440 340H660V440H440Z"/>' if hole and xp == 200 else ''
    bx, by, bw, bh = f['bar']
    return f'''<!doctype html><style>body{{margin:0}}</style><svg xmlns="http://www.w3.org/2000/svg" width="{W + 2 * PAD}" height="{height + 2 * PAD}" viewBox="{-PAD} {-PAD} {W + 2 * PAD} {height + 2 * PAD}"><defs>
<filter id="worn" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="5" seed="{rng.randrange(999)}"/><feColorMatrix values="0 0 0 0 .07 0 0 0 0 .06 0 0 0 0 .05 4.5 0 0 0 -2.35"/><feComposite in2="SourceAlpha" operator="in" result="n"/><feComponentTransfer in="n" result="n"><feFuncA type="linear" slope=".5"/></feComponentTransfer><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="n"/></feMerge></filter>
<filter id="splat" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".05 .035" numOctaves="5" seed="{rng.randrange(999)}" result="t"/><feColorMatrix in="t" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0" result="t"/><feComposite in="SourceAlpha" in2="t" operator="arithmetic" k2="1" k3="1.6" k4="-1.36" result="s"/><feComponentTransfer in="s" result="s"><feFuncA type="linear" slope="9"/></feComponentTransfer><feFlood flood-color="#8d1410"/><feComposite in2="s" operator="in"/></filter>
<filter id="edge" x="-15%" y="-15%" width="130%" height="130%"><feMorphology in="SourceAlpha" operator="dilate" radius="3"/><feComponentTransfer><feFuncR type="linear" slope="0"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<filter id="black" filterUnits="userSpaceOnUse" x="0" y="0" width="{W}" height="{height}"><feMorphology in="SourceAlpha" operator="dilate" radius="10"/><feColorMatrix values="0 0 0 0 .03 0 0 0 0 .03 0 0 0 0 .03 0 0 0 1 0"/></filter>
<filter id="trim" filterUnits="userSpaceOnUse" x="0" y="0" width="{W}" height="{height}"><feMorphology in="SourceAlpha" operator="dilate" radius="4" result="d"/><feFlood flood-color="{f['trim']}"/><feComposite in2="d" operator="in"/></filter>
<filter id="soft"><feGaussianBlur stdDeviation="2.5"/></filter>
<radialGradient id="blot"><stop offset=".1" stop-color="#000"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
<radialGradient id="disc"><stop offset="0" stop-color="#474a4a"/><stop offset="1" stop-color="#17191a"/></radialGradient>
<linearGradient id="bone" x2="0" y2="1"><stop offset="0" stop-color="#efe4cb"/><stop offset=".55" stop-color="#d6c9ae"/><stop offset="1" stop-color="#ab9f88"/></linearGradient>
<clipPath id="inside"><circle r="87"/></clipPath>
<mask id="noskull"><rect width="{W}" height="{height}" fill="#fff"/>{hole}</mask>
<g id="big">{big}</g><g id="small">{small}</g><mask id="m"><use href="#big"/></mask><mask id="m2"><use href="#small"/></mask></defs>
<image href="{art}" width="{W}" height="{height}" mask="url(#noskull)"/>
<g filter="url(#soft)" fill="#131415">{''.join(f'<path d="{c}"/>' for c in f['covers'])}{fangs}<rect x="{bx}" y="{by}" width="{bw}" height="{bh}" rx="4"/></g>
<g fill="{f['ring']}" filter="url(#edge)"><g filter="url(#worn)" opacity=".85">{bars}</g></g>
{over}
<use href="#big" filter="url(#black)"/><use href="#big" filter="url(#trim)"/>
<g mask="url(#m)"><rect y="{top - 6}" width="{W}" height="{high + 12}" fill="url(#bone)" filter="url(#worn)"/><g filter="url(#splat)"><rect width="{W}" height="{height}" fill="none"/>{blots}</g><g fill="none" stroke="#1a1714" stroke-width="3">{cracks}</g></g>
<g mask="url(#m2)"><rect y="{py - 4}" width="{W}" height="{ph + 8}" fill="url(#bone)" filter="url(#worn)"/></g>
{kept}</svg>'''

def build(bid, frames, tmp):
    page, shot = tmp / f'{bid}.html', tmp / f'{bid}.png'
    page.write_text(svg(bid, frames))
    h = frames[BADGES[bid][0]][1]
    subprocess.run([CHROME, '--headless', '--mute-audio', '--disable-gpu', '--hide-scrollbars', f'--user-data-dir={tmp / ("profile-" + bid)}', '--default-background-color=00000000',
                    f'--window-size={W + 2 * PAD},{h + 2 * PAD}', f'--screenshot={shot}', page.as_uri()], check=True, capture_output=True, timeout=120)
    im = Image.open(shot).convert('RGBA')
    im = im.crop(im.getchannel('A').point(lambda a: 255 * (a > 20)).getbbox())
    wide = WIDTH if im.width / im.height > 1.2 else 420  # the tall frame, like the painted one
    im = im.resize((wide, round(im.height * wide / im.width)), Image.LANCZOS)
    im.save(OUT / f'{bid}.webp', quality=86, method=6)
    return f'{bid}: {im.width / im.height:.2f}'

if __name__ == '__main__':
    todo = sys.argv[1:] or list(BADGES)
    frames = {xp: frame_art(f) for xp, f in FRAMES.items()}
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp, ThreadPoolExecutor(3) as pool:
        for line in pool.map(lambda b: build(b, frames, Path(tmp)), todo):
            print(line, flush=True)
