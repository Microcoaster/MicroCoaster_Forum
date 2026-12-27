"""Prépare les photos du forum : recadre, redimensionne, écrit AVIF + WebP et le manifeste.

Usage : python scripts/photos.py <dossier des originaux>
Les originaux viennent de microcoaster.com (voir public/img/photos/SOURCES.md).
"""
import json, os, sys
from PIL import Image

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'img', 'photos')
# nom: (fichier source, largeurs, recadrage relatif gauche/haut/droite/bas ou None)
PHOTOS = {
    'hero': ('train-incoming.webp', [800, 1400, 2200], None),
    'crest': ('train-crest.webp', [800, 1600], None),
    'closeup': ('train-closeup.webp', [640, 1200], None),
    'topview': ('train-topview.webp', [640, 1200], None),
    'topshot': ('train-topshot.webp', [640, 1200], None),
    'side': ('train-side.webp', [800, 1600], None),
    'banner': ('zephyr-banner.webp', [800, 1600], None),
    'bottom': ('train-bottom.webp', [800, 1600], None),
    'tall-side': ('zephyr-side.webp', [600, 1080], None),
    'tall-front': ('zephyr-front.webp', [600, 1080], None),
    'kit': ('kit-studio.webp', [800, 1600], None),
    'kit-square': ('kit-square.webp', [640, 1200], None),
    'expansion': ('expansion.webp', [800, 1400], None),
    'parts': ('parts.webp', [480, 960], None),
    'workshop': ('workshop.webp', [640, 1280], None),
    'lifthill': ('lifthill.png', [480, 960], None),
    'station': ('station.jpg', [480, 960], None),
    'sunset': ('sunset.png', [800, 1248], None),
    'founders': ('f-2530.jpg', [800, 1600], None),
    'founders-crest': ('f-33.jpg', [800, 1600], None),
    'tall-top': ('zephyr-topside.webp', [600, 1080], None),
    'w-overview': ('w-overview.jpg', [800, 1600], None),
    # Cartes hautes de l'accueil : recadrage en portrait depuis l'original,
    # pour ne jamais agrandir une image large.
    'gen-founders': ('f-2495.jpg', [640, 1280], (0.0, 0.11, 1.0, 1.0)),
    'gen-legacy': ('u-photo-top.jpg', [640, 1280], None),
    'gen-zephyr': ('zephyr-front.webp', [640, 1280], (0.0, 0.1, 1.0, 0.85)),
    # Le train dans d'autres robes, pour les bannières de profil.
    'side-ember': ('train-side.webp', [1200, 2400], None, 24),
    'topshot-crimson': ('train-topshot.webp', [1200, 2400], None, 352),
    'topview-violet': ('train-topview.webp', [1200, 2400], None, 262),
    'bottom-gold': ('train-bottom.webp', [1200, 2400], None, 44),
    'crest-blue': ('train-crest.webp', [1200, 2400], None, 214),
    'closeup-ember': ('train-closeup.webp', [1200, 2400], None, 24),
    'incoming-crimson': ('train-incoming.webp', [800, 1600], None, 352),
    'model': ('model-b.jpg', [800, 1600], None),
    # Photos de membres, reprises du Discord (crédits dans SOURCES.md).
    'c-themed': ('c-themed.webp', [800, 1600], (0.0, 0.08, 1.0, 0.86)),
    'c-build': ('c-build.webp', [800, 1600], None),
    'c-park': ('c-park.webp', [800, 1600], None),
    'c-lights': ('c-lights.webp', [800, 1600], None),
    'c-bench': ('c-bench.webp', [800, 1600], None),
    'c-window': ('c-window.webp', [800, 1600], None),
    # Visuels de l'équipe (salon interne du Discord, fournis par le propriétaire).
    'launch-tile': ('u-launch-dark.webp', [520, 800], (0.16, 0.20, 0.80, 1.0)),
    'switch': ('u-switch-a.webp', [1000, 2000], (0.0, 0.12, 1.0, 0.80)),
    'switch-b': ('u-switch-b.webp', [1000, 2000], None),
    'c-stage': ('c-stage.webp', [1000, 2000], None),
    't-pcb': ('t-pcb.png', [800, 1600], None),
    # Rendus et photos fournis par le propriétaire (26/12/2026).
    't-tracks': ('u-rails.webp', [1000, 2000], None),
    't-launch': ('u-launch.webp', [1000, 2000], None),
    'launch-dark': ('u-launch-dark.webp', [800, 1248], None),
    'launch-close': ('u-launch-close.webp', [1000, 2000], None),
    'coaster-orange': ('u-coaster-orange.webp', [1000, 2000], (0.0, 0.12, 1.0, 0.82)),
    'legacy-curve': ('u-photo-curve.jpg', [600, 1080], None),
    'legacy-loop': ('u-photo-loop.jpg', [600, 1080], None),
    'cover-purple': ('u-purple.webp', [1200, 2000], None),
    'cover-green': ('u-green.webp', [1200, 2000], None),
    'cover-pink': ('u-pink.webp', [1200, 2000], None),
    'cover-orange': ('u-orange.webp', [1376], None),
    'cover-blue': ('u-blue.webp', [1376], None),
    # Visuels boutique : on coupe le cartouche de légende en bas.
    'bridge': ('bridge.jpg', [480, 900], (0.05, 0.02, 0.83, 0.8)),
    'screws': ('screws.jpg', [480, 900], (0.12, 0.1, 0.88, 0.86)),
}
manifest = {}
def repaint(im, hue):
    """Remplace la robe menthe du train par une autre teinte (en degrés).

    Seuls les pixels dans la plage de teinte de la menthe sont touchés ; la
    luminosité est gardée, donc les reflets et les ombres restent ceux du rendu.
    """
    import numpy as np

    hsv = np.asarray(im.convert('HSV')).astype(np.float32)
    h, s = hsv[..., 0] * 360 / 255, hsv[..., 1]
    near = np.clip(1 - np.abs(h - 165) / 48, 0, 1)  # 1 au coeur de la menthe, 0 hors plage
    weight = np.clip(near * 3, 0, 1) * np.clip((s - 10) / 22, 0, 1)
    delta = ((hue - h + 180) % 360) - 180
    hsv[..., 0] = ((h + delta * weight) % 360) * 255 / 360
    hsv[..., 1] = np.clip(s * (1 + 1.25 * weight) + 26 * weight, 0, 255)
    hsv[..., 2] = hsv[..., 2] * (1 - 0.1 * weight)
    return Image.fromarray(hsv.astype('uint8'), 'HSV').convert('RGB')


