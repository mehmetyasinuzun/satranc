// Sahne plakalarinin cizim motoru: kapali yuzeylerden (SDF) sahne kurar, isik ve golgeyi hesaplar, sonucu murekkeple
// "cizer". Uc kat: lavi (yumusak ton), forma sarilan gravur taramasi, degisken kalinlikta kontur.
// Yalniz cizim uretirken calisir; siteye giden sey WebP plakalardir (tools/art/README.md).
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <string>
#include <thread>
#include <atomic>
#include <vector>
using std::max; using std::min; using std::abs;
struct V { float x = 0, y = 0, z = 0; };
static inline V operator+(V a, V b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static inline V operator-(V a, V b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static inline V operator*(V a, float s) { return {a.x * s, a.y * s, a.z * s}; }
static inline V mul(V a, V b) { return {a.x * b.x, a.y * b.y, a.z * b.z}; }
static inline float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V cross(V a, V b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static inline float len(V a) { return sqrtf(dot(a, a)); }
static inline float len2(float a, float b) { return sqrtf(a * a + b * b); }
static inline V norm(V a) { float l = len(a); return l > 0 ? a * (1 / l) : a; }
static inline float cl(float x, float a = 0, float b = 1) { return x < a ? a : x > b ? b : x; }
static inline float mix(float a, float b, float t) { return a + (b - a) * t; }
static inline V mix(V a, V b, float t) { return a + (b - a) * t; }
static inline float ss(float a, float b, float x) { x = cl((x - a) / (b - a)); return x * x * (3 - 2 * x); }
static inline float fr(float x) { return x - floorf(x); }
static const float PI = 3.14159265f;

// ---------------------------------------------------------------- gurultu
static inline float hash(int x, int y, int z) { uint32_t h = (uint32_t)x * 374761393u + (uint32_t)y * 668265263u + (uint32_t)z * 2147483647u; h = (h ^ (h >> 13)) * 1274126177u; return ((h ^ (h >> 16)) & 0xffffff) / 16777216.f; }
static inline float noise(V p) {
  int x = (int)floorf(p.x), y = (int)floorf(p.y), z = (int)floorf(p.z); float a = p.x - x, b = p.y - y, c = p.z - z;
  a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); c = c * c * (3 - 2 * c);
  auto L = [&](int k) { return mix(mix(hash(x, y, z + k), hash(x + 1, y, z + k), a), mix(hash(x, y + 1, z + k), hash(x + 1, y + 1, z + k), a), b); };
  return mix(L(0), L(1), c);
}
static inline float fbm(V p, int n = 4) { float s = 0, a = .5f; for (int i = 0; i < n; i++) { s += a * noise(p); p = p * 2.03f + V{17, 31, 11}; a *= .5f; } return s; }

// ---------------------------------------------------------------- bicimler
static inline V rotY(V p, float a) { float c = cosf(a), s = sinf(a); return {c * p.x - s * p.z, p.y, s * p.x + c * p.z}; }
static inline V rotX(V p, float a) { float c = cosf(a), s = sinf(a); return {p.x, c * p.y - s * p.z, s * p.y + c * p.z}; }
static inline V rotZ(V p, float a) { float c = cosf(a), s = sinf(a); return {c * p.x - s * p.y, s * p.x + c * p.y, p.z}; }
static inline float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.f) / k; return min(a, b) - h * h * k * .25f; }
static inline float smax(float a, float b, float k) { return -smin(-a, -b, k); }
static inline float sphere(V p, float r) { return len(p) - r; }
static inline float ell(V p, V r) { float k0 = len({p.x / r.x, p.y / r.y, p.z / r.z}), k1 = len({p.x / (r.x * r.x), p.y / (r.y * r.y), p.z / (r.z * r.z)}); return k1 < 1e-6f ? -min(r.x, min(r.y, r.z)) : k0 * (k0 - 1) / k1; }
static inline float box(V p, V b, float r = 0) { V q{abs(p.x) - b.x + r, abs(p.y) - b.y + r, abs(p.z) - b.z + r}; return len({max(q.x, 0.f), max(q.y, 0.f), max(q.z, 0.f)}) + min(max(q.x, max(q.y, q.z)), 0.f) - r; }
static inline float cap(V p, V a, V b, float r1, float r2) { V pa = p - a, ba = b - a; float h = cl(dot(pa, ba) / dot(ba, ba)); return len(pa - ba * h) - mix(r1, r2, h); }
static inline float cap(V p, V a, V b, float r) { return cap(p, a, b, r, r); }
/** y ekseninde silindir. */
static inline float cyl(V p, float r, float h, float rd = 0) { float dx = len2(p.x, p.z) - r + rd, dy = abs(p.y) - h + rd; return min(max(dx, dy), 0.f) + len2(max(dx, 0.f), max(dy, 0.f)) - rd; }
/** y ekseninde kesik koni: altta r1, ustte r2. */
static inline float cone(V p, float h, float r1, float r2) { float q = len2(p.x, p.z); float k1x = r2, k1y = h, k2x = r2 - r1, k2y = 2 * h; float cax = q - min(q, p.y < 0 ? r1 : r2), cay = abs(p.y) - h; float t = cl(((k1x - q) * k2x + (k1y - p.y) * k2y) / (k2x * k2x + k2y * k2y)); float cbx = q - k1x + k2x * t, cby = p.y - k1y + k2y * t; float s = (cbx < 0 && cay < 0) ? -1.f : 1.f; return s * sqrtf(min(cax * cax + cay * cay, cbx * cbx + cby * cby)); }
static inline float tor(V p, float R, float r) { return len2(len2(p.x, p.z) - R, p.y) - r; }

