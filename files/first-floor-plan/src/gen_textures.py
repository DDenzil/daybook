# Procedural, seamless PBR textures (colour + normal). Periodic noise via FFT filtering.
import numpy as np, os, sys
from PIL import Image
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)
def pnoise(n, scale, aniso=(1, 1), power=2.0):
    """periodic fractal noise in [0,1]; scale ~ feature size in px"""
    w = rng.standard_normal((n, n))
    fy = np.fft.fftfreq(n)[:, None] * aniso[1]; fx = np.fft.fftfreq(n)[None, :] * aniso[0]
    f = np.sqrt(fx**2 + fy**2); f[0, 0] = 1
    amp = 1 / (f ** power) * np.exp(-(f * scale) ** 2 * 0) ; amp[f > 1 / max(scale, 1) * 4] *= 0.15
    r = np.real(np.fft.ifft2(np.fft.fft2(w) * amp))
    r -= r.min(); r /= r.max(); return r
def blur_noise(n, sigma, aniso=(1, 1)):
    w = rng.standard_normal((n, n))
    fy = np.fft.fftfreq(n)[:, None]; fx = np.fft.fftfreq(n)[None, :]
    g = np.exp(-2 * (np.pi * sigma) ** 2 * ((fx * aniso[0]) ** 2 + (fy * aniso[1]) ** 2))
    r = np.real(np.fft.ifft2(np.fft.fft2(w) * g)); r -= r.min(); r /= r.max(); return r
