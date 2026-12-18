"""Make a 3D replica of every toy for the showroom, at its real size.

Each toy becomes a closed, solid model rather than a picture: its outline comes
from its cut-out photo, how far each part stands out comes from the photo's
depth map (scripts/make-depth.py), and the whole is scaled to the size LEGO
gives for the built model (SIZES below). Vehicles are built from their side-on
photo (scripts/make-showroom-views.py), standing as wide as the real car: the
wheels and wings come out to the full width, the cabin and nose sit narrower,
the far side mirrors the near one, and the roof and bonnet close the top.
Flowers, plants and display pieces are built from their front photo with the
real depth front to back. Aeroplanes get their wings added from their plan.

How: the shape is filled into a grid of small cubes (a few millimetres each),
its surface is found with marching cubes and rounded a little, then simplified
to a size a phone can draw. The colours are the photo itself, projected on from
the side it was taken, with its edge colours carried outward so roofs and
bonnets take the paint of the body. Writes, per toy:

  public/room3d/toys/<id>.glb    the model (meshopt-compressed; gltfpack)
  public/room3d/toys/<id>.webp   its colours
  src/shop/replicas.json         product id -> those, its size, which way it faces

    pip install numpy scipy scikit-image fast-simplification pillow
    python3 scripts/make-replicas.py            # every toy
    python3 scripts/make-replicas.py 14ea01f4   # just these
"""
import json, math, os, struct, subprocess, sys, tempfile, urllib.request
import numpy as np
from PIL import Image
from scipy import ndimage
from skimage import measure
import fast_simplification

SITE = 'https://bricksandjoy.com'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, 'public')
OUT = os.path.join(PUBLIC, 'room3d', 'toys')
MANIFEST = os.path.join(ROOT, 'src', 'shop', 'replicas.json')