struct H { float d = 1e9f; int m = 0; void add(float e, int k) { if (e < d) { d = e; m = k; } } void u(H o) { if (o.d < d) *this = o; } };
/** Sinir kuresi: uzaktayken ayrintiya girilmez. true donerse ic hesaplanir. */
static inline bool nearby(H& h, V p, V c, float r, float pad = .25f) { float b = len(p - c) - r; if (b > h.d) return false; if (b > pad) { if (b < h.d) { h.d = b; } return false; } return true; }

// ---------------------------------------------------------------- sahne
struct Mat { float alb = .5f; V h1{.3f, 1, .25f}; V h2{1, .55f, .3f}; float emN = 0, emA = 0; float spec = 0; float refl = 0; float line = 1; };
struct Light { V p; V to; float cin = -2, cout = -3; float N = 0, A = 0; float soft = .03f; bool dir = false; float vol = 0; bool shadow = true; };
struct Surf { float alb; float emN, emA; V n; };
struct Scene {
  std::string key; V eye{0, 1.6f, 6}, at{0, 1.2f, 0}; float fov = 32, roll = 0;
  std::function<H(V)> map; std::vector<Mat> mats; std::vector<Light> L;
  /** Dokuyla degisen yuzey (tugla, pencere, konteyner): malzeme, nokta, normal. */
  std::function<void(int, V, Surf&)> tex;
  /** Gokyuzu: yon -> {notr, amber}. */
  std::function<void(V, float&, float&)> sky;
  float amb = .05f, fogN = .03f, fogD = 60, expo = 1.5f, tmax = 200; float ao = 1;
  float S = 7;  // tarama araligi (iki kat cozunurlukte piksel)
};
struct Px { V p, n; float t = 1e9f; int m = -1; float N = 0, A = 0; V rd; };

