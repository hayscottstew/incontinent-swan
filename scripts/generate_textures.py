"""
Generates the painting-styled textures used by the campus.

Every texture is procedural (no downloaded images), so there are no licensing
concerns. Textures tile seamlessly because the noise is built in the frequency
domain with numpy's FFT, which is periodic by construction.

Usage:  python scripts/generate_textures.py
Output: assets/textures/*.png
Needs:  numpy, Pillow
"""
import os
import numpy as np
from PIL import Image, ImageDraw

SIZE = 512
OUT_DIR = os.path.join(os.path.dirname(__file__), '..', 'assets', 'textures')


def hex_rgb(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255.0


def periodic_noise(seed, beta=2.0, angle_deg=0.0, stretch=1.0, size=SIZE):
    """Tileable fractal noise in [0,1]. stretch > 1 makes streaks along angle_deg."""
    rng = np.random.default_rng(seed)
    white = rng.standard_normal((size, size))
    fy = np.fft.fftfreq(size)[:, None]
    fx = np.fft.fftfreq(size)[None, :]
    a = np.radians(angle_deg)
    along = fx * np.cos(a) + fy * np.sin(a)      # frequency along the streak
    across = -fx * np.sin(a) + fy * np.cos(a)    # frequency across the streak
    f = np.sqrt((along * stretch) ** 2 + across ** 2)
    f[0, 0] = 1.0
    spectrum = np.fft.fft2(white) / f ** (beta / 2.0)
    spectrum[0, 0] = 0.0
    n = np.real(np.fft.ifft2(spectrum))
    return (n - n.min()) / (n.max() - n.min())


def relief_shading(height, strength=2.0):
    """Fake impasto lighting: light from the upper left hitting a height field."""
    gx = np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)
    gy = np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)
    shade = 1.0 - strength * (gx * 0.7 + gy * 0.7)
    return np.clip(shade, 0.75, 1.25)