# The built model's size in cm, from LEGO's product page for the set (or the
# listing, where it gives the model rather than the box): along the shelf,
# front to back, and height. None = worked out from the photo's proportions.
# 'by' says which measure the photo is scaled to.
SIZES = {
    # Supercars
    '14ea01f4': dict(a=59, d=25, h=14, by='a'),      # Ferrari Daytona SP3 42143
    '19d9b1b0': dict(a=60, d=25, h=13, by='a'),      # Lamborghini Sián FKP 37 42115
    '2439083b': dict(a=56, d=25, h=14, by='a'),      # Bugatti Chiron 42083 (listing's 32 cm width is the box)
    '2b137892': dict(a=57, d=25, h=17, by='a'),      # Porsche 911 GT3 RS 42056
    'c1effc55': dict(a=43, d=22, h=22, by='a'),      # Mercedes-Benz G 500 42177
    '2d8d8856': dict(a=59, d=25, h=14, by='a'),      # McLaren P1 42172
    # Classic cars
    '924ae304': dict(a=39, d=16, h=10, by='a'),      # Porsche 911 GT3 R REXY 42224
    '20766dc4': dict(a=48, d=19, h=11, by='a'),      # Porsche 911 RSR 42096
    'cdb0f3aa': dict(a=35, d=16, h=10, by='a'),      # Porsche 911 10295
    '442b1ad0': dict(a=30, d=14, h=9, by='a'),       # Shelby Cobra 427 S/C 10357
    'b98125b0': dict(a=34, d=16, h=9, by='a'),       # Ferrari F40 10248
    '3c2bbb22': dict(a=15, d=7, h=4, by='a'),        # Nissan Skyline GT-R, Speed Champions (listing is the box)
    '6615c4df': dict(a=39, d=18, h=9, by='a'),       # Ford GT 42154
    # F1
    '84689884': dict(a=63, d=25, h=13, by='a'),      # Ferrari SF-24 42207
    '94a720a3': dict(a=63, d=26, h=13, by='a'),      # Mercedes-AMG F1 W14 E 42171
    '3d461517': dict(a=63, d=24, h=14, by='a'),      # Red Bull RB20 42206
    'e3d78619': dict(a=65, d=27, h=13, by='a'),      # McLaren Formula 1 42141
    'ab9d6adb': dict(a=61, d=25, h=13, by='a'),      # McLaren MCL39 42228
    # Mini racers
    'b04f181f': dict(a=16, d=7, h=5, by='a'),        # pink Porsche, Speed Champions size
    # Motorbikes
    'decdb700': dict(a=32, d=8, h=16, by='a'),       # Ducati Panigale V4 S 42202
    'd682bbe0': dict(a=34, d=8, h=16, by='a'),       # Ducati Panigale V4 R 42107
    '26dbe12a': dict(a=31, d=9, h=17, by='a'),       # Kawasaki Ninja H2R 42170
    'db708087': dict(a=45, d=18, h=28, by='a'),      # BMW M 1000 RR 42130
    # Aeroplanes
    'ff1c84be': dict(a=105, d=43, h=None, by='a'),   # Concorde 10318 (listing's 16 cm is wrong)
    '58e319bf': dict(a=63, d=53.5, h=27, by='a'),    # Space Shuttle Carrier Aircraft 10360
    # Botanicals
    'c397ca3b': dict(a=30, d=24, h=39, by='h'),      # Orchid 10311
    '154b1fc3': dict(a=25, d=13, h=36, by='h'),      # Hibiscus 10372
    '4770d1a9': dict(a=21, d=20, h=18, by='a'),      # Bonsai Tree 10281
    '3d8b37d8': dict(a=31, d=17, h=22, by='a'),      # Love Birds 21365
    # Bouquets: the tallest stem, as LEGO gives it; they stand as deep as wide
    '54b20da7': dict(a=None, d=None, h=32, by='h'),  # Bouquet of Pink Roses 10374
    'dd92731c': dict(a=None, d=None, h=36, by='h'),  # Sunflower Bouquet 11502
    'f92eaffc': dict(a=None, d=None, h=47, by='h'),  # Wildflower Bouquet 10313
    '196aafb2': dict(a=None, d=None, h=36, by='h'),  # Tulip Bouquet 11501
    '8c50913b': dict(a=26, d=None, h=38, by='h'),    # Flower Bouquet 10280
    '9a968cd8': dict(a=None, d=None, h=31, by='h'),  # Bouquet of Roses 10328
    '014ff047': dict(a=44, d=11, h=39, by='h'),      # Magnolia Branches 11510
    '2ab83e47': dict(a=None, d=None, h=32, by='h'),  # Pretty Pink Flower Bouquet 10342
    # Icons & display
    'd1520c18': dict(a=32, d=9, h=None, by='a'),     # Retro Radio 10334
    'd2f1531b': dict(a=None, d=None, h=36, by='h'),  # FIFA World Cup Trophy 43020
    '30fffcdc': dict(a=None, d=12, h=14, by='h'),    # Polaroid OneStep SX-70 21345 (listing is the box)
    'b7e02d87': dict(a=None, d=13, h=19, by='h'),    # Spider-Man's Mask 76285
    # Buildings
    'a1fbd0a0': dict(a=50, d=17, h=29, by='a'),      # Stranger Things: The Creel House 11370
    'f3959165': dict(a=27, d=5, h=30, by='h'),       # Paris – City of Love 21064 (a framed wall piece)
    '7087a109': dict(a=38, d=18, h=25, by='a'),      # Trevi Fountain 21062
}

VEHICLES = {'Classic Cars', 'Supercars', 'F1 Racing', 'Motorbikes', 'Mini Racers', 'Airplanes'}

# How much of the full width the part furthest from the camera keeps
def thinness(cat, view):
    if view == 'angled': return 0.0
    if cat == 'F1 Racing': return 0.28
    if cat == 'Motorbikes': return 0.4
    if cat == 'Airplanes': return 0.3
    if cat in ('Supercars', 'Classic Cars', 'Mini Racers'): return 0.55
    if cat == 'Bouquets': return 0.35
    if cat == 'Botanicals': return 0.4
    return 0.55

# Wings, which a side-on photo cannot show. For each: where its root and its tip
# begin and end along the photo (fractions of its width, from the nose), the
# line in the photo it is fixed along (two points, fractions of the width and
# of the height from the top), how far out its tip reaches (cm) and how thick
# it is. 'body' is the fuselage's width (cm), which the depth map overstates.
WINGS = {
    'ff1c84be': dict(nose='right', body=5.0, parts=[   # Concorde, nose up on its stand
        dict(root=(0.40, 0.97), tip=(0.84, 0.97), line=((0.05, 0.63), (0.60, 0.43)), span=21.5, t=1.1),
    ]),
    '58e319bf': dict(nose='left', body=6.0, parts=[    # Boeing 747 with the Shuttle on its back
        dict(root=(0.36, 0.60), tip=(0.66, 0.74), line=((0.3, 0.865), (0.7, 0.865)), span=26.5, t=1.3),
        dict(root=(0.86, 0.99), tip=(0.93, 0.99), line=((0.85, 0.63), (1.0, 0.63)), span=9.5, t=0.8),
        dict(root=(0.41, 0.70), tip=(0.63, 0.70), line=((0.3, 0.46), (0.7, 0.48)), span=10.5, t=0.9),
    ]),
}


