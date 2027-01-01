// Kullanim: plates <klasor> <genislik> [sahne...]   -> <klasor>/<sahne>.ppm
#include "people.h"
#include "scenes.h"
int main(int c, char** v) { int w = atoi(v[2]) * 2, h = w * 3 / 8; for (auto& mk : all()) { Scene s = mk.second(); s.key = mk.first; if (c > 3) { bool ok = false; for (int i = 3; i < c; i++) ok |= s.key == v[i]; if (!ok) continue; } s.S *= w / 2560.f; if (s.S < 4.2f) s.S = 4.2f; Renderer r(s, w, h); auto b = r.run(); std::vector<uint8_t> o; r.ink(b, o); FILE* f = fopen((std::string(v[1]) + "/" + s.key + ".ppm").c_str(), "wb"); fprintf(f, "P6\n%d %d\n255\n", w, h); fwrite(o.data(), 1, o.size(), f); fclose(f); } }
