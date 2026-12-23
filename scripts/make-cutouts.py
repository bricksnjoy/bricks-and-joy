"""Make the toy pictures for the All Toys page and the swipe view, ready to show.

Each toy is shown on a coloured backdrop, cut out of its background and cropped
tight. Doing that in the browser meant downloading every full-size photo and
working through it pixel by pixel before anything appeared. This does it once,
here, and in two sizes:

  public/cutouts/sm/*.webp  small, for the row of toys on the All Toys page
  public/cutouts/*.webp     large and sharp, for when a toy is opened

A photo shot on white has its background removed by an AI model, which tells a
pale floor shadow or reflection from white plastic. A photo that already has a
see-through background is only cropped and resized. The toy's strongest colour
is worked out too, for its backdrop.

Run it after main photos are added or changed, then commit and deploy:

    pip install "rembg[cpu]" pillow
    python3 scripts/make-cutouts.py

Each toy's soft shadow is made here too, as a tiny picture of its own
(public/cutouts/sh/*.webp). A phone drawing that blur itself is slow, and an iPhone shows it
as a dark box first. To remake only the shadows: make-cutouts.py --shadows

It writes those pictures and src/shop/cutouts.json (photo URL -> small, large,
colour), and removes pictures whose photo is no longer used. A photo without
one still works: the browser makes a rougher one itself.
"""
import colorsys
import hashlib
import io
import json
import os
import sys
import urllib.parse
import urllib.request

from PIL import Image, ImageFilter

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


SMALL = 640    # the row: the middle toy shows at about this size on a big screen
LARGE = 1600   # opened


def crop_tight(im):
    """Crop to the toy (a hair of room for its shadow), as the shop always did."""
    alpha = im.getchannel('A')
    box = alpha.point(lambda v: 255 if v >= 8 else 0).getbbox()
    if not box:
        return None
    w, h = im.size
    pad = int(max(box[2] - box[0], box[3] - box[1]) * 0.02)
    return im.crop((max(0, box[0] - pad), max(0, box[1] - pad), min(w, box[2] + pad), min(h, box[3] + pad)))