def get_products(cache):
    if cache and os.path.exists(cache):
        return json.load(open(cache))['data']
    body = json.dumps({'table': 'shop_products', 'op': 'select', 'columns': '*', 'filters': [], 'order': [], 'limit': None}).encode()
    req = urllib.request.Request(SITE + '/api/db/query', body, {'content-type': 'application/json'})
    with urllib.request.urlopen(req) as r:
        return json.load(r)['data']


def load_view(p, cutouts, sides):
    """The photo to build from, its depth map, and which way it was taken."""
    s = sides.get(p['id'])
    if s and s.get('img'):
        return os.path.join(PUBLIC, s['img'].lstrip('/')), os.path.join(PUBLIC, s['depth'].lstrip('/')), 'side'
    c = cutouts.get(p['photo_url'])
    if not c:
        return None, None, None
    view = 'angled' if p['category'] in VEHICLES else 'front'
    return os.path.join(PUBLIC, c['lg'].lstrip('/')), os.path.join(PUBLIC, c['depth'].lstrip('/')), view


def fill_out(arr, inside):
    """Carry the values inside the shape outward to fill the rest."""
    idx = ndimage.distance_transform_edt(~inside, return_distances=False, return_indices=True)
    return arr[tuple(idx)]


def texture(rgba, inside, path, width=1024):
    """The photo with its colours carried past the outline, so the top and
    ends of the model, which reach a little beyond it, take the body's paint."""
    rgb = rgba[..., :3]
    solid = rgba[..., 3] > 0.85
    solid = ndimage.binary_erosion(solid, iterations=2) | (solid & ~ndimage.binary_erosion(inside, iterations=3))
    if solid.sum() < 50:
        solid = rgba[..., 3] > 0.5
    filled = np.stack([fill_out(rgb[..., k], solid) for k in range(3)], -1)
    im = Image.fromarray((np.clip(filled, 0, 1) * 255).astype(np.uint8), 'RGB')
    h = max(8, round(im.height * width / im.width))
    im.resize((width, h), Image.LANCZOS).save(path, 'WEBP', quality=86, method=6)


