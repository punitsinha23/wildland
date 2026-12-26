"""
Builds the player's soldier, public/models/soldier.glb, from the "Army Man" statue:

    python3 scripts/build-soldier.py assets/models/characters/army_man.glb

The model has no skeleton. It stands in a T-pose, so one is made here: joints placed by hand for THIS
model (m, feet at 0, facing +Z, +X its left), and every vertex shared between the joints beside it by
where it is. All joints rest unturned, which keeps the posing code (src/onfoot/Soldier.ts) simple.
Its eight pieces become one; his kit and a sharper picture are made by soldier_gear.py. How open to the sky
each vertex is (folds, under the arms, under the vest) is baked into its colour. (His falls: build-soldier-moves.mjs.)
"""
import io
import json
import struct
import sys

import numpy as np
from PIL import Image

import soldier_gear as gear

HEIGHT = 1.82  # m, helmet included

JOINTS = {  # name: (parent, x, y, z); those ending in L are mirrored for the right
    'hips': (None, 0, 0.97, 0), 'spine': ('hips', 0, 1.09, -0.005), 'chest': ('spine', 0, 1.24, -0.02),
    'neck': ('chest', 0, 1.50, -0.045), 'head': ('neck', 0, 1.58, -0.02),
    'clavL': ('chest', 0.045, 1.45, -0.05), 'armL': ('clavL', 0.19, 1.44, -0.055), 'foreL': ('armL', 0.45, 1.425, -0.062),
    'handL': ('foreL', 0.715, 1.41, -0.06), 'fingersL': ('handL', 0.855, 1.40, -0.055), 'tipsL': ('fingersL', 0.90, 1.395, -0.055),
    'thumbL': ('handL', 0.79, 1.39, 0.002),
    'thighL': ('hips', 0.10, 0.93, 0), 'shinL': ('thighL', 0.105, 0.50, -0.015), 'footL': ('shinL', 0.095, 0.115, -0.055), 'toeL': ('footL', 0.10, 0.03, 0.085),
}


def skeleton():
    out = []
    for name, (parent, x, y, z) in JOINTS.items():
        out.append((name, parent, (x, y, z)))
    for name, (parent, x, y, z) in JOINTS.items():
        if name.endswith('L'):
            out.append((name[:-1] + 'R', parent[:-1] + 'R' if parent.endswith('L') else parent, (-x, y, z)))
    return out


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def read(path):
    raw = open(path, 'rb').read()
    n = struct.unpack('<I', raw[12:16])[0]
    return json.loads(raw[20:20 + n]), raw[28 + n:]


def accessor(g, blob, i):
    a = g['accessors'][i]
    v = g['bufferViews'][a['bufferView']]
    t = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a['componentType']]
    k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    size = np.dtype(t).itemsize
    return np.ndarray((a['count'], k), t, blob, v.get('byteOffset', 0) + a.get('byteOffset', 0), (v.get('byteStride') or size * k, size)).copy()