def strongest_hue(im):
    """The toy's strongest colour (0-359), or None for black, white and grey toys.
    The same test the browser used, so backdrops keep their colours."""
    small = im.copy()
    small.thumbnail((400, 400))
    hues = [0.0] * 36
    for r, g, b, a in small.getdata():
        if a < 8:
            continue
        h, l, s_ = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
        if s_ > 0.25 and 0.12 < l < 0.85:
            hues[int(h * 360 // 10) % 36] += s_ * (1 - abs(l - 0.5))
    best, best_v = -1, 0
    for k in range(36):
        v = hues[k] + 0.5 * (hues[(k + 35) % 36] + hues[(k + 1) % 36])
        if v > best_v:
            best, best_v = k, v
    return best * 10 + 5 if best >= 0 and best_v > sum(hues) * 0.08 else None


def save(im, path, size, quality):
    out = im.copy()
    out.thumbnail((size, size), Image.LANCZOS)
    out.save(path, 'WEBP', quality=quality, method=6)


# The toy's soft shadow: its outline, a little lower and blurred, on a canvas
# twice its size so the blur has room. The page shows it at twice the toy's
# size, behind it (.toy-sh in src/shop/Showcase.js; shadowOf there does the same
# for a toy cut out in the browser).
def shadow_of(cut):
    w, h = cut.size
    k = 160 / max(w, h)
    tw, th = max(1, round(w * k)), max(1, round(h * k))
    a = Image.new('L', (tw * 2, th * 2), 0)
    a.paste(cut.getchannel('A').resize((tw, th), Image.LANCZOS), (tw // 2, th // 2 + 11))
    a = a.filter(ImageFilter.GaussianBlur(6.5))
    out = Image.new('RGBA', a.size, (0, 0, 0, 0))
    out.putalpha(a)
    return out


def shadows(made):
    folder = os.path.join(OUT, 'sh')
    os.makedirs(folder, exist_ok=True)
    for e in made.values():
        name = e['sm'].rsplit('/', 1)[1]
        cut = Image.open(os.path.join(OUT, 'sm', name)).convert('RGBA')
        shadow_of(cut).save(os.path.join(folder, name), 'WEBP', quality=1, alpha_quality=90, method=6)
        e['sh'] = '/cutouts/sh/' + name
    keep = {e['sh'].rsplit('/', 1)[1] for e in made.values()}
    for f in os.listdir(folder):
        if f not in keep:
            os.remove(os.path.join(folder, f))
    with open(MANIFEST, 'w') as fh:
        json.dump(made, fh, indent=1)
        fh.write('\n')


def main():
    res = post('/api/db/query', {'table': 'shop_products', 'op': 'select', 'columns': 'id,name,photo_url'})
    products = res.get('data', res)
    os.makedirs(os.path.join(OUT, 'sm'), exist_ok=True)
    from rembg import new_session, remove
    session = None
    old = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else {}
    made = {}
    for p in products:
        url = p.get('photo_url')
        if not url:
            continue
        name = f"{p['id'][:8]}-{hashlib.sha1(url.encode()).hexdigest()[:8]}.webp"
        lg, sm = os.path.join(OUT, name), os.path.join(OUT, 'sm', name)
        entry = {'sm': '/cutouts/sm/' + name, 'lg': '/cutouts/' + name}
        prev = old.get(url)
        if isinstance(prev, dict) and prev.get('lg') == entry['lg'] and os.path.exists(lg) and os.path.exists(sm):
            made[url] = prev
            continue
        if os.path.exists(lg):
            # made before (an AI cut-out from the old version): reuse it
            cut = Image.open(lg).convert('RGBA')
        else:
            try:
                im = fetch(url)
            except Exception as e:  # a missing photo shouldn't stop the rest
                print('skip', p['name'], e)
                continue
            if see_through(im):
                cut = im.convert('RGBA')
            else:
                session = session or new_session('isnet-general-use')
                cut = remove(im.convert('RGB'), session=session, post_process_mask=True)
                cut.putalpha(cut.getchannel('A').point(lambda v: 0 if v < 24 else v))
        cut = crop_tight(cut)
        if cut is None:
            print('nothing found in', p['name'])
            continue
        save(cut, lg, LARGE, 88)
        save(cut, sm, SMALL, 76)
        entry['hue'] = strongest_hue(cut)
        made[url] = entry
        print('made', p['name'], os.path.getsize(sm) // 1024, 'KB small,', os.path.getsize(lg) // 1024, 'KB large')
    for folder, key in ((OUT, 'lg'), (os.path.join(OUT, 'sm'), 'sm')):
        keep = {v[key].rsplit('/', 1)[1] for v in made.values()}
        for f in os.listdir(folder):
            if f.endswith('.webp') and f not in keep:
                os.remove(os.path.join(folder, f))
                print('removed', f)
    shadows(made)
    emails(made)


# Emails get a small PNG of each: Outlook shows no WebP. The server reads
# which picture goes with which photo from server/lib/emailCutouts.json.
def emails(made):
    folder = os.path.join(OUT, 'email')
    os.makedirs(folder, exist_ok=True)
    out = {}
    for url, e in made.items():
        name = e['sm'].rsplit('/', 1)[1].rsplit('.', 1)[0] + '.png'
        im = Image.open(os.path.join(OUT, 'sm', e['sm'].rsplit('/', 1)[1])).convert('RGBA')
        im.thumbnail((360, 360), Image.LANCZOS)
        im.quantize(colors=256, method=Image.FASTOCTREE).save(os.path.join(folder, name), optimize=True)
        out[url] = '/cutouts/email/' + name
    for f in os.listdir(folder):
        if f not in {v.rsplit('/', 1)[1] for v in out.values()}:
            os.remove(os.path.join(folder, f))
    with open(os.path.join(os.path.dirname(__file__), '..', 'server', 'lib', 'emailCutouts.json'), 'w') as fh:
        json.dump(out, fh, indent=1)
        fh.write('\n')


if __name__ == '__main__':
    if '--shadows' in sys.argv:
        shadows(json.load(open(MANIFEST)))
    else:
        main()