def build(p, img_path, depth_path, view):
    sid = p['id'][:8]
    cat = p['category']
    sz = SIZES.get(sid, {})
    im = Image.open(img_path).convert('RGBA')
    rgba = np.asarray(im).astype(np.float32) / 255
    alpha = rgba[..., 3]
    ys, xs = np.where(alpha > 0.16)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    rgba = rgba[y0:y1, x0:x1]
    alpha = rgba[..., 3]
    hp, wp = alpha.shape

    dep = Image.open(depth_path).convert('L')
    dk = dep.width / im.width
    dep = dep.crop((int(x0 * dk), int(y0 * dk), max(int(x0 * dk) + 2, math.ceil(x1 * dk)), max(int(y0 * dk) + 2, math.ceil(y1 * dk))))

    # metres per pixel, from the real size
    if sz.get('by') == 'h' and sz.get('h'):
        mpp = sz['h'] / 100 / hp
    elif sz.get('a'):
        mpp = sz['a'] / 100 / wp
    else:
        mpp = 0.3 / max(wp, hp)
    A, H = wp * mpp, hp * mpp
    if sz.get('d'):
        D = sz['d'] / 100
    elif cat == 'Bouquets':
        D = A * 0.8
    elif cat == 'Icons & Display':
        D = min(A, H) * 0.9
    else:
        D = A * 0.5

    # the grid: about 210 cubes along the longest side (more for aeroplanes)
    n = 300 if cat == 'Airplanes' else 210
    v = max(A, H) / n
    nx, ny = max(8, round(A / v)), max(8, round(H / v))
    al = np.asarray(Image.fromarray((alpha * 255).astype(np.uint8)).resize((nx, ny), Image.BILINEAR)).astype(np.float32) / 255
    inside = al > 0.5
    inside = ndimage.binary_opening(inside, iterations=1) | (al > 0.8)
    dn = np.asarray(dep.resize((nx, ny), Image.BILINEAR)).astype(np.float32) / 255
    # smoothed within the shape, so the surface is not noisy
    wgt = ndimage.gaussian_filter(inside.astype(np.float32), 2.4)
    dn = ndimage.gaussian_filter(dn * inside, 2.4) / np.maximum(wgt, 1e-3)
    dn = np.clip(dn, 0, 1)

    # how far each part stands out each side of the middle (in cubes), and
    # where its middle is
    lo = thinness(cat, view)
    halfD = D / 2 / v
    if view == 'angled':
        # a three-quarter photo: the near corner at the front, the far end
        # back; the model as deep as the car is wide behind its front surface
        reach = D / v
        front = (dn - 1) * reach * 0.55
        hw = np.full_like(dn, reach * 0.3)
        mid = front - hw
        nz = int(math.ceil(reach * 1.3)) + 8
        zc = -reach * 0.6
    else:
        hw = halfD * (lo + (1 - lo) * dn)
        mid = np.zeros_like(dn)
        nz = int(math.ceil(2 * halfD)) + 8
        zc = 0.0
    hw = np.maximum(hw, 1.4)

    if sid in WINGS:
        # the fuselage is a tube as wide as the plane's, not as the depth map says
        hw = np.minimum(hw, WINGS[sid]['body'] / 100 / v / 2)

    sd2 = ndimage.distance_transform_edt(inside) - ndimage.distance_transform_edt(~inside)
    sd2 = sd2.astype(np.float32)
    hw = fill_out(hw, inside)
    mid = fill_out(mid, inside)
    # volume indexed [x, y-up, z]
    sdT = sd2[::-1].T
    hwT = hw[::-1].T
    midT = mid[::-1].T
    z = (np.arange(nz, dtype=np.float32) - (nz - 1) / 2 + zc)
    field = np.minimum(sdT[..., None], hwT[..., None] - np.abs(z[None, None, :] - midT[..., None]))

    wings = WINGS.get(sid)
    if wings:
        field = np.maximum(field, wing_field(inside, wings, nx, ny, nz, z, v))

    pad = 3
    field = np.pad(field, pad, constant_values=-8)
    field = ndimage.gaussian_filter(field, 1.0)
    verts, faces, _, _ = measure.marching_cubes(field, 0.0)
    verts -= pad
    # to metres: x along, y up from the bottom, z towards the viewer
    X = verts[:, 0] * v
    Y = verts[:, 1] * v
    Z = (verts[:, 2] - (nz - 1) / 2 + zc) * v
    pts = np.stack([X - A / 2, Y - Y.min(), Z], 1).astype(np.float32)
    faces = faces.astype(np.int64)

    # simplified to what a phone can draw
    target = 22000 if cat in VEHICLES else 18000
    if len(faces) > target:
        pts, faces = fast_simplification.simplify(pts, faces.astype(np.int32), target_reduction=1 - target / len(faces))
        pts = pts.astype(np.float32)
        faces = faces.astype(np.int64)

    # marching cubes faces point inward for this layout: turn them outward
    faces = faces[:, ::-1]
    normals = vertex_normals(pts, faces)
    if np.mean(np.sum(normals * (pts - pts.mean(0)), 1)) < 0:
        faces = faces[:, ::-1]
        normals = -normals
    # colours projected on from the camera's side
    u = (pts[:, 0] + A / 2) / A
    vv = pts[:, 1] / H
    uv = np.stack([np.clip(u, 0, 1), np.clip(vv, 0, 1)], 1).astype(np.float32)

    os.makedirs(OUT, exist_ok=True)
    texture(rgba, al_full(alpha), os.path.join(OUT, sid + '.webp'), 1024 if max(A, H) > 0.25 else 768)
    raw = tempfile.mktemp(suffix='.glb')
    write_glb(raw, pts, normals, uv, faces.astype(np.uint32))
    out = os.path.join(OUT, sid + '.glb')
    r = subprocess.run(['npx', '-y', 'gltfpack', '-i', raw, '-o', out, '-cc', '-kv', '-vtf'], capture_output=True, text=True)
    if r.returncode != 0:
        r = subprocess.run(['npx', '-y', 'gltfpack', '-i', raw, '-o', out, '-cc'], capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError(r.stderr)
    os.remove(raw)

    lo_y = pts[:, 1] < 0.02 * H + v
    foot = float(np.median(pts[lo_y, 0])) if lo_y.any() else 0.0
    ext = pts.max(0) - pts.min(0)
    return {
        'glb': f'/room3d/toys/{sid}.glb', 'tex': f'/room3d/toys/{sid}.webp',
        'size': [round(float(ext[0]), 4), round(float(ext[1]), 4), round(float(ext[2]), 4)],
        'x': [round(float(pts[:, 0].min()), 4), round(float(pts[:, 0].max()), 4)],
        'z': [round(float(pts[:, 2].min()), 4), round(float(pts[:, 2].max()), 4)],
        'view': view, 'foot': round(foot, 4), 'tris': int(len(faces)),
    }


def al_full(alpha):
    return alpha > 0.5


def wing_field(inside, wings, nx, ny, nz, z, v):
    """Thin wings, swept back, along the line given for each."""
    out = np.full((nx, ny, nz), -8, np.float32)
    yy = np.arange(ny, dtype=np.float32)
    for part in wings['parts']:
        (lx0, ly0), (lx1, ly1) = part['line']
        r0, r1 = part['root']
        t0, t1 = part['tip']
        span = part['span'] / 100 / v
        th = part['t'] / 100 / v / 2
        for ix in range(nx):
            fx = (ix + 0.5) / nx
            f = 1 - fx if wings['nose'] == 'right' else fx
            if f < r0 or f > max(r1, t1):
                continue
            # how far out it reaches here: out along the leading edge, back along the trailing one
            lead = span * (f - r0) / max(t0 - r0, 1e-3) if f < t0 else span
            trail = span if f <= r1 else span * (1 - (f - r1) / max(t1 - r1, 1e-3))
            reach = max(0.0, min(span, lead, trail))
            if reach <= 0:
                continue
            fy = ly0 + (ly1 - ly0) * (fx - lx0) / max(lx1 - lx0, 1e-3)
            ylev = (ny - 1) - fy * ny          # rows counted up from the bottom
            dy = th - np.abs(yy - ylev)
            dz = reach - np.abs(z)
            out[ix] = np.maximum(out[ix], np.minimum(dy[:, None], dz[None, :]))
    return out


def vertex_normals(pts, faces):
    n = np.zeros_like(pts, dtype=np.float64)
    a, b, c = pts[faces[:, 0]], pts[faces[:, 1]], pts[faces[:, 2]]
    fn = np.cross(b - a, c - a)
    for k in range(3):
        np.add.at(n, faces[:, k], fn)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    return n.astype(np.float32)


def write_glb(path, pos, nrm, uv, idx):
    blobs, views, acc = [], [], []
    def add(arr, target, comp, typ, count, mm=False):
        off = sum(len(b) for b in blobs)
        data = arr.tobytes()
        data += b'\0' * ((4 - len(data) % 4) % 4)
        blobs.append(data)
        views.append({'buffer': 0, 'byteOffset': off, 'byteLength': arr.nbytes, 'target': target})
        a = {'bufferView': len(views) - 1, 'componentType': comp, 'count': count, 'type': typ}
        if mm:
            a['min'] = [float(x) for x in arr.min(0)]
            a['max'] = [float(x) for x in arr.max(0)]
        acc.append(a)
    add(pos.astype(np.float32), 34962, 5126, 'VEC3', len(pos), True)
    add(nrm.astype(np.float32), 34962, 5126, 'VEC3', len(nrm))
    add(uv.astype(np.float32), 34962, 5126, 'VEC2', len(uv))
    add(idx.reshape(-1).astype(np.uint32), 34963, 5125, 'SCALAR', idx.size)
    binary = b''.join(blobs)
    gltf = {
        'asset': {'version': '2.0', 'generator': 'bricks-and-joy make-replicas'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0}],
        'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1, 'TEXCOORD_0': 2}, 'indices': 3, 'material': 0}]}],
        'materials': [{'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': 0, 'roughnessFactor': 0.45}}],
        'accessors': acc, 'bufferViews': views, 'buffers': [{'byteLength': len(binary)}],
    }
    js = json.dumps(gltf, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binary)))
        f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
        f.write(struct.pack('<II', len(binary), 0x004E4942)); f.write(binary)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    cache = next((a.split('=', 1)[1] for a in sys.argv[1:] if a.startswith('--products=')), None)
    products = get_products(cache)
    cutouts = json.load(open(os.path.join(ROOT, 'src', 'shop', 'cutouts.json')))
    sides = json.load(open(os.path.join(ROOT, 'src', 'shop', 'showroom.json')))
    manifest = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else {}
    for p in products:
        if args and not any(p['id'].startswith(a) for a in args):
            continue
        img, dep, view = load_view(p, cutouts, sides)
        if not img:
            print('no photo:', p['name']); continue
        try:
            m = build(p, img, dep, view)
        except Exception as e:
            print('FAILED', p['name'], e); continue
        manifest[p['id']] = m
        print(f"{p['name'][:34]:34} {view:7} {m['size']} {m['tris']} tris")
    json.dump(manifest, open(MANIFEST, 'w'), indent=1, sort_keys=True)


if __name__ == '__main__':
    main()
