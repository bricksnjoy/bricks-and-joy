"""Make the depth maps the 3D showroom uses to stand each toy up in relief.

For every ready cut-out (public/cutouts/*.webp, made by make-cutouts.py) the
Depth Anything V2 model guesses how near each part of the toy is. The result is
a small greyscale picture, white nearest, in public/cutouts/depth/, and its
address is added to src/shop/cutouts.json. Outside the toy's outline the depth
is carried on from the nearest edge, so the cut edge stays clean.

Run it after make-cutouts.py, then commit and deploy:

    pip install onnxruntime opencv-python-headless pillow numpy
    curl -L -o depth_anything_v2_vitb.onnx \
      https://github.com/fabio-sim/Depth-Anything-ONNX/releases/download/v2.0.0/depth_anything_v2_vitb.onnx
    python3 scripts/make-depth.py . depth_anything_v2_vitb.onnx
"""
import sys, glob, os, json
import numpy as np, cv2, onnxruntime as ort
from PIL import Image

sess = None
N = 518
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)

def load(model):
    global sess
    sess = ort.InferenceSession(model, providers=['CPUExecutionProvider'])


def run(path):
    im = Image.open(path).convert('RGBA')
    W, H = im.size
    rgba = np.asarray(im).astype(np.float32) / 255
    a = rgba[:, :, 3:4]
    # on a soft neutral background, like a studio shot
    rgb = rgba[:, :, :3] * a + 0.92 * (1 - a)
    s = N / max(W, H)
    w, h = max(1, round(W * s)), max(1, round(H * s))
    small = cv2.resize(rgb, (w, h), interpolation=cv2.INTER_AREA)
    x0, y0 = (N - w) // 2, (N - h) // 2
    canvas = np.full((N, N, 3), 0.92, np.float32)
    canvas[y0:y0 + h, x0:x0 + w] = small
    inp = ((canvas - MEAN) / STD).transpose(2, 0, 1)[None].astype(np.float32)
    d = sess.run(None, {sess.get_inputs()[0].name: inp})[0][0][y0:y0 + h, x0:x0 + w]

    # out at the map's size: 256 on the long side
    S = 256 / max(W, H)
    ow, oh = max(2, round(W * S)), max(2, round(H * S))
    d = cv2.resize(d, (ow, oh), interpolation=cv2.INTER_CUBIC)
    alpha = cv2.resize(a[:, :, 0], (ow, oh), interpolation=cv2.INTER_AREA)
    mask = alpha > 0.5
    if mask.sum() < 20:
        return None
    lo, hi = np.percentile(d[mask], 2), np.percentile(d[mask], 99.5)
    dn = np.clip((d - lo) / max(hi - lo, 1e-6), 0, 1)

    # round the edges off a little, as a solid object turns away from you there
    dist = cv2.distanceTransform(mask.astype(np.uint8), cv2.DIST_L2, 5)
    reach = max(3.0, 0.08 * max(ow, oh))
    edge = np.clip(dist / reach, 0, 1)
    edge = edge * edge * (3 - 2 * edge)
    dn = dn * (0.55 + 0.45 * edge)

    # carry the edge depth outward so the cut stays clean
    inv = (~mask).astype(np.uint8)
    _, labels = cv2.distanceTransformWithLabels(inv, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    ys, xs = np.where(mask)
    # labels index the zero pixels of inv (= the mask pixels) in scan order
    lut = np.zeros(labels.max() + 1, np.float32)
    zero_y, zero_x = np.where(inv == 0)
    lut[labels[zero_y, zero_x]] = dn[zero_y, zero_x]
    filled = np.where(mask, dn, lut[labels])
    filled = cv2.GaussianBlur(filled, (0, 0), 1.1)
    filled = np.where(mask, cv2.GaussianBlur(dn, (0, 0), 0.7), filled)
    return (np.clip(filled, 0, 1) * 255).astype(np.uint8)

def main():
    repo, model = sys.argv[1], sys.argv[2]
    out_dir = os.path.join(repo, 'public/cutouts/depth')
    os.makedirs(out_dir, exist_ok=True)
    load(model)
    files = sorted(glob.glob(os.path.join(repo, 'public/cutouts/*.webp')))
    made = {}
    for f in files:
        name = os.path.basename(f)
        g = run(f)
        if g is None:
            print('skip', name); continue
        Image.fromarray(g, 'L').save(os.path.join(out_dir, name), 'WEBP', quality=90)
        made[name] = True
        print('ok', name, g.shape)

    # record each map next to its cut-out
    cj = os.path.join(repo, 'src/shop/cutouts.json')
    data = json.load(open(cj))
    for k, v in data.items():
        name = os.path.basename(v['lg'])
        if name in made:
            v['depth'] = '/cutouts/depth/' + name
    with open(cj, 'w') as fh:
        json.dump(data, fh, indent=1)
        fh.write('\n')
    print('done', len(made))


if __name__ == '__main__':
    main()