def mix(a, b, t):
    t = t[..., None] if np.ndim(t) == 2 else t
    return a * (1.0 - t) + b * t


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def save(rgb, name):
    """Color textures are saved as JPEG to keep the download small."""
    data = (np.clip(rgb, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
    path = os.path.join(OUT_DIR, name + '.jpg')
    Image.fromarray(data, 'RGB').save(path, quality=88)
    print('wrote', os.path.relpath(path))


def save_gloss(gloss, name):
    """Gloss masks are flat shapes, so PNG compresses them to almost nothing."""
    data = (np.clip(gloss, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
    path = os.path.join(OUT_DIR, name + '_gloss.png')
    Image.fromarray(data, 'L').save(path, optimize=True)
    print('wrote', os.path.relpath(path))


# ---------------------------------------------------------------- ground layers

def make_ground_orange():
    """The painting's salmon-orange ground with gold palette-knife streaks."""
    base = periodic_noise(1, beta=3.0)
    streaks = periodic_noise(2, beta=2.2, angle_deg=-18, stretch=7.0)
    gold_area = periodic_noise(3, beta=3.5)
    crackle = periodic_noise(4, beta=1.4)

    rgb = mix(hex_rgb('#D9654C'), hex_rgb('#EE8E6E'), base)
    rgb = mix(rgb, hex_rgb('#F29A78'), smoothstep(0.55, 0.8, streaks) * 0.6)
    gold = smoothstep(0.58, 0.72, streaks) * smoothstep(0.40, 0.65, gold_area)
    rgb = mix(rgb, hex_rgb('#C99A42'), gold * 0.9)
    rgb *= (1.0 - 0.18 * smoothstep(0.80, 0.95, crackle))[..., None]
    rgb *= relief_shading(streaks * 0.9 + crackle * 0.3, 3.0)[..., None]
    save(rgb, 'ground_orange')


def make_path_cream():
    """Cream walkways with a crackled plaster look (the painting's cream wedge)."""
    base = periodic_noise(11, beta=2.6)
    streaks = periodic_noise(12, beta=2.0, angle_deg=30, stretch=5.0)
    crack = periodic_noise(13, beta=1.2)
    rgb = mix(hex_rgb('#D9CDB3'), hex_rgb('#EEE6D3'), base)
    rgb = mix(rgb, hex_rgb('#C9B48E'), smoothstep(0.7, 0.9, streaks) * 0.35)
    rgb *= (1.0 - 0.22 * smoothstep(0.82, 0.95, crack))[..., None]
    rgb *= relief_shading(streaks * 0.6 + crack * 0.4, 2.5)[..., None]
    save(rgb, 'path_cream')


def make_grass():
    """Lawns: dark painterly greens with short brush strokes."""
    base = periodic_noise(21, beta=2.8)
    strokes = periodic_noise(22, beta=1.8, angle_deg=70, stretch=4.0)
    rgb = mix(hex_rgb('#2E5E37'), hex_rgb('#4E7E45'), base)
    rgb = mix(rgb, hex_rgb('#6C9150'), smoothstep(0.65, 0.85, strokes) * 0.5)
    rgb = mix(rgb, hex_rgb('#1E4A2E'), smoothstep(0.25, 0.05, strokes) * 0.5)
    rgb *= relief_shading(strokes, 2.0)[..., None]
    save(rgb, 'grass')


def make_road():
    """Roads in the painting's slate blue-gray."""
    base = periodic_noise(31, beta=2.4)
    fine = periodic_noise(32, beta=0.6)
    streaks = periodic_noise(33, beta=2.0, angle_deg=0, stretch=6.0)
    rgb = mix(hex_rgb('#6C7486'), hex_rgb('#868EA0'), base)
    rgb = mix(rgb, hex_rgb('#9AA2B2'), smoothstep(0.7, 0.9, streaks) * 0.4)
    rgb *= (0.92 + 0.16 * fine)[..., None]
    save(rgb, 'road')


def make_roof():
    """Flat roofs: UNM's are mostly pale membrane roofing (see the City's aerial photos)."""
    base = periodic_noise(41, beta=2.2)
    grit = periodic_noise(42, beta=0.3)
    rgb = mix(hex_rgb('#BDB4A4'), hex_rgb('#D8D0C1'), base)
    rgb *= (0.85 + 0.3 * grit)[..., None]
    save(rgb, 'roof')


def make_foliage():
    """Tree canopies: blobby dark greens like the painting's tree line."""
    base = periodic_noise(51, beta=2.6)
    dabs = periodic_noise(52, beta=1.6)
    rgb = mix(hex_rgb('#0F3D2A'), hex_rgb('#2A7040'), base)
    rgb = mix(rgb, hex_rgb('#4E9150'), smoothstep(0.68, 0.85, dabs) * 0.7)
    rgb = mix(rgb, hex_rgb('#0A2A1E'), smoothstep(0.3, 0.1, dabs) * 0.6)
    rgb *= relief_shading(dabs, 2.5)[..., None]
    save(rgb, 'foliage')


# ---------------------------------------------------------------- building walls
# One tile = WALL_TILE_M wide and one floor (FLOOR_M) tall. The alpha channel is
# a gloss mask (1 = glass) used for specular highlights in the building shader.

WALL_TILE_M = 8.0
FLOOR_M = 4.2


def wall_base(seed, light, dark):
    base = periodic_noise(seed, beta=2.8)
    strokes = periodic_noise(seed + 1, beta=1.8, angle_deg=80, stretch=3.0)
    rgb = mix(hex_rgb(dark), hex_rgb(light), base * 0.7 + strokes * 0.3)
    rgb *= relief_shading(strokes, 1.5)[..., None]
    return rgb


def meters_to_px(x0, y0, x1, y1):
    """Wall-space meters (x along wall, y up from floor) to image pixels."""
    sx = SIZE / WALL_TILE_M
    sy = SIZE / FLOOR_M
    return (int(x0 * sx), int(SIZE - y1 * sy), int(x1 * sx), int(SIZE - y0 * sy))


def draw_windows(rgb, gloss, windows, frame_hex, glass_hex, frame_m=0.12):
    img = Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8), 'RGB')
    mask = Image.fromarray((gloss * 255).astype(np.uint8), 'L')
    d = ImageDraw.Draw(img)
    dm = ImageDraw.Draw(mask)
    frame = tuple(int(c * 255) for c in hex_rgb(frame_hex))
    glass = tuple(int(c * 255) for c in hex_rgb(glass_hex))
    for (x0, y0, x1, y1) in windows:
        d.rectangle(meters_to_px(x0 - frame_m, y0 - frame_m, x1 + frame_m, y1 + frame_m), fill=frame)
        d.rectangle(meters_to_px(x0, y0, x1, y1), fill=glass)
        dm.rectangle(meters_to_px(x0, y0, x1, y1), fill=255)
        # a lighter pane divider so windows read at a distance
        mx = (x0 + x1) / 2.0
        d.rectangle(meters_to_px(mx - 0.04, y0, mx + 0.04, y1), fill=frame)
    rgb = np.asarray(img).astype(np.float32) / 255.0
    gloss = np.asarray(mask).astype(np.float32) / 255.0
    # subtle painterly variation inside the glass
    shimmer = periodic_noise(99, beta=2.0, angle_deg=45, stretch=3.0)
    rgb = rgb * (1.0 + (gloss * (shimmer - 0.5) * 0.35))[..., None]
    return rgb, gloss


def make_walls():
    layers = []

    # 0: Pueblo Revival stucco (most of UNM): adobe tan, deep-set dark wood window frames
    rgb = wall_base(61, '#DEBC93', '#BF9872')
    rgb, gloss = draw_windows(rgb, np.zeros((SIZE, SIZE), np.float32),
                              [(1.3, 1.1, 2.5, 2.8), (5.3, 1.1, 6.5, 2.8)], '#4E3324', '#33414F')
    floor_line = meters_to_px(0, 0.0, WALL_TILE_M, 0.12)
    rgb[floor_line[1]:floor_line[3], :] *= 0.88
    layers.append(('pueblo', rgb, gloss))

    # 1: Modern (Centennial, SMLC, Dane Smith...): cream stucco with ribbon glazing
    rgb = wall_base(71, '#EEE4CF', '#D3C3A4')
    band = meters_to_px(0, 0.25, WALL_TILE_M, 0.55)
    rgb[band[1]:band[3], :] = rgb[band[1]:band[3], :] * 0.6 + hex_rgb('#C66E52') * 0.4
    rgb, gloss = draw_windows(rgb, np.zeros((SIZE, SIZE), np.float32),
                              [(0.4, 1.0, 3.8, 3.3), (4.2, 1.0, 7.6, 3.3)], '#5B6470', '#425A73', 0.08)
    layers.append(('modern', rgb, gloss))

    # 2: Alumni Memorial Chapel: mission-style earth-tone stucco, narrow tall windows
    rgb = wall_base(81, '#E2C29C', '#C3A07A')
    rgb, gloss = draw_windows(rgb, np.zeros((SIZE, SIZE), np.float32),
                              [(3.6, 1.2, 4.4, 3.4)], '#5A3B2A', '#4A3F5C')
    layers.append(('chapel', rgb, gloss))

    # 3: Brick / industrial (Ford Utilities, Chilled Water Plant)
    rgb = wall_base(91, '#A9654B', '#8A4C38')
    yy, xx = np.mgrid[0:SIZE, 0:SIZE]
    course = SIZE // 24
    brick_w = SIZE // 10
    row = yy // course
    offset = (row % 2) * (brick_w // 2)
    mortar = ((yy % course) < 2) | (((xx + offset) % brick_w) < 2)
    rgb[mortar] = rgb[mortar] * 0.5 + hex_rgb('#C9B9A2') * 0.5
    rgb, gloss = draw_windows(rgb, np.zeros((SIZE, SIZE), np.float32),
                              [(1.0, 2.6, 3.0, 3.6), (5.0, 2.6, 7.0, 3.6)], '#4D3A30', '#33404F')
    layers.append(('brick', rgb, gloss))

    # 4: Parking garage / plain concrete with an open slot
    rgb = wall_base(101, '#C4BFB5', '#A39E94')
    slot = meters_to_px(0, 1.1, WALL_TILE_M, 3.3)
    rgb[slot[1]:slot[3], :] = rgb[slot[1]:slot[3], :] * 0.25
    layers.append(('garage', rgb, np.zeros((SIZE, SIZE), np.float32)))

    # 5: Houses and small buildings
    rgb = wall_base(111, '#E3CFAD', '#C6AE88')
    rgb, gloss = draw_windows(rgb, np.zeros((SIZE, SIZE), np.float32),
                              [(2.8, 1.0, 4.4, 2.4)], '#7A5A44', '#3A4658')
    layers.append(('house', rgb, gloss))

    for i, (name, rgb, gloss) in enumerate(layers):
        save(rgb, 'wall_%d_%s' % (i, name))
        save_gloss(0.15 + 0.85 * gloss, 'wall_%d_%s' % (i, name))


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    make_ground_orange()
    make_path_cream()
    make_grass()
    make_road()
    make_roof()
    make_foliage()
    make_walls()


if __name__ == '__main__':
    main()