struct Renderer {
  Scene& s; int W, Hh; V f, r, u; float k;
  Renderer(Scene& sc, int w, int h) : s(sc), W(w), Hh(h) { f = norm(s.at - s.eye); r = norm(cross(f, {sinf(s.roll), cosf(s.roll), 0})); u = cross(r, f); k = tanf(s.fov * PI / 360); }
  V ray(float x, float y) const { float a = (2 * (x + .5f) / W - 1) * k * W / Hh, b = (1 - 2 * (y + .5f) / Hh) * k; return norm(f + r * a + u * b); }
  bool march(V o, V d, float& t, int& m, float tm, int n = 220) const { for (int i = 0; i < n && t < tm; i++) { H h = s.map(o + d * t); if (h.d < .0005f * t + .0002f) { m = h.m; return true; } t += h.d * .8f; } return false; }
  V normal(V p, float t) const { float e = .0007f * max(t, .6f); V n{0, 0, 0}; const V k4[4] = {{1, -1, -1}, {-1, -1, 1}, {-1, 1, -1}, {1, 1, 1}}; for (V q : k4) n = n + q * s.map(p + q * e).d; return norm(n); }
  float shadow(V o, V d, float tm, float soft) const { float res = 1, t = .012f; for (int i = 0; i < 90 && t < tm; i++) { float h = s.map(o + d * t).d; if (h < .0004f) return 0; res = min(res, h / (soft * t)); t += cl(h * .85f, .006f, 3.f); if (res < .01f) return 0; } return ss(0, 1, res); }
  float occl(V p, V n, float sc) const { float o = 0, a = 1; for (int i = 1; i <= 5; i++) { float h = .035f * i * i * sc * .35f + .01f; o += (h - s.map(p + n * h).d) * a / (.06f * sc + h); a *= .8f; } return cl(1 - o * .55f); }
  /** Bir noktaya isigin gelisi: yon, uzaklik, kaynak siddeti. */
  float reach(const Light& l, V p, V& d, float& dist) const { if (l.dir) { d = norm(l.p); dist = 80; return 1; } V q = l.p - p; dist = len(q); d = q * (1 / dist); float a = 1 / (1 + dist * dist); if (l.cin > -1.5f) a *= ss(l.cout, l.cin, dot(d * -1, norm(l.to - l.p))); return a; }
  void shade(V p, V n, V rd, float t, int m, float& N, float& A, int depth) const {
    const Mat& M = s.mats[m]; Surf sf{M.alb, M.emN, M.emA, n}; if (s.tex) s.tex(m, p, sf); n = norm(sf.n);
    float ao = s.ao > 0 ? occl(p, n, s.ao * cl(t * .25f, .5f, 4.f)) : 1; N = s.amb * sf.alb * ao * (.65f + .35f * n.y); A = 0;
    for (const Light& l : s.L) { V d; float dist; float a = reach(l, p, d, dist); float nl = dot(n, d); if (a * (l.N + l.A) < 1e-4f || nl <= 0) continue; if (l.shadow) a *= shadow(p + n * (.0015f * max(t, 1.f)), d, dist - .02f, l.soft); if (a <= 0) continue;
      float sp = M.spec > 0 ? M.spec * powf(max(0.f, dot(n, norm(d - rd))), 40) * 4 : 0; float q = a * (nl * sf.alb + sp); N += (l.N + l.A * .5f) * q; A += l.A * .5f * q; }  // sicak isik yuzeyde cogu krem, kaynaga yakin amber
    N += sf.emN; A += sf.emA;
    if (M.refl > 0 && depth < 1) { V rr = norm(rd - n * (2 * dot(rd, n))); float t2 = .03f; int m2 = 0; float n2 = 0, a2 = 0; if (march(p + n * .004f, rr, t2, m2, s.tmax, 120)) { V q = p + rr * t2; shade(q, normal(q, t + t2), rr, t + t2, m2, n2, a2, depth + 1); } else if (s.sky) s.sky(rr, n2, a2); float fz = M.refl * (.25f + .75f * powf(1 - max(0.f, -dot(rd, n)), 3)); N += n2 * fz; A += a2 * fz; }
    float fg = 1 - expf(-t / s.fogD); N = mix(N, s.fogN, fg); A *= 1 - fg;
  }
  std::vector<Px> run() const {
    std::vector<Px> b((size_t)W * Hh); std::atomic<int> row{0}; std::vector<std::thread> th; int nt = max(1u, std::thread::hardware_concurrency());
    for (int q = 0; q < nt; q++) th.emplace_back([&] { for (int y; (y = row++) < Hh;) for (int x = 0; x < W; x++) { Px& c = b[(size_t)y * W + x]; c.rd = ray(x, y); float t = .05f; int m; if (march(s.eye, c.rd, t, m, s.tmax)) { c.t = t; c.m = m; c.p = s.eye + c.rd * t; c.n = normal(c.p, t); shade(c.p, c.n, c.rd, t, m, c.N, c.A, 0); } else if (s.sky) s.sky(c.rd, c.N, c.A); } });
    for (auto& t : th) t.join(); th.clear();
    bool any = false; for (auto& l : s.L) any |= l.vol > 0; if (!any) return b;
    const int D = 4; int w = W / D + 2, h = Hh / D + 2; std::vector<float> vn(w * h), va(w * h); row = 0;
    for (int q = 0; q < nt; q++) th.emplace_back([&] { for (int y; (y = row++) < h;) for (int x = 0; x < w; x++) { const Px& c = b[(size_t)min(y * D, Hh - 1) * W + min(x * D, W - 1)]; float T = min(c.t, 40.f); const int n = 36; float j = hash(x, y, 7); float sn = 0, sa = 0;
        for (const Light& l : s.L) if (l.vol > 0) { float span = l.dir ? T : min(T, len(l.p - s.eye) + 9); for (int i = 0; i < n; i++) { float t = (i + j) / n * span; V p = s.eye + c.rd * t; V d; float ds; float a = reach(l, p, d, ds); if (a < 1e-4f) continue; if (l.shadow) a *= shadow(p, d, ds - .05f, .08f); a *= (.7f + .6f * fbm(p * 1.3f, 3)) * l.vol * .42f * span / n; sn += a * l.N; sa += a * l.A; } } vn[y * w + x] = sn; va[y * w + x] = sa; } });
    for (auto& t : th) t.join();
    for (int pass = 0; pass < 2; pass++) for (auto* v : {&vn, &va}) { auto o = *v; for (int y = 1; y < h - 1; y++) for (int x = 1; x < w - 1; x++) { float q = 0; for (int j = -1; j < 2; j++) for (int i = -1; i < 2; i++) q += o[(y + j) * w + x + i] * (i ? 1 : 2) * (j ? 1 : 2); (*v)[y * w + x] = q / 16; } }
    for (int y = 0; y < Hh; y++) for (int x = 0; x < W; x++) { float fx = (float)x / D, fy = (float)y / D; int i = (int)fx, j = (int)fy; fx -= i; fy -= j; auto S = [&](std::vector<float>& v) { return mix(mix(v[j * w + i], v[j * w + i + 1], fx), mix(v[(j + 1) * w + i], v[(j + 1) * w + i + 1], fx), fy); }; b[(size_t)y * W + x].N += S(vn); b[(size_t)y * W + x].A += S(va); }
    return b;
  }