for name, spec in PHOTOS.items():
    src, widths, crop = spec[:3]
    im = Image.open(os.path.join(SRC, src)).convert('RGB')
    if crop:
        w, h = im.size
        im = im.crop((int(w * crop[0]), int(h * crop[1]), int(w * crop[2]), int(h * crop[3])))
    if len(spec) > 3:
        im = repaint(im, spec[3])
    widths = [w for w in widths if w <= im.width] or [im.width]
    for w in widths:
        r = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
        r.save(os.path.join(OUT, f'{name}-{w}.avif'), quality=60, speed=4)
        r.save(os.path.join(OUT, f'{name}-{w}.webp'), quality=80, method=6)
    # Vignette carrée pour les lignes de forum.
    side = min(im.size)
    left, top = (im.width - side) // 2, (im.height - side) // 2
    t = im.crop((left, top, left + side, top + side)).resize((144, 144), Image.LANCZOS)
    t.save(os.path.join(OUT, f'{name}-t.avif'), quality=50, speed=4)
    t.save(os.path.join(OUT, f'{name}-t.webp'), quality=72, method=6)
    manifest[name] = {'w': im.width, 'h': im.height, 'widths': widths}
# Grain : une tuile de bruit, répétée en surimpression sur toute la page.
import random
random.seed(87)
grain = Image.new('LA', (160, 160))
grain.putdata([(random.randint(0, 255), random.randint(0, 34)) for _ in range(160 * 160)])
grain.save(os.path.join(OUT, '..', 'grain.png'), optimize=True)

with open(os.path.join(OUT, 'manifest.json'), 'w') as f:
    json.dump(manifest, f, indent=1)
print(len(manifest), 'photos')
