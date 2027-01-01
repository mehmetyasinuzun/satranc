// Kisiler: pardosulu (fotr sapkali), kapusonlu, calisan. Yerel eksen: ayak y=0, yuz +z. Boy yaklasik 1.85.
#pragma once
#include "engine.h"
enum { M_COAT = 1, M_SKIN = 2, M_HAT = 3, M_BAND = 4, M_PANT = 5, M_SHOE = 6, M_SHIRT = 7, M_HAIR = 8, M_HOOD = 9, M_VOID = 10, M_USER = 11 };
struct Man {
  V pos; float yaw = 0; int kind = 0;      // 0 pardosu, 1 kapusonlu, 2 gomlekli calisan
  V le{.27f, 1.1f, -.04f}, lh{.2f, .93f, .12f}, re{-.27f, 1.1f, -.04f}, rh{-.2f, .93f, .12f};  // dirsek, el (sol +x)
  V lk{.1f, .47f, .01f}, lf{.11f, .06f, .0f}, rk{-.1f, .47f, .01f}, rf{-.11f, .06f, .0f};       // diz, ayak
  float headYaw = 0, headPitch = 0, lean = 0, scale = 1; bool legs = true, hat = true, hands = true; int coat = M_COAT, hatM = M_HAT, band = M_BAND, face = M_VOID; float wind = 0;
};
static inline float lerpTab(const float* y, const float* v, int n, float q) { if (q <= y[0]) return v[0]; for (int i = 1; i < n; i++) if (q <= y[i]) { float t = (q - y[i - 1]) / (y[i] - y[i - 1]); t = t * t * (3 - 2 * t); return mix(v[i - 1], v[i], t); } return v[n - 1]; }
static inline H fedora(V p, int hm, int bm) { H h; V q = p; float ry = q.y + 1.5f * q.x * q.x - .55f * q.z * q.z * (q.z < 0 ? 1.f : -.9f) ; float e = len2(q.x / .168f, q.z / .2f); float br = max((e - 1) * .16f, abs(ry) - .007f); h.add(br * .75f, hm);
  float hh = cl(q.y / .125f); float rx = mix(.1f, .076f, hh), rz = mix(.122f, .1f, hh); float cr = (len2(q.x / rx, q.z / rz) - 1) * .085f; float top = q.y - .128f + .035f * ss(.05f, 0, abs(q.x)) * ss(-.14f, .06f, q.z) + .03f * ss(0, .1f, -q.z) * 0; cr = smax(cr, top, .03f); cr = smax(cr, -(len(V{abs(q.x) - .083f, (q.y - .1f) * .9f, q.z - .085f}) - .042f), .03f); h.add(max(cr, -q.y - .01f) * .8f, hm);
  float bd = max(abs(q.y - .018f) - .017f, (len2(q.x / (.1035f), q.z / (.1255f)) - 1) * .09f); h.add(bd * .8f, bm); return h; }