def normal_from_height(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    nz = np.ones_like(h); l = np.sqrt(dx**2 + dy**2 + 1)
    nrm = np.stack([-dx / l, dy / l, nz / l], -1)
    return ((nrm * 0.5 + 0.5) * 255).astype(np.uint8)
def save(name, col, h, strength, nsize=512):
    Image.fromarray(np.clip(col * 255, 0, 255).astype(np.uint8)).save(f'{OUT}/{name}_col.jpg', quality=86)
    hn = np.array(Image.fromarray((h * 255).astype(np.uint8)).resize((nsize, nsize), Image.BILINEAR)) / 255.0
    Image.fromarray(normal_from_height(hn, strength)).save(f'{OUT}/{name}_nrm.jpg', quality=90)
def mix(a, b, t): t = t[..., None]; return np.array(a) * (1 - t) + np.array(b) * t
N = 1024
yy, xx = np.mgrid[0:N, 0:N] / N
# 1. oak planks: texture = 4 ft x 4 ft, planks 6 in wide (8 rows), staggered lengths
grain = blur_noise(N, 1.2, (0.04, 1)); fine = blur_noise(N, .6, (0.02, 1)); knots = blur_noise(N, 18)
rows = 8; ph = np.floor(yy * rows); col = np.zeros((N, N, 3)); h = np.ones((N, N))
tint = rng.uniform(-.06, .06, (rows, 4))
for r in range(rows):
    m = ph == r; off = rng.uniform(0, 1)
    seg = np.floor(((xx + off) % 1) * 2)  # two boards per row
    t = tint[r, seg.astype(int)]
    g = 0.55 * grain + 0.45 * fine
    c = mix((0.58, 0.40, 0.24), (0.76, 0.58, 0.38), g) + t[..., None]
    c = c * (0.92 + 0.08 * knots[..., None])
    col[m] = c[m]
    edge = ((((xx + off) % 0.5) < 0.0025) | (((xx + off) % 0.5) > 0.4975))
    h[m & edge] = 0
h[(yy * rows % 1) < 0.006] = 0; col[(yy * rows % 1) < 0.004] *= 0.55
h = np.minimum(h, 0.6 + 0.4 * grain)
save('oak', col, h, 4)
# 2. porcelain marble tile 2 ft (one tile per texture) with grout
veins = pnoise(N, 64, power=2.2); v2 = blur_noise(N, 3)
marb = np.abs(np.sin((xx * 3 + yy * 2 + veins * 4) * np.pi))
v = np.clip(1 - marb ** 0.15, 0, 1) * 0.55 + 0.45 * (v2 > 0.72) * (v2 - 0.72) * 3
col = mix((0.93, 0.92, 0.90), (0.62, 0.60, 0.58), np.clip(v, 0, 1)) * (0.97 + 0.03 * blur_noise(N, 2)[..., None])
gr = (xx < 0.004) | (xx > 0.996) | (yy < 0.004) | (yy > 0.996)
col[gr] = (0.70, 0.68, 0.65); h = np.where(gr, 0.0, 1.0)
save('porcelain', col, h, 3)
# 3. small matte bath floor tile 1 ft texture = 4x4 tiles of 3 in
sp = blur_noise(N, 1.5); col = mix((0.80, 0.84, 0.85), (0.70, 0.75, 0.77), sp)
g4 = ((xx * 4) % 1 < 0.02) | ((yy * 4) % 1 < 0.02)
col[g4] = (0.55, 0.58, 0.58); h = np.where(g4, 0.0, 0.85 + 0.15 * sp)
save('bathtile', col, h, 3)
# 4. subway wall tile: texture 1 ft x 1 ft, tiles 3x6 in
row = np.floor(yy * 4); xo = (xx * 2 + (row % 2) * 0.5) % 1
gs = (xo < 0.012) | ((yy * 4) % 1 < 0.024)
col = np.ones((N, N, 3)) * (0.95, 0.94, 0.92); col = col * (0.98 + 0.02 * blur_noise(N, 4)[..., None]); col[gs] = (0.78, 0.77, 0.74)
h = np.where(gs, 0.0, 1.0); h = np.minimum(h, 0.0 + np.clip(np.minimum(np.minimum(xo, 1 - xo) * 40, 1), 0, 1))
save('subway', col, h, 4)
# 5. granite (speckled, dark)
s1 = rng.random((N, N)); s2 = blur_noise(N, .8); s3 = blur_noise(N, 6)
col = mix((0.17, 0.16, 0.16), (0.35, 0.33, 0.32), s2 * 0.6 + s3 * 0.4)
col[s1 > 0.985] = (0.75, 0.72, 0.68); col[(s1 < 0.02)] = (0.05, 0.05, 0.05)
save('granite', col, 0.98 + 0.02 * s2, 1)
# 6. teak veneer (furniture, doors) 2 ft x 2 ft
g = blur_noise(N, 1.0, (0.03, 1)); g2 = pnoise(N, 40, (0.05, 1), 2.4)
ring = np.sin((xx * 30 + g2 * 9) * np.pi) * 0.5 + 0.5
col = mix((0.40, 0.24, 0.13), (0.62, 0.40, 0.23), 0.5 * g + 0.5 * ring)
save('teak', col, 0.7 + 0.3 * g, 2)
# 7. light oak veneer
col = mix((0.72, 0.58, 0.40), (0.86, 0.74, 0.56), 0.5 * g + 0.5 * ring)
save('lightoak', col, 0.7 + 0.3 * g, 2)
# 8. fabric weave (1 ft = 96 threads)
t = 96; wx = np.sin(xx * t * 2 * np.pi); wy = np.sin(yy * t * 2 * np.pi)
chk = ((np.floor(xx * t) + np.floor(yy * t)) % 2)
hh = np.where(chk > 0, np.abs(wx), np.abs(wy)) * 0.6 + 0.4 * blur_noise(N, .7)
base = 0.85 + 0.15 * hh
col = np.stack([base] * 3, -1) * (1 + 0.04 * (blur_noise(N, 10)[..., None] - .5))
save('fabric', col, hh, 2.5)  # colour is tinted in the material
# 9. painted plaster (very subtle)
pl = blur_noise(N, 1.2) * 0.6 + blur_noise(N, 6) * 0.4
col = np.stack([0.96 + 0.04 * pl] * 3, -1)
save('plaster', col, pl, 1.2)
# 10. concrete
c1 = pnoise(N, 30, power=1.8); c2 = rng.random((N, N))
col = mix((0.55, 0.54, 0.52), (0.72, 0.71, 0.68), c1); col[c2 > 0.995] *= 0.6
save('concrete', col, c1 * 0.8 + 0.2 * (c2 < 0.995), 2)
# 11. turf (1 ft)
b1 = blur_noise(N, .5); b2 = blur_noise(N, 4)
col = mix((0.16, 0.36, 0.10), (0.38, 0.62, 0.20), b1 * 0.7 + b2 * 0.3)
save('turf', col, b1, 6)
# 12. rug (wool loop pile with border motif)
lp = blur_noise(N, .9); bd = ((np.minimum(np.minimum(xx, 1 - xx), np.minimum(yy, 1 - yy))) < 0.08)
col = mix((0.72, 0.64, 0.53), (0.62, 0.53, 0.43), lp); col[bd] = mix((0.42, 0.30, 0.22), (0.50, 0.37, 0.27), lp)[bd]
dm = (np.abs((xx * 6) % 1 - .5) + np.abs((yy * 6) % 1 - .5)) < 0.12
col[dm & ~bd] *= 0.85
save('rug', col, lp, 3)
# 13. kota/stone stair
s = blur_noise(N, 3) * 0.6 + blur_noise(N, .8) * 0.4
col = mix((0.62, 0.60, 0.52), (0.74, 0.72, 0.64), s)
save('stone', col, s, 1)
# 14. terracotta
s = blur_noise(N, 1) * 0.5 + blur_noise(N, 8) * 0.5
col = mix((0.62, 0.32, 0.19), (0.76, 0.43, 0.27), s); save('terracotta', col, s, 1.5)
# 15. brushed steel
s = blur_noise(N, .5, (0.01, 1)); col = np.stack([0.78 + 0.1 * s] * 3, -1); save('brushed', col, s, 1)
print(sorted(os.listdir(OUT)))
