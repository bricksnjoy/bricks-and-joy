"""Pick the side-on photo of each vehicle for the 3D showroom.

A photo taken from above and at an angle looks like a picture when it stands
on a shelf at eye level; a photo taken straight from the side stands up
naturally. For every car, bike, F1 car and plane this looks through the toy's
photos, cuts each out, and keeps the side-on one (the longest and lowest
outline). It writes:

  public/cutouts/side/<id>.webp        the cut-out, 1200 px (and 560 px in sm/)
  public/cutouts/side/depth/<id>.webp  its depth map (see make-depth.py)
  src/shop/showroom.json               product id -> those two

A choice can be fixed by hand in showroom.json, then run again: put the
photo's address under "pick" for that product id, or "skip": true where the toy
has no side-on photo (its usual photo is used then).

    pip install "rembg[cpu]" onnxruntime opencv-python-headless pillow numpy
    python3 scripts/make-showroom-views.py depth_anything_v2_vitb.onnx
"""
import hashlib, io, json, os, sys, urllib.parse, urllib.request
import importlib.util
import numpy as np
from PIL import Image
from rembg import new_session, remove

SITE = 'https://bricksandjoy.com'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'cutouts', 'side')
MANIFEST = os.path.join(ROOT, 'src', 'shop', 'showroom.json')
VEHICLES = {'Classic Cars', 'Supercars', 'F1 Racing', 'Motorbikes', 'Mini Racers', 'Airplanes'}

spec = importlib.util.spec_from_file_location('depth', os.path.join(ROOT, 'scripts', 'make-depth.py'))


def post(path, body):
    req = urllib.request.Request(SITE + path, json.dumps(body).encode(), {'content-type': 'application/json'})
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def fetch(url):
    if url.startswith('/'):
        url = SITE + url
    elif 'bricksandjoy.com' not in url:
        url = SITE + '/api/shop/img?u=' + urllib.parse.quote(url, safe='')
    if '/api/storage/uploads/' in url:
        url += ('&' if '?' in url else '?') + 'w=960'
    with urllib.request.urlopen(url) as r:
        return Image.open(io.BytesIO(r.read()))


def cut_out(im, session):
    if im.mode in ('RGBA', 'LA', 'P'):
        a = im.convert('RGBA').getchannel('A')
        w, h = a.size
        if all(a.getpixel(p) <= 8 for p in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]):
            return im.convert('RGBA')
    cut = remove(im.convert('RGB'), session=session, post_process_mask=True)
    cut.putalpha(cut.getchannel('A').point(lambda v: 0 if v < 24 else v))
    return cut


def crop(cut):
    a = np.asarray(cut.getchannel('A'))
    ys, xs = np.where(a > 40)
    if len(xs) < 200:
        return None
    pad = int(max(np.ptp(xs), np.ptp(ys)) * 0.02)
    return cut.crop((max(0, xs.min() - pad), max(0, ys.min() - pad), xs.max() + pad + 1, ys.max() + pad + 1))


def side_score(c):
    """Side-on photos are long and low, and fill their box well."""
    a = np.asarray(c.getchannel('A')) > 40
    h, w = a.shape
    fill = a.mean()
    if fill > 0.86 or fill < 0.2:          # a box shot, or scattered parts
        return -1
    # how much of the outline's bottom edge sits on one line (wheels on the ground)
    bottoms = [np.where(a[:, x])[0].max() for x in range(0, w, max(1, w // 60)) if a[:, x].any()]
    flat = np.mean(np.abs(np.array(bottoms) - np.percentile(bottoms, 90)) < h * 0.06)
    return (w / h) * (0.6 + 0.4 * flat)


def main():
    model = sys.argv[1]
    res = post('/api/db/query', {'table': 'shop_products', 'op': 'select', 'columns': 'id,name,category,photo_url,images'})
    products = res.get('data', res)
    old = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else {}
    os.makedirs(os.path.join(OUT, 'depth'), exist_ok=True)
    os.makedirs(os.path.join(OUT, 'sm'), exist_ok=True)
    session = new_session('isnet-general-use')
    depth = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(depth)
    depth.load(model)
    made = {}
    for p in products:
        if (p.get('category') or '').strip() not in VEHICLES:
            continue
        photos = [u for u in ([p.get('photo_url')] + list(p.get('images') or [])) if u]
        photos = list(dict.fromkeys(photos))
        if (old.get(p['id']) or {}).get('skip'):   # no side-on photo: the usual one is used
            made[p['id']] = {'skip': True}
            continue
        pick = (old.get(p['id']) or {}).get('pick')
        key = hashlib.sha1(('|'.join(photos) + str(pick)).encode()).hexdigest()[:8]
        name = f"{p['id'][:8]}-{key}.webp"
        if (old.get(p['id']) or {}).get('img', '').endswith(name) and os.path.exists(os.path.join(OUT, name)):
            made[p['id']] = old[p['id']]
            continue
        best = None
        for u in ([pick] if pick else photos):
            try:
                c = crop(cut_out(fetch(u), session))
            except Exception as e:
                print('  skip', u, e)
                continue
            if c is None:
                continue
            s = side_score(c)
            print('  ', p['name'], round(s, 2), u[-40:])
            if best is None or s > best[0]:
                best = (s, c, u)
        if not best:
            continue
        c = best[1]
        c.thumbnail((1200, 1200), Image.LANCZOS)
        c.save(os.path.join(OUT, name), 'WEBP', quality=86, method=6)
        small = c.copy(); small.thumbnail((560, 560), Image.LANCZOS)
        small.save(os.path.join(OUT, 'sm', name), 'WEBP', quality=80, method=6)
        g = depth.run(os.path.join(OUT, name))
        if g is not None:
            Image.fromarray(g, 'L').save(os.path.join(OUT, 'depth', name), 'WEBP', quality=90)
        made[p['id']] = {'img': '/cutouts/side/' + name, 'sm': '/cutouts/side/sm/' + name, 'depth': '/cutouts/side/depth/' + name, 'from': best[2]}
        if pick:
            made[p['id']]['pick'] = pick
        print('made', p['name'])
    keep = {v['img'].rsplit('/', 1)[1] for v in made.values() if 'img' in v}
    for folder in (OUT, os.path.join(OUT, 'depth'), os.path.join(OUT, 'sm')):
        for f in os.listdir(folder):
            if f.endswith('.webp') and f not in keep:
                os.remove(os.path.join(folder, f))
    with open(MANIFEST, 'w') as fh:
        json.dump(made, fh, indent=1)
        fh.write('\n')


if __name__ == '__main__':
    main()