  // -------------------------------------------------------------- murekkep
  /** Bir kesit ailesinin tarama cizgisi: aralik perspektifle bozulmaz, cizgi ton koyulastikca kalinlasir. */
  float hatch(const Px& c, V h, float D, int x, int y, float S) const {
    float uu, gx, gy;
    if (c.m >= 0) { V dx = ray(x + 1, y), dy = ray(x, y + 1); float q = dot(c.p - s.eye, c.n); auto pr = [&](V d) { float z = dot(d, c.n); return s.eye + d * (abs(z) < .02f ? c.t : q / z); }; gx = dot(pr(dx) - c.p, h); gy = dot(pr(dy) - c.p, h); uu = dot(c.p, h); }
    else { float X = (float)x / Hh, Y = (float)y / Hh; uu = Y * 1.f + .035f * sinf(X * 5 + h.x * 3) + X * h.x * .25f; gx = h.x * .25f / Hh; gy = 1.f / Hh; }
    float gl = max(len2(gx, gy), 1e-7f); float wob = (noise({x * .018f, y * .018f, 3}) - .5f) * 1.1f + (noise({x * .09f, y * .09f, 9}) - .5f) * .28f; uu += wob * gl * S;
    float l = log2f(1 / (gl * S)); float k = floorf(l), f = l - k; float fq = exp2f(k); float c0 = uu * fq; float sp = 1 / (gl * fq); float d0 = abs(c0 - roundf(c0)) * sp, d1 = abs(c0 - .5f - roundf(c0 - .5f)) * sp; float ff = ss(.1f, .9f, f);
    float wv = .8f + .4f * noise({x * .05f, y * .05f, 21}); float w0 = D * sp / (2 * (1 + ff)) * wv, w1 = w0 * ff; return max(1 - ss(w0 - .8f, w0 + .8f, d0), 1 - ss(w1 - .8f, w1 + .8f, d1)) * ss(0, .06f, D);
  }
  void ink(std::vector<Px>& b, std::vector<uint8_t>& out) const {
    out.resize((size_t)W * Hh * 3); std::vector<float> tone((size_t)W * Hh), lin((size_t)W * Hh);
    for (size_t i = 0; i < b.size(); i++) { float v = (b[i].N + b[i].A) * s.expo; tone[i] = powf(1 - expf(-v), .62f); }
    std::atomic<int> row{0}; std::vector<std::thread> th; int nt = max(1u, std::thread::hardware_concurrency());
    // kontur: derinlik, yon ve malzeme sinirlari; firca baskisi gibi kalinlasip incelir
    for (int q = 0; q < nt; q++) th.emplace_back([&] { for (int y; (y = row++) < Hh;) for (int x = 0; x < W; x++) { const Px& c = b[(size_t)y * W + x]; float w = 1.1f + 2.6f * noise({x * .012f, y * .012f, 40}) * noise({x * .03f, y * .03f, 41}) + .5f; float e = 0; float wl = c.m >= 0 ? s.mats[c.m].line : 1;
        for (int i = 0; i < 12; i++) { float a = i * PI / 6; int X = (int)lroundf(x + cosf(a) * w), Y = (int)lroundf(y + sinf(a) * w); if (X < 0 || Y < 0 || X >= W || Y >= Hh) continue; const Px& o = b[(size_t)Y * W + X]; if (c.m < 0 && o.m < 0) continue; if (c.m < 0 || o.m < 0) { if (c.m >= 0) e = max(e, 1.f); continue; }
          float pd = abs(dot(c.n, o.p - c.p)); if (pd > .018f * c.t + .012f && c.t <= o.t) e = max(e, 1.f); else if (o.m != c.m && c.t <= o.t + .02f) e = max(e, .8f); else if (dot(c.n, o.n) < .55f) e = max(e, .55f); } lin[(size_t)y * W + x] = e * wl; } });
    for (auto& t : th) t.join(); th.clear(); row = 0;
    for (int q = 0; q < nt; q++) th.emplace_back([&] { for (int y; (y = row++) < Hh;) for (int x = 0; x < W; x++) {
        size_t i = (size_t)y * W + x; const Px& c = b[i]; float t = tone[i]; V h1{.3f, 1, .25f}, h2{-.9f, 1, .3f}; if (c.m >= 0) { h1 = norm(s.mats[c.m].h1); h2 = norm(s.mats[c.m].h2); }
        float grain = noise({x * .55f, y * .55f, 5}) - .5f, blot = fbm({x * .012f, y * .012f, 8}, 4) - .47f; float tt = cl(t + blot * .12f);
        float D1 = ss(.96f, .22f, tt), D2 = ss(.46f, .1f, tt); float ink1 = hatch(c, h1, D1 * .62f, x, y, s.S), ink2 = D2 > 0 ? hatch(c, h2, D2 * .6f, x, y, s.S * 1.15f) : 0; float solid = ss(.17f, .07f, tt);
        float cov = 1 - (1 - ink1) * (1 - ink2) * (1 - solid);
        float wash = powf(tt, 1.1f); float hi = mix(.34f + .66f * tt, 1, .15f) * (1 - cov) ; float v = mix(wash * .92f, hi, .56f) * (1 - .35f * cov);
        float L = lin[i]; float dark = ss(.30f, .14f, t); v = mix(v, v * .08f, L * (1 - dark)); v = max(v, L * dark * .2f); // karanlikta kontur beyaz kalemle kazinir
        v = cl(v + grain * .045f * (1 - abs(2 * v - 1) * .5f));
        float am = (c.N + c.A) > 1e-5f ? c.A / (c.N + c.A) : 0; am = ss(.27f, .92f, am);
        V lo{.043f, .047f, .054f}, pap{.90f, .885f, .845f}, amb{1.0f, .72f, .30f}; V top = mix(pap, amb, am); V col = lo + mul(top - lo, {v, v, v}); col.x = mix(col.x, col.x * 1.04f, am); float vg = 1 - .42f * ss(.55f, 1.25f, len2((2.f * x / W - 1) * .92f, (2.f * y / Hh - 1) * .8f)); col = lo + (col - lo) * vg;
        out[i * 3] = (uint8_t)(cl(col.x) * 255 + .5f); out[i * 3 + 1] = (uint8_t)(cl(col.y) * 255 + .5f); out[i * 3 + 2] = (uint8_t)(cl(col.z) * 255 + .5f); } });
    for (auto& t : th) t.join();
  }
};