static inline H man(V w, const Man& a) {
  H h; V p = rotY(w - a.pos, a.yaw) * (1 / a.scale); if (!nearby(h, p, {0, .95f, 0}, 1.12f)) { h.d *= a.scale; h.m = a.coat; return h; }
  float bend = a.lean * max(p.y - .9f, 0.f); V q = p; q.z -= bend;
  // bas
  V c = rotX(rotY(q - V{0, 1.56f, .012f}, -a.headYaw), a.headPitch);
  if (a.kind != 1) {
    float hd = ell(c, {.076f, .108f, .093f}); hd = smin(hd, ell(c - V{0, -.062f, .03f}, {.05f, .05f, .055f}), .04f); hd = smin(hd, cap(c, {0, .02f, .088f}, {0, -.018f, .108f}, .01f, .014f), .02f); hd = smin(hd, ell(V{abs(c.x) - .078f, c.y + .005f, c.z + .005f}, {.012f, .03f, .02f}), .012f); hd = smin(hd, ell(c - V{0, .035f, .075f}, {.05f, .012f, .02f}), .02f); hd += .008f * ss(.022f, 0, len(V{abs(c.x) - .031f, c.y - .012f, c.z - .088f}));
    hd = smin(hd, cap(q, {0, 1.38f, -.01f}, {0, 1.5f, 0}, .05f, .046f), .03f); h.add(hd, M_SKIN);
    if (a.hat) { V k = c - V{0, .062f, -.004f}; k = rotX(k, -.1f); h.u(fedora(k, a.hatM, a.band)); }
    float hr = ell(c - V{0, .018f, -.016f}, {.083f, .108f, .096f}); hr = max(hr, -(c.y - .01f - ss(.0f, .09f, c.z) * .065f + (c.z < 0 ? -c.z * .55f : 0))); hr -= .003f * sinf(c.x * 190 + c.y * 60); h.add(hr * .8f, M_HAIR);
  } else {
    float in = ell(c - V{0, -.005f, .03f}, {.07f, .1f, .08f}); in = smin(in, cap(c, {0, .0f, .1f}, {0, -.025f, .115f}, .01f, .014f), .02f); h.add(in, a.face);
    float o = ell(c - V{0, .012f, -.022f}, {.122f, .148f, .142f}); o = smin(o, ell(c - V{0, .06f, -.09f}, {.07f, .08f, .08f}), .05f); o = smin(o, ell(q - V{0, 1.40f, -.03f}, {.15f, .07f, .13f}), .07f); float cut = ell(c - V{0, -.012f, .125f}, {.074f, .112f, .115f}); o = smax(o, -cut, .018f); o = smax(o, -ell(c - V{0, -.0f, .0f}, {.09f, .115f, .11f}), .01f); o += .004f * sinf(c.y * 46 + c.z * 30) * ss(.02f, .1f, abs(c.x)); h.add(o * .8f, M_HOOD);
  }
  // govde: pardosu etege dogru acilir ve kirilir
  float ang = atan2f(q.x, q.z); float d;
  if (a.kind == 0) {
    static const float Y[] = {.34f, .8f, 1.0f, 1.07f, 1.26f, 1.37f, 1.43f, 1.475f}, X[] = {.255f, .212f, .175f, .168f, .2f, .195f, .13f, .065f}, Z[] = {.2f, .165f, .135f, .128f, .142f, .122f, .09f, .068f};
    V b = q; float sw = a.wind * ss(1.f, .3f, q.y); b.x -= sw * .22f; b.z -= 0; ang = atan2f(b.x, b.z); float rx = lerpTab(Y, X, 8, b.y), rz = lerpTab(Y, Z, 8, b.y); float fl = ss(1.02f, .45f, b.y); d = (len2(b.x / rx, b.z / rz) - 1) * min(rx, rz);
    d -= fl * (.020f * sinf(ang * 7 + 1.5f * sinf(b.y * 3)) + .010f * sinf(ang * 13 + b.y * 4)); d -= .006f * sinf(ang * 5 + b.y * 38 + 2 * sinf(b.x * 16)) * ss(1.2f, 1.06f, b.y) * ss(.9f, 1.0f, b.y); d -= .008f * sinf(b.y * 26 + abs(b.x) * 34) * ss(1.1f, 1.2f, b.y) * ss(1.4f, 1.3f, b.y);
    d += .012f * ss(.012f, .0f, abs(b.x - .03f)) * (b.z > 0 ? 1 : 0) * ss(1.2f, 1.1f, b.y); if (b.z > 0) { float lp = abs(b.x) - (b.y - 1.14f) * .42f; d += .022f * ss(.012f, -.01f, lp) * ss(1.14f, 1.17f, b.y); d -= .010f * ss(.0f, .012f, lp) * ss(.075f, .055f, lp) * ss(1.16f, 1.2f, b.y); }
    if (b.z < 0) d += .014f * ss(.01f, 0, abs(b.x)) * ss(.95f, .8f, b.y); d = max(d, .33f + .02f * sinf(ang * 3 + 1) - b.y); d = max(d, b.y - 1.5f);
    float bl = max(abs(b.y - 1.055f + .012f * sinf(ang * 2)) - .024f, d - .012f); h.add(box(b - V{.0f, 1.05f, rz + .018f}, {.03f, .03f, .008f}, .004f), a.band);
    float pk = box(V{abs(b.x) - .135f, b.y - .86f - (abs(b.x) - .135f) * .3f, b.z - rz * .78f}, {.05f, .012f, .03f}, .006f); d = smin(d, pk, .01f); d = smin(d, bl, .006f);
    for (int s = -1; s < 2; s += 2) d = min(d, box(V{b.x - s * .13f, b.y - 1.43f, b.z}, {.05f, .006f, .016f}, .004f));
    // kalkik yaka
    V cc = q - V{0, 1.47f, -.01f}; float cr = len2(cc.x, cc.z * .95f); float hgt = .055f + .02f * ss(.03f, -.08f, cc.z); float co = max(abs(cr - .082f - .16f * (cc.y + .02f) * ss(-.06f, .1f, cc.y)) - .007f, abs(cc.y - .01f) - hgt); co = max(co, -(cc.z - .035f - abs(cc.x) * .2f) * .0f - 1); if (cc.z > 0) co = max(co, .035f * ss(.0f, .05f, cc.y + .03f) - abs(cc.x)); d = smin(d, co * .8f, .012f);
  } else {
    static const float Y[] = {.84f, .9f, 1.05f, 1.26f, 1.37f, 1.43f, 1.475f}, X[] = {.165f, .19f, .182f, .205f, .195f, .125f, .06f}, Z[] = {.125f, .145f, .138f, .145f, .122f, .09f, .062f}; float rx = lerpTab(Y, X, 7, q.y), rz = lerpTab(Y, Z, 7, q.y); if (a.kind == 2) { rx *= .93f; rz *= .9f; }
    d = (len2(q.x / rx, q.z / rz) - 1) * min(rx, rz); d -= (a.kind == 1 ? .012f : .006f) * sinf(q.y * 34 + ang * 2 + 2 * sinf(ang * 3)) * ss(1.3f, 1.05f, q.y); d -= .007f * sinf(ang * 6 + q.y * 22) * ss(1.2f, .95f, q.y); d = max(d, max(.86f - q.y, q.y - 1.5f)); if (a.kind == 1) d = smin(d, max(abs(q.y - .885f) - .03f, (len2(q.x / .178f, q.z / .135f) - 1) * .13f), .01f);
    if (a.kind == 2) { V cc = q - V{0, 1.45f, 0}; d = smin(d, max(abs(len2(cc.x, cc.z) - .068f) - .008f, abs(cc.y) - .028f), .012f); }
  }
  // kollar
  float aw = a.kind == 2 ? .8f : 1; for (int s = 0; s < 2; s++) { V sh{s ? -.178f : .178f, 1.365f, 0}, e = s ? a.re : a.le, hn = s ? a.rh : a.lh; V fw = norm(hn - e), cu = hn - fw * .05f; float u = cap(q, sh, e, .066f * aw, .057f * aw), l = cap(q, e, cu, .057f * aw, .047f * aw); float arm = smin(u, l, .03f); arm -= .0055f * sinf(dot(q - e, norm(e - sh)) * 62 + q.x * 30) * ss(.22f, .05f, len(q - e)); d = smin(d, arm, .035f); h.add(cap(q, cu - fw * .018f, cu, .052f * aw, .052f * aw), a.kind == 0 ? a.coat : a.kind == 1 ? M_HOOD : M_SHIRT);
    if (a.hands) { V up{0, 1, 0}; V sd = norm(cross(fw, up)); V g = q - hn; V lc{dot(g, sd), dot(g, cross(sd, fw)), dot(g, fw)}; float hd = ell(lc - V{0, 0, .03f}, {.022f, .038f, .048f}); for (int k = 0; k < 4; k++) hd = smin(hd, cap(lc, {.004f, .026f - k * .017f, .06f}, {-.014f * (s ? -1 : 1), .022f - k * .015f, .1f - abs(k - 1.3f) * .008f}, .0095f, .008f), .008f); hd = smin(hd, cap(lc, {0, .03f, .02f}, {-.02f * (s ? -1 : 1), .05f, .062f}, .011f, .009f), .01f); h.add(hd, M_SKIN); } }
  h.add(d * .72f, a.kind == 0 ? a.coat : a.kind == 1 ? M_HOOD : M_SHIRT);
  if (a.legs) { for (int s = 0; s < 2; s++) { V hp{s ? -.085f : .085f, .88f, 0}, k = s ? a.rk : a.lk, f = s ? a.rf : a.lf; float l = smin(cap(p, hp, k, .088f, .066f), cap(p, k, f + V{0, .02f, -.01f}, .066f, .056f), .03f); l -= .006f * sinf(p.y * 44 + p.x * 22) * ss(.35f, .08f, abs(p.y - k.y)) + .008f * sinf(p.y * 60) * ss(.2f, .1f, p.y); h.add(l * .8f, M_PANT);
      V g = p - f; float sh = smin(ell(g - V{0, -.018f, .075f}, {.046f, .038f, .105f}), box(g - V{0, -.03f, -.015f}, {.036f, .03f, .055f}, .02f), .03f); sh = max(sh, -(p.y - .002f)); h.add(sh, M_SHOE); } }
  h.d *= a.scale; return h;
}
/** Kisilerin malzemeleri: her sahnenin listesi bununla baslar. */
static inline std::vector<Mat> cast() { std::vector<Mat> m(M_USER); m[0] = {.5f}; m[M_VOID] = {.035f}; m[M_COAT] = {.34f, {.22f, 1, .35f}, {.9f, .7f, -.5f}}; m[M_SKIN] = {.62f, {.5f, 1, .2f}, {-.8f, 1, .3f}}; m[M_HAT] = {.26f, {.3f, 1, .5f}, {1, .2f, .4f}, 0, 0, .05f}; m[M_BAND] = {.09f}; m[M_PANT] = {.16f, {.3f, 1, .2f}}; m[M_SHOE] = {.12f, {.3f, 1, .4f}, {1, .3f, .3f}, 0, 0, .5f}; m[M_SHIRT] = {.6f, {.25f, 1, .3f}, {.9f, .7f, .3f}}; m[M_HAIR] = {.12f, {1, .35f, .2f}, {.2f, 1, .3f}, 0, 0, .25f}; m[M_HOOD] = {.24f, {.25f, 1, .3f}, {.9f, .6f, -.4f}}; return m; }
