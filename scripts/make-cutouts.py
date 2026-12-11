"""Make cut-outs for product photos shot on a white background.

The All Toys page and the swipe view show each toy on a coloured backdrop. A
photo that already has a see-through background is used as it is. A photo on
white needs its background removed, and an AI model does that far better than
the browser can: it tells a pale floor shadow or reflection from white plastic.

Run it after main photos are added or changed, then commit and deploy:

    pip install "rembg[cpu]" pillow
    python3 scripts/make-cutouts.py

It writes public/cutouts/*.webp and src/shop/cutouts.json (photo URL ->
cut-out), and removes cut-outs whose photo is no longer used. A photo without
a cut-out still works: the browser makes a rougher one itself.
"""
import hashlib
import io
import json
import os
import urllib.parse
import urllib.request

from PIL import Image
from rembg import new_session, remove

SITE = 'https://bricksandjoy.com'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'cutouts')
MANIFEST = os.path.join(ROOT, 'src', 'shop', 'cutouts.json')


def post(path, body):
    req = urllib.request.Request(SITE + path, json.dumps(body).encode(), {'content-type': 'application/json'})
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def fetch(url):
    if url.startswith('/'):
        url = SITE + url
    elif 'bricksandjoy.com' not in url:
        url = SITE + '/api/shop/img?u=' + urllib.parse.quote(url, safe='')
    with urllib.request.urlopen(url) as r:
        return Image.open(io.BytesIO(r.read()))


def see_through(im):
    if im.mode not in ('RGBA', 'LA', 'P'):
        return False
    a = im.convert('RGBA').getchannel('A')
    w, h = a.size
    return all(a.getpixel(p) <= 8 for p in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)])


def main():
    res = post('/api/db/query', {'table': 'shop_products', 'op': 'select', 'columns': 'id,name,photo_url'})
    products = res.get('data', res)
    os.makedirs(OUT, exist_ok=True)
    session = new_session('isnet-general-use')
    old = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else {}
    made = {}
    for p in products:
        url = p.get('photo_url')
        if not url:
            continue
        name = f"{p['id'][:8]}-{hashlib.sha1(url.encode()).hexdigest()[:8]}.webp"
        if old.get(url) == '/cutouts/' + name and os.path.exists(os.path.join(OUT, name)):
            made[url] = old[url]
            continue
        try:
            im = fetch(url)
        except Exception as e:  # a missing photo shouldn't stop the rest
            print('skip', p['name'], e)
            continue
        if see_through(im):
            continue
        out = remove(im.convert('RGB'), session=session, post_process_mask=True)
        alpha = out.getchannel('A').point(lambda v: 0 if v < 24 else v)
        out.putalpha(alpha)
        box = alpha.getbbox()
        if not box:
            print('nothing found in', p['name'])
            continue
        w, h = out.size
        pad = int(max(box[2] - box[0], box[3] - box[1]) * 0.02)
        out = out.crop((max(0, box[0] - pad), max(0, box[1] - pad), min(w, box[2] + pad), min(h, box[3] + pad)))
        out.thumbnail((1600, 1600), Image.LANCZOS)
        out.save(os.path.join(OUT, name), 'WEBP', quality=88, method=6)
        made[url] = '/cutouts/' + name
        print('made', p['name'])
    keep = {v.rsplit('/', 1)[1] for v in made.values()}
    for f in os.listdir(OUT):
        if f.endswith('.webp') and f not in keep:
            os.remove(os.path.join(OUT, f))
            print('removed', f)
    with open(MANIFEST, 'w') as fh:
        json.dump(made, fh, indent=1)
        fh.write('\n')


if __name__ == '__main__':
    main()