def matrix(node):
    if 'matrix' in node:
        return np.array(node['matrix']).reshape(4, 4).T
    m = np.eye(4)
    if 'rotation' in node:
        x, y, z, w = node['rotation']
        m[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
    m[:3, :3] *= np.array(node.get('scale', [1, 1, 1]))
    m[:3, 3] = node.get('translation', [0, 0, 0])
    return m


def pieces(g, blob):
    out = []

    def walk(i, above):
        node = g['nodes'][i]
        m = above @ matrix(node)
        if 'mesh' in node:
            for q in g['meshes'][node['mesh']]['primitives']:
                at = q['attributes']
                p = accessor(g, blob, at['POSITION'])
                normal = accessor(g, blob, at['NORMAL']) @ np.linalg.inv(m[:3, :3])
                out.append({'mesh': node['mesh'], 'p': (m @ np.c_[p, np.ones(len(p))].T).T[:, :3], 'n': normal / np.linalg.norm(normal, axis=1, keepdims=True),
                            'uv': accessor(g, blob, at['TEXCOORD_0']), 'index': accessor(g, blob, q['indices']).ravel()})
        for c in node.get('children', []):
            walk(c, m)

    for r in g['scenes'][0]['nodes']:
        walk(r, np.eye(4))
    every = np.vstack([o['p'] for o in out])
    lo, hi = every.min(0), every.max(0)
    for o in out:
        o['p'] = (o['p'] - [(lo[0] + hi[0]) / 2, lo[1], 0]) * (HEIGHT / (hi[1] - lo[1]))
    return out


CROTCH = 0.76  # the trouser legs part here
HANDS, JACKET, BOOTS, HELMET, SKIN = 5, 4, 3, 7, 0  # which piece is which


def legs(piece):
    """1 for the left leg's vertices, 0 for the right's, by what they're joined to: the trouser legs touch, so where they are doesn't tell."""
    p, tri = piece['p'], piece['index'].reshape(-1, 3)
    _, same = np.unique(np.round(p, 5), axis=0, return_inverse=True)
    same = same.ravel()
    side = step(-0.035, 0.035, p[:, 0])
    below = p[:, 1] < CROTCH
    root = list(range(same.max() + 1))

    def find(i):
        while root[i] != i:
            root[i] = root[root[i]]
            i = root[i]
        return i

    for a, b, c in same[tri[below[tri].all(1)]]:
        root[find(a)] = root[find(b)] = find(c)
    part = np.array([find(i) for i in same])
    for k in np.unique(part[below]):
        on = below & (part == k)
        side[on] = p[on, 0].mean() > 0
    return side


def weights(piece, names):
    """How much of each vertex belongs to each joint."""
    (x, y, z), mesh = piece['p'].T, piece['mesh']
    w = {n: np.zeros(len(x)) for n in names}
    ax = np.abs(x)

    # Up the middle: hips, spine, chest, neck, head.
    spine, chest = step(1.0, 1.12, y), step(1.15, 1.31, y)
    neck, head = step(1.48, 1.56, y), step(1.55, 1.62, y)
    if mesh == HELMET:
        neck = head = np.ones(len(x))
    if mesh == JACKET:  # the hood lies on the shoulders; only its edge goes with the neck
        neck, head = neck * 0.35, head * 0
    w['hips'], w['spine'], w['chest'] = 1 - spine, spine * (1 - chest), chest * (1 - neck)
    w['neck'], w['head'] = neck * (1 - head), neck * head

    # The legs; the jacket's hem is pulled along a little.
    low = 0.55 * (1 - step(0.90, 1.02, y)) if mesh == JACKET else 1 - step(0.80, 0.97, y)
    left = legs(piece) if mesh != JACKET else step(-0.035, 0.035, x)
    for side, share in (('L', left), ('R', 1 - left)):
        leg = low * share
        knee = 1 - step(0.42, 0.58, y)
        foot = (1 - step(0.10, 0.19, y)) if mesh == BOOTS else np.zeros(len(x))
        toe = foot * step(0.05, 0.11, z) * (1 - step(0.10, 0.13, y))
        w['thigh' + side] = leg * (1 - knee)
        w['shin' + side] = leg * knee * (1 - foot)
        w['foot' + side], w['toe' + side] = leg * knee * (foot - toe), leg * knee * toe
    w['hips'] *= 1 - low

    # The arms, out along x. Below the armpit it's the chest however far out.
    if mesh not in (HELMET, BOOTS):
        inside = np.maximum(step(1.28, 1.37, y), step(0.20, 0.24, ax)) * (y > 0.8) * (1 - head)
        clav, arm = step(0.05, 0.15, ax) * inside, step(0.14, 0.25, ax) * inside
        fore, hand = step(0.39, 0.51, ax), step(0.70, 0.735, ax) if mesh == HANDS else np.zeros(len(x))
        thumb = hand * step(-0.002, 0.012, z) * step(0.775, 0.81, ax)
        fingers, tips = step(0.843, 0.872, ax) * (1 - thumb), step(0.888, 0.912, ax) * (1 - thumb)
        for n in names:
            if not n[:-1] in ('thigh', 'shin', 'foot', 'toe'):
                w[n] *= 1 - clav
        for side, on in (('L', x > 0), ('R', x <= 0)):
            w['clav' + side] = on * clav * (1 - arm)
            w['arm' + side] = on * clav * arm * (1 - fore)
            w['fore' + side] = on * clav * arm * fore * (1 - hand)
            h = on * clav * arm * fore * hand
            w['thumb' + side], w['tips' + side] = h * thumb, h * tips
            w['fingers' + side], w['hand' + side] = h * (fingers - tips), h * (1 - fingers - thumb)

    return packed(w, names, len(x))


def packed(w, names, count):
    """{joint: weights} → each vertex's four joints and their shares (bytes)."""
    table = np.clip(np.stack([w.get(n, np.zeros(count)) for n in names], 1), 0, None)
    best = np.argsort(-table, axis=1)[:, :4]
    top = np.take_along_axis(table, best, 1)
    top /= top.sum(1, keepdims=True)
    whole = np.round(top * 255).astype(int)
    whole[:, 0] += 255 - whole.sum(1)
    return np.where(whole > 0, best, 0).astype(np.uint8), whole.astype(np.uint8)


def main(path):
    g, blob = read(path)
    bones = skeleton()
    names = [b[0] for b in bones]
    parts = pieces(g, blob)
    for o in parts:
        o['skin'] = weights(o, names)
        o['uv'] = gear.remap(o['uv'], o['index'].reshape(-1, 3))
    # The clothes, to fit the kit to: the trousers share a piece with the skin (told by where their picture is).
    jacket, legs_ = parts[JACKET], parts[SKIN]
    tri = legs_['index'].reshape(-1, 3)
    cloth = tri[(legs_['uv'][tri].mean(1) > [0.5, 0]).all(1) & (legs_['uv'][tri].mean(1)[:, 1] < 0.5)]
    for name, o in zip(('worn', 'pack'), gear.kit(gear.samples(jacket['p'], jacket['index'].reshape(-1, 3)), gear.samples(legs_['p'], cloth))):
        p, t = np.vstack(o.p), np.vstack(o.t)
        w = {n: np.concatenate([part.get(n, np.zeros(len(q))) for part, q in zip(o.w, o.p)]) for n in names}
        parts.append({'mesh': name, 'p': p, 'n': gear.normals(p, t), 'uv': np.vstack(o.uv), 'index': t.ravel(), 'skin': packed(w, names, len(p))})
    index, at, own = [], 0, sum(len(o['p']) for o in parts[:-2])  # `own`: vertices that aren't kit
    for o in parts:
        index.append(o['index'] + at)
        at += len(o['p'])
    assert at < 65536
    skin = [o['skin'] for o in parts]
    data = {k: np.vstack([o[k] for o in parts]).astype('<f4') for k in ('p', 'n', 'uv')}
    sky = gear.shade(data['p'], data['n'], np.concatenate(index).reshape(-1, 3))
    shade = (np.clip(0.30 + 0.85 * sky, 0, 1) * 255).astype(np.uint8)

    out = {'asset': {'version': '2.0', 'generator': 'scripts/build-soldier.py', 'extras': g['asset'].get('extras', {})}, 'scene': 0, 'bufferViews': [], 'accessors': []}
    body = bytearray()

    def view(raw, target=None):
        while len(body) % 4:
            body.append(0)
        out['bufferViews'].append({'buffer': 0, 'byteOffset': len(body), 'byteLength': len(raw), **({'target': target} if target else {})})
        body.extend(raw)
        return len(out['bufferViews']) - 1

    def add(a, kind, component, target=34962, **more):
        out['accessors'].append({'bufferView': view(a.tobytes(), target), 'componentType': component, 'count': len(a), 'type': kind, **more})
        return len(out['accessors']) - 1

    attributes = {
        'POSITION': add(data['p'], 'VEC3', 5126, min=data['p'].min(0).tolist(), max=data['p'].max(0).tolist()),
        'NORMAL': add(data['n'], 'VEC3', 5126), 'TEXCOORD_0': add(data['uv'], 'VEC2', 5126),
        'COLOR_0': add(np.c_[shade, shade, shade, np.full_like(shade, 255)], 'VEC4', 5121, normalized=True),
        'JOINTS_0': add(np.vstack([s[0] for s in skin]), 'VEC4', 5121), 'WEIGHTS_0': add(np.vstack([s[1] for s in skin]), 'VEC4', 5121, normalized=True),
    }
    faces = [add(np.concatenate(i).astype('<u2'), 'SCALAR', 5123, 34963) for i in (index[:-1], index[-1:])]  # all but the pack, the pack
    inverse = np.stack([np.array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1]) for _, _, p in bones]).astype('<f4')

    source = g['materials'][0]

    def picture(texture):
        v = g['bufferViews'][g['images'][g['textures'][texture['index']]['source']]['bufferView']]
        return Image.open(io.BytesIO(blob[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])).convert('RGB')

    def webp(img, quality):
        buf = io.BytesIO()
        img.save(buf, 'WEBP', quality=quality, method=6)
        return {'bufferView': view(buf.getvalue()), 'mimeType': 'image/webp'}

    pbr = source['pbrMetallicRoughness']
    out['images'] = [webp(img, q) for img, q in zip(gear.pictures(picture(pbr['baseColorTexture']), picture(pbr['metallicRoughnessTexture']), picture(source['normalTexture'])), (86, 88, 75))]
    out['extensionsUsed'] = out['extensionsRequired'] = ['EXT_texture_webp']
    out['samplers'] = [{'magFilter': 9729, 'minFilter': 9987}]
    out['textures'] = [{'sampler': 0, 'extensions': {'EXT_texture_webp': {'source': i}}} for i in range(3)]
    out['materials'] = [{'name': 'soldier', 'doubleSided': True, 'normalTexture': {'index': 1},
                         'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicRoughnessTexture': {'index': 2}, 'metallicFactor': 0, 'roughnessFactor': 1}}]
    out['meshes'] = [{'name': n, 'primitives': [{'attributes': attributes, 'indices': i, 'material': 0}]} for n, i in zip(('soldier', 'pack'), faces)]
    out['meshes'][0]['extras'] = {'body': own}  # for build-soldier-moves.mjs
    place = {n: np.array(p) for n, _, p in bones}
    out['nodes'] = [{'name': n, 'translation': (place[n] - (place[parent] if parent else 0)).round(6).tolist(),
                     **({'children': kids} if (kids := [names.index(c) for c, p, _ in bones if p == n]) else {})} for n, parent, _ in bones]
    out['skins'] = [{'joints': list(range(len(bones))), 'skeleton': 0, 'inverseBindMatrices': add(inverse, 'MAT4', 5126, None)}]
    out['nodes'] += [{'name': 'body', 'mesh': 0, 'skin': 0}, {'name': 'pack', 'mesh': 1, 'skin': 0}]
    out['scenes'] = [{'nodes': [0, len(bones), len(bones) + 1]}]
    while len(body) % 4:
        body.append(0)
    out['buffers'] = [{'byteLength': len(body)}]
    head = json.dumps(out, separators=(',', ':')).encode()
    head += b' ' * (-len(head) % 4)
    with open('public/models/soldier.glb', 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(body)) + struct.pack('<I4s', len(head), b'JSON') + head + struct.pack('<I4s', len(body), b'BIN\0') + body)
    print(f'{at} vertices, {sum(map(len, index)) // 3} triangles, {len(bones)} joints, {(28 + len(head) + len(body)) // 1024} KB')


if __name__ == '__main__':
    main(sys.argv[1])
