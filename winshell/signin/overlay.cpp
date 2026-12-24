// Drawn with plain GDI on purpose: this runs inside Windows' sign-in process, where the graphics card may not be ready yet and
// nothing may go wrong. The soft shadows are computed once; after that only KILO's rectangle is painted, 20 times a second.
#define NOMINMAX
#include "overlay.h"
#include "uac.h"
#include <windowsx.h>
#include <objidl.h>
#include <gdiplus.h>
#include <commctrl.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <ctime>
#include <map>
#include <memory>
#include <mutex>
#include <vector>
using namespace Gdiplus;
using std::max; using std::min; using std::wstring;

namespace {
const wchar_t* KEY = L"SOFTWARE\\NexusGrid\\SignIn";
DWORD RegNumPolicy();
HINSTANCE g_dll; OverlayHost g_host; bool g_unlock, g_test, g_uac; HANDLE g_thread; DWORD g_tid; std::atomic<HWND> g_wnd{nullptr}; std::atomic<ULONGLONG> g_beat{0}; std::atomic<bool> g_run{false}, g_taken{false};
enum { WM_G_RESULT = WM_APP + 1, WM_G_SHOW, WM_G_HIDE, WM_G_END, WM_G_ASK };
struct Res { bool ok; wstring text; };
void Keep(const wstring& text);  wstring Kept();

DWORD RegNum(const wchar_t* name, DWORD dflt) { DWORD v = dflt, n = 4; return RegGetValueW(HKEY_LOCAL_MACHINE, KEY, name, RRF_RT_REG_DWORD, nullptr, &v, &n) == 0 ? v : dflt; }
void RegPut(const wchar_t* name, DWORD v) { HKEY k; if (RegCreateKeyExW(HKEY_LOCAL_MACHINE, KEY, 0, nullptr, 0, KEY_SET_VALUE, nullptr, &k, nullptr) == 0) { RegSetValueExW(k, name, 0, REG_DWORD, (BYTE*)&v, 4); RegCloseKey(k); } }
wstring RegStr(const wchar_t* key, const wchar_t* name) { wchar_t b[512]; DWORD n = sizeof b; return RegGetValueW(HKEY_LOCAL_MACHINE, key, name, RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY, nullptr, b, &n) == 0 ? b : L""; }

DWORD RegNumPolicy() { DWORD v = 0, n = 4; RegGetValueW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System", L"DontDisplayLastUserName", RRF_RT_REG_DWORD, nullptr, &v, &n); return v; }        // the company rule "do not show the last user"

// Windows loads this screen anew after a refused password. The message (nothing else) lives on for some seconds in our own key.
void Keep(const wstring& t) { HKEY k; if (RegCreateKeyExW(HKEY_LOCAL_MACHINE, KEY, 0, nullptr, 0, KEY_SET_VALUE, nullptr, &k, nullptr)) return; if (t.empty()) RegDeleteValueW(k, L"Said"); else { ULONGLONG n = GetTickCount64(); RegSetValueExW(k, L"Said", 0, REG_SZ, (const BYTE*)t.c_str(), (DWORD)(t.size() + 1) * 2); RegSetValueExW(k, L"SaidAt", 0, REG_QWORD, (const BYTE*)&n, 8); } RegCloseKey(k); }
wstring Kept() { ULONGLONG at = 0, n = GetTickCount64(); DWORD z = 8; if (RegGetValueW(HKEY_LOCAL_MACHINE, KEY, L"SaidAt", RRF_RT_REG_QWORD, nullptr, &at, &z) || n < at || n - at > 9000) return L""; return RegStr(KEY, L"Said"); }

// ---- KILO's picture series (kilo.pak beside the DLL) ----
#pragma pack(push, 1)
struct PakItem { char mood[12]; UINT32 index, off, len; };
#pragma pack(pop)
struct Pak {
    const BYTE* p = nullptr; size_t size = 0; std::map<std::string, std::vector<const PakItem*>> moods;
    bool Open() {
        wchar_t path[MAX_PATH]; GetModuleFileNameW(g_dll, path, MAX_PATH); wchar_t* s = wcsrchr(path, L'\\'); if (!s || s - path > MAX_PATH - 12) return false; wcscpy(s + 1, L"kilo.pak"); HANDLE f = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr); if (f == INVALID_HANDLE_VALUE) return false;
        LARGE_INTEGER n; GetFileSizeEx(f, &n); size = (size_t)n.QuadPart; HANDLE m = CreateFileMappingW(f, nullptr, PAGE_READONLY, 0, 0, nullptr); CloseHandle(f); if (!m) return false; p = (const BYTE*)MapViewOfFile(m, FILE_MAP_READ, 0, 0, 0); CloseHandle(m); if (!p || size < 8 || memcmp(p, "KPK1", 4)) return false;
        UINT32 c = *(const UINT32*)(p + 4); if (c > 5000 || 8 + (size_t)c * sizeof(PakItem) > size) return false; auto* it = (const PakItem*)(p + 8); for (UINT32 i = 0; i < c; i++) { if ((size_t)it[i].off + it[i].len > size) return false; char nm[13] = {}; memcpy(nm, it[i].mood, 12); moods[nm].push_back(&it[i]); } return !moods.empty();
    }
};

struct Dib { HDC dc = nullptr; HBITMAP bmp = nullptr, old = nullptr; UINT32* px = nullptr; int w = 0, h = 0;
    void Make(int W, int H) { Free(); w = max(1, W); h = max(1, H); BITMAPINFO bi = {}; bi.bmiHeader = { sizeof(BITMAPINFOHEADER), w, -h, 1, 32, BI_RGB }; dc = CreateCompatibleDC(nullptr); bmp = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, (void**)&px, nullptr, 0); old = (HBITMAP)SelectObject(dc, bmp); }
    void Free() { if (dc) { SelectObject(dc, old); DeleteObject(bmp); DeleteDC(dc); } dc = nullptr; bmp = nullptr; px = nullptr; w = h = 0; }
    Dib() = default; Dib(const Dib&) = delete; ~Dib() { Free(); } };

struct Rgb { float r, g, b; }; Rgb Hex(UINT32 c) { return { (float)(c >> 16 & 255), (float)(c >> 8 & 255), (float)(c & 255) }; }
struct Theme { UINT32 bg, hi, lo, text, muted, accent, ok; };
const Theme Light = { 0xe8e6e3, 0xffffff, 0xc7c4bf, 0x2b2b2d, 0x6c6a66, 0xc93a2e, 0x1d7f55 }, Dark = { 0x1f2024, 0x2a2b31, 0x121316, 0xededee, 0x9a9ba1, 0xff7466, 0x4cd08f };
struct Box { float x, y, w, h; bool Has(float px, float py) const { return px >= x && py >= y && px < x + w && py < y + h; } };
float Dist(float px, float py, const Box& b, float r) { float qx = fabsf(px - b.x - b.w / 2) - b.w / 2 + r, qy = fabsf(py - b.y - b.h / 2) - b.h / 2 + r; float ox = max(qx, 0.f), oy = max(qy, 0.f); return sqrtf(ox * ox + oy * oy) + min(max(qx, qy), 0.f) - r; }
float Soft(float d, float blur) { return 0.5f * erfcf(d / (blur * 0.5f) * 0.70710678f); }

struct Soft2D {        // paints soft shapes into a DIB
    Dib& d; Theme t; float k;
    void Mix(UINT32& p, Rgb c, float a) { float r = (float)(p >> 16 & 255), g = (float)(p >> 8 & 255), b = (float)(p & 255); r += (c.r - r) * a; g += (c.g - g) * a; b += (c.b - b) * a; p = 0xff000000u | (UINT32)(r + .5f) << 16 | (UINT32)(g + .5f) << 8 | (UINT32)(b + .5f); }
    template <class F> void Each(const Box& b, float grow, F f) { int x0 = max(0, (int)floorf(b.x - grow)), y0 = max(0, (int)floorf(b.y - grow)), x1 = min(d.w, (int)ceilf(b.x + b.w + grow)), y1 = min(d.h, (int)ceilf(b.y + b.h + grow)); for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) f(d.px[y * d.w + x], x + .5f, y + .5f); }
    void Raised(Box b, float r, float off, float blur) { off *= k; blur *= k; Rgb lo = Hex(t.lo), hi = Hex(t.hi), bg = Hex(t.bg); Box bl = { b.x + off, b.y + off, b.w, b.h }, bh = { b.x - off, b.y - off, b.w, b.h }; Each(b, off + blur * 1.6f, [&](UINT32& p, float x, float y) { Mix(p, lo, Soft(Dist(x, y, bl, r), blur)); Mix(p, hi, Soft(Dist(x, y, bh, r), blur)); Mix(p, bg, std::clamp(.5f - Dist(x, y, b, r), 0.f, 1.f)); }); }
    void Pressed(Box b, float r, float off, float blur) { off *= k; blur *= k; Rgb lo = Hex(t.lo), hi = Hex(t.hi), bg = Hex(t.bg); Box bl = { b.x + off, b.y + off, b.w, b.h }, bh = { b.x - off, b.y - off, b.w, b.h }; Each(b, 1, [&](UINT32& p, float x, float y) { float c = std::clamp(.5f - Dist(x, y, b, r), 0.f, 1.f); if (c <= 0) return; Mix(p, bg, c); Mix(p, lo, c * (1 - Soft(Dist(x, y, bl, r), blur))); Mix(p, hi, c * (1 - Soft(Dist(x, y, bh, r), blur))); }); }
};

struct Ui {
    HWND h = nullptr, eu = nullptr, ep = nullptr; Theme t = Dark; bool dark = true; int W = 0, H = 0; RECT pri = {}; float k = 1; Dib base, back, btnDown; Pak pak; bool havePak = false; HBRUSH bgBrush = nullptr; HFONT fe = nullptr;
    Box kilo, card, fu, fp, btn, eye, other, bubble, bTheme, bKeys, bPower, menu, mRestart, mOff, no; OverlayAsk ask; bool asked = false; Dib noDown; bool downNo = false; HWND lastEdit = nullptr; std::wstring say, err, who, domain; bool good = false, busy = false, down = false, hover = false, show = false, caps = false, menuOn = false, hidden = false; int hot = 0; Box* focus = nullptr;
    std::string mood = "dance", next; size_t frame = 0; ULONGLONG moodAt = 0, last = 0, started = 0, backAt = 0; std::map<const PakItem*, std::shared_ptr<Bitmap>> cache; wstring clock, date; bool told = false; ULONGLONG okAt = 0, okEnd = 0, sentAt = 0; int again = 0;

    float X(float v) const { return pri.left + v * k; } float Y(float v) const { return pri.top + v * k; }
    Color C(UINT32 c, BYTE a = 255) const { return Color(a, c >> 16 & 255, c >> 8 & 255, c & 255); }

    void Layout() {
        W = GetSystemMetrics(SM_CXVIRTUALSCREEN); H = GetSystemMetrics(SM_CYVIRTUALSCREEN); int vx = GetSystemMetrics(SM_XVIRTUALSCREEN), vy = GetSystemMetrics(SM_YVIRTUALSCREEN); int pw = GetSystemMetrics(SM_CXSCREEN), ph = GetSystemMetrics(SM_CYSCREEN); if (g_test && W <= 0) return;
        SetWindowPos(h, HWND_TOPMOST, vx, vy, W, H, SWP_NOACTIVATE | (hidden ? 0 : SWP_SHOWWINDOW)); pri = { -vx, -vy, -vx + pw, -vy + ph }; k = std::clamp(min(ph / 800.f, pw / 760.f), 0.6f, 5.f); float w = pw / k, hh = ph / k, cx = w / 2, top = max(4.f, (hh - (g_uac ? 790 : 706)) / 2);
        auto B = [&](float x, float y, float a, float b) { return Box{ X(x), Y(y), a * k, b * k }; };
        kilo = B(cx - 136, top, 272, 340); card = B(cx - 210, top + 306, 420, 372); fu = B(cx - 182, top + 306 + 104, 364, 52); fp = B(cx - 182, top + 306 + 170, 364, 52); btn = B(cx - 182, top + 306 + 244, 364, 54); eye = B(cx + 182 - 50, top + 306 + 170, 46, 52); other = B(cx - 110, top + 306 + 318, 220, 32);
        if (g_uac) { float c = top + 250; kilo = B(cx - 112, top, 224, 280); card = B(cx - 230, c, 460, 516); fu = B(cx - 202, c + 236, 404, 52); fp = B(cx - 202, c + 300, 404, 52); eye = B(cx + 202 - 50, c + 300, 46, 52); btn = B(cx + 8, c + 376, 194, 54); no = B(cx - 202, c + 376, 194, 54); other = B(cx - 110, c + 456, 220, 32); }
        bubble = B(cx + 112, top + 76, 210, 64); if (cx + 322 > w) bubble = B(cx + 70, top + 8, 200, 60); bPower = B(w - 72, hh - 72, 48, 48); bKeys = B(w - 136, hh - 72, 48, 48); bTheme = B(w - 200, hh - 72, 48, 48); if (g_uac) { bubble = B(cx + 104, top + 60, 230, 64); if (cx + 334 > w) bubble = B(cx + 60, top + 6, 200, 60); bPower = B(-400, -400, 1, 1); bKeys = B(w - 72, hh - 72, 48, 48); bTheme = B(w - 136, hh - 72, 48, 48); } menu = B(w - 214, hh - 196, 190, 108); mRestart = B(w - 206, hh - 188, 174, 44); mOff = B(w - 206, hh - 140, 174, 44);
        Rebuild(); LOGFONTW lf = {}; lf.lfHeight = -(int)(16.5f * k); lf.lfWeight = 500; lf.lfQuality = CLEARTYPE_NATURAL_QUALITY; lf.lfCharSet = DEFAULT_CHARSET; wcscpy(lf.lfFaceName, L"Segoe UI"); if (fe) DeleteObject(fe); fe = CreateFontIndirectW(&lf); SendMessageW(eu, WM_SETFONT, (WPARAM)fe, 0); SendMessageW(ep, WM_SETFONT, (WPARAM)fe, 0); int eh = (int)(25 * k); auto put = [&](HWND e, const Box& b, float right) { SetWindowPos(e, nullptr, (int)(b.x + 52 * k), (int)(b.y + (b.h - eh) / 2), (int)(b.w - (52 + right) * k), eh, SWP_NOZORDER | SWP_NOACTIVATE); }; put(eu, fu, 22); put(ep, fp, 54); cache.clear();
    }
    void Rebuild() {
        t = dark ? Dark : Light; if (bgBrush) DeleteObject(bgBrush); bgBrush = CreateSolidBrush(RGB(t.bg >> 16 & 255, t.bg >> 8 & 255, t.bg & 255)); base.Make(W, H); back.Make(W, H); for (int i = 0; i < W * H; i++) base.px[i] = 0xff000000u | t.bg; Soft2D s{ base, t, k };
        s.Raised(card, 44 * k, 20, 40); s.Pressed(fu, 26 * k, 6, 12); s.Pressed(fp, 26 * k, 6, 12); btnDown.Make((int)btn.w + 4, (int)btn.h + 4); 
        s.Raised(btn, btn.h / 2, 7, 14); GdiFlush(); BitBlt(btnDown.dc, 0, 0, btnDown.w, btnDown.h, base.dc, (int)btn.x - 2, (int)btn.y - 2, SRCCOPY); GdiFlush(); { Soft2D q{ btnDown, t, k }; q.Pressed({ 2, 2, btn.w, btn.h }, btn.h / 2, 5, 10); } if (g_uac) { s.Raised(no, no.h / 2, 7, 14); GdiFlush(); noDown.Make((int)no.w + 4, (int)no.h + 4); BitBlt(noDown.dc, 0, 0, noDown.w, noDown.h, base.dc, (int)no.x - 2, (int)no.y - 2, SRCCOPY); GdiFlush(); Soft2D q{ noDown, t, k }; q.Pressed({ 2, 2, no.w, no.h }, no.h / 2, 5, 10); } s.Raised(bubble, 22 * k, 7, 14); for (Box* b : { &bPower, &bKeys, &bTheme }) s.Raised(*b, b->h / 2, 6, 12);
    }
    void Dirty(const Box& b, float g = 2) { RECT r = { (int)floorf(b.x - g), (int)floorf(b.y - g), (int)ceilf(b.x + b.w + g), (int)ceilf(b.y + b.h + g) }; InvalidateRect(h, &r, FALSE); }
    void All() { InvalidateRect(h, nullptr, FALSE); }

    void Mood(const char* m, unsigned back = 0) { if (mood != m) { mood = m; frame = 0; moodAt = GetTickCount64(); for (auto it = cache.begin(); it != cache.end();) { std::string nm(it->first->mood, strnlen(it->first->mood, 12)); if (nm != "idle" && nm != mood) it = cache.erase(it); else ++it; } } backAt = back ? GetTickCount64() + back : 0; }
    void Say(const wstring& s) { if (say != s) { say = s; Dirty(bubble); } }
    std::shared_ptr<Bitmap> Frame() {
        auto f = pak.moods.find(mood); if (f == pak.moods.end()) return nullptr; auto* it = f->second[min(frame, f->second.size() - 1)]; auto c = cache.find(it); if (c != cache.end()) return c->second; IStream* st = SHCreateMemStream_(pak.p + it->off, it->len); if (!st) return nullptr; Bitmap src(st); st->Release(); if (src.GetLastStatus() != Ok) return nullptr;
        int w = src.GetWidth(), hh = src.GetHeight(), tw = max(1, (int)kilo.w), th = max(1, (int)kilo.h); BitmapData bd; Rect all(0, 0, w, hh); if (src.LockBits(&all, ImageLockModeRead, PixelFormat32bppARGB, &bd) != Ok) return nullptr; Bitmap pre(w, hh, bd.Stride, PixelFormat32bppPARGB, (BYTE*)bd.Scan0);        // the colours are already multiplied by alpha
        auto o = std::make_shared<Bitmap>(tw, th, PixelFormat32bppPARGB); { Graphics g(o.get()); g.SetInterpolationMode(InterpolationModeHighQualityBicubic); g.SetPixelOffsetMode(PixelOffsetModeHalf); g.DrawImage(&pre, Rect(0, 0, tw, th), 0, 0, w, hh, UnitPixel); } src.UnlockBits(&bd); if (k <= 1.7f) cache[it] = o; return o;
    }
    static IStream* SHCreateMemStream_(const BYTE* p, UINT n) { HGLOBAL m = GlobalAlloc(GMEM_MOVEABLE, n); if (!m) return nullptr; void* to = GlobalLock(m); if (!to) { GlobalFree(m); return nullptr; } memcpy(to, p, n); GlobalUnlock(m); IStream* s = nullptr; if (CreateStreamOnHGlobal(m, TRUE, &s) != S_OK) { GlobalFree(m); return nullptr; } return s; }

    void Text(Graphics& g, const wstring& s, float x, float y, float w, float h2, float px, int style, UINT32 col, StringAlignment al = StringAlignmentNear, const wchar_t* face = L"Segoe UI") { FontFamily ff(face); FontFamily fb(L"Segoe UI"); Font f(ff.IsAvailable() ? &ff : &fb, px * k, style, UnitPixel); StringFormat sf; sf.SetAlignment(al); sf.SetLineAlignment(StringAlignmentCenter); sf.SetTrimming(StringTrimmingEllipsisWord); SolidBrush b(C(col)); g.DrawString(s.c_str(), -1, &f, RectF(x, y, w, h2), &sf, &b); }
    // small line icons on a 24 grid
    void Icon(Graphics& g, const char* n, float cx, float cy, float size, UINT32 col) {
        GraphicsState st = g.Save(); g.TranslateTransform(cx - size / 2, cy - size / 2); g.ScaleTransform(size / 24, size / 24); Pen p(C(col), 1.9f); p.SetStartCap(LineCapRound); p.SetEndCap(LineCapRound); p.SetLineJoin(LineJoinRound); wstring a(n, n + strlen(n));
        if (a == L"user") { g.DrawEllipse(&p, 8.f, 3.f, 8.f, 8.f); g.DrawArc(&p, 4.f, 14.f, 16.f, 14.f, 180, 180); }
        if (a == L"lock") { GraphicsPath q; q.AddArc(5, 11, 4, 4, 180, 90); q.AddArc(15, 11, 4, 4, 270, 90); q.AddArc(15, 17, 4, 4, 0, 90); q.AddArc(5, 17, 4, 4, 90, 90); q.CloseFigure(); g.DrawPath(&p, &q); g.DrawArc(&p, 8.f, 3.f, 8.f, 9.f, 180, 180); g.DrawLine(&p, 8.f, 7.5f, 8.f, 11.f); g.DrawLine(&p, 16.f, 7.5f, 16.f, 11.f); }
        if (a == L"eye" || a == L"eyeoff") { g.DrawBezier(&p, 2.f, 12.f, 6.f, 4.f, 18.f, 4.f, 22.f, 12.f); g.DrawBezier(&p, 2.f, 12.f, 6.f, 20.f, 18.f, 20.f, 22.f, 12.f); g.DrawEllipse(&p, 9.f, 9.f, 6.f, 6.f); if (a == L"eyeoff") g.DrawLine(&p, 4.f, 3.f, 20.f, 21.f); }
        if (a == L"power") { g.DrawArc(&p, 4.f, 5.f, 16.f, 16.f, -50, 280); g.DrawLine(&p, 12.f, 2.5f, 12.f, 11.f); }
        if (a == L"moon") { GraphicsPath q; q.AddArc(3.f, 3.f, 18.f, 18.f, 20, 230); q.AddArc(10.f, 0.f, 13.f, 13.f, 200, -190); q.CloseFigure(); g.DrawPath(&p, &q); }
        if (a == L"sun") { g.DrawEllipse(&p, 8.f, 8.f, 8.f, 8.f); for (int i = 0; i < 8; i++) { float q = i * 0.7853982f; g.DrawLine(&p, 12 + cosf(q) * 7.5f, 12 + sinf(q) * 7.5f, 12 + cosf(q) * 9.8f, 12 + sinf(q) * 9.8f); } }
        if (a == L"restart") { g.DrawArc(&p, 4.f, 4.f, 16.f, 16.f, -20, 300); g.DrawLine(&p, 20.f, 4.f, 19.6f, 9.4f); g.DrawLine(&p, 19.6f, 9.4f, 14.2f, 8.8f); }
        g.Restore(st);
    }
    void Ring(Graphics& g, const Box& b, UINT32 col, BYTE a) { float r = b.h, x = b.x - 2, y = b.y - 2, w = b.w + 4, hh = b.h + 4; r = hh; GraphicsPath q; q.AddArc(x, y, r, r, 90, 180); q.AddArc(x + w - r, y, r, r, 270, 180); q.CloseFigure(); Pen p(C(col, a), 2 * k); g.DrawPath(&p, &q); }

    // The admin prompt: which program, who made it (as Windows found out), where it is.
    void PaintAsk(Graphics& g) {
        float x = card.x + 28 * k, w = card.w - 56 * k, y = card.y; Text(g, L"Allow this app to change this PC?", x, y + 24 * k, w, 36 * k, 21, FontStyleBold, t.text, StringAlignmentCenter);
        if (!asked) { Text(g, L"One moment\u2026", x, y + 96 * k, w, 30 * k, 14, 0, t.muted, StringAlignmentCenter); return; }
        Text(g, ask.program, x, y + 72 * k, w, 30 * k, 17.5f, FontStyleBold, t.text, StringAlignmentCenter); Text(g, ask.publisher, x, y + 102 * k, w, 24 * k, 13.5f, ask.known ? 0 : FontStyleBold, ask.known ? t.ok : t.accent, StringAlignmentCenter); Text(g, ask.place, x, y + 126 * k, w, 38 * k, 12, 0, t.muted, StringAlignmentCenter);
        wstring line = err != L"" ? err : caps ? L"Caps Lock is on" : L"To allow it, an administrator types their name and password. If you did not start this, choose Don't allow."; Text(g, line, x, y + 172 * k, w, 50 * k, 13, 0, err != L"" || caps ? t.accent : t.muted, StringAlignmentCenter);
    }

    void Paint(HDC to, const RECT& rc) {
        BitBlt(back.dc, rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top, base.dc, rc.left, rc.top, SRCCOPY); { Graphics g(back.dc); g.SetClip(Rect(rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top)); g.SetSmoothingMode(SmoothingModeAntiAlias); g.SetTextRenderingHint(TextRenderingHintAntiAliasGridFit); auto See = [&](const Box& b, float gr = 4) { return b.x - gr < rc.right && b.x + b.w + gr > rc.left && b.y - gr < rc.bottom && b.y + b.h + gr > rc.top; };
            if (See(card)) {
                if (g_uac) PaintAsk(g); else { Text(g, g_unlock ? L"Welcome back" : L"Sign in to NEXUS-GRID", card.x, card.y + 26 * k, card.w, 40 * k, 25, FontStyleBold, t.text, StringAlignmentCenter); wstring line = err != L"" ? err : caps ? L"Caps Lock is on" : g_unlock && who != L"" ? who : L"Use your Windows user name"; Text(g, line, card.x + 20 * k, card.y + 64 * k, card.w - 40 * k, 30 * k, 13.5f, 0, err != L"" || caps ? t.accent : t.muted, StringAlignmentCenter); }
                Icon(g, "user", fu.x + 30 * k, fu.y + fu.h / 2, 19 * k, t.muted); Icon(g, "lock", fp.x + 30 * k, fp.y + fp.h / 2, 19 * k, t.muted); Icon(g, show ? "eyeoff" : "eye", eye.x + eye.w / 2 - 2 * k, eye.y + eye.h / 2, 19 * k, hot == 2 ? t.text : t.muted); if (focus == &fu || GetFocus() == eu) Ring(g, fu, err != L"" ? t.accent : 0x19b6ff, 150); if (GetFocus() == ep) Ring(g, fp, err != L"" ? t.accent : 0x19b6ff, 150);
                if (down || busy) BitBlt(back.dc, (int)btn.x, (int)btn.y, (int)btn.w, (int)btn.h, btnDown.dc, 2, 2, SRCCOPY); Text(g, g_uac ? (busy ? L"Checking…" : L"Allow") : busy ? L"Signing in…" : good ? L"Welcome" : L"Sign in", btn.x, btn.y, btn.w, btn.h, 16.5f, FontStyleBold, good ? t.ok : busy || (g_uac && !asked) ? t.muted : t.text, StringAlignmentCenter); if (g_uac) { if (downNo) BitBlt(back.dc, (int)no.x, (int)no.y, (int)no.w, (int)no.h, noDown.dc, 2, 2, SRCCOPY); Text(g, L"Don't allow", no.x, no.y, no.w, no.h, 16.5f, FontStyleBold, t.text, StringAlignmentCenter); if (focus == &no) Ring(g, no, 0x19b6ff, 150); } if (focus == &btn) Ring(g, btn, 0x19b6ff, 150);
                Text(g, g_uac ? L"Use the Windows window" : L"Other sign-in options", other.x, other.y, other.w, other.h, 13, hot == 3 || focus == &other ? FontStyleUnderline : 0, t.muted, StringAlignmentCenter);
            }
            if (See(kilo)) { if (auto f = Frame()) g.DrawImage(f.get(), (int)kilo.x, (int)kilo.y); }
            if (See(bubble) && say != L"") Text(g, say, bubble.x + 14 * k, bubble.y + 4 * k, bubble.w - 28 * k, bubble.h - 8 * k, 14, 0, t.text, StringAlignmentCenter);
            float cy = pri.bottom - 128 * k; Box cl = { pri.left + 40 * k, cy, 420 * k, 100 * k }; if (!g_uac && See(cl)) { Text(g, clock, cl.x, cl.y, cl.w, 64 * k, 54, FontStyleRegular, t.text, StringAlignmentNear, L"Segoe UI Light"); Text(g, date, cl.x + 5 * k, cl.y + 64 * k, cl.w, 28 * k, 15.5f, 0, t.muted); }
            if (See(bTheme)) Icon(g, dark ? "sun" : "moon", bTheme.x + bTheme.w / 2, bTheme.y + bTheme.h / 2, 20 * k, hot == 4 ? t.text : t.muted); if (See(bKeys)) { wchar_t l[16] = L"EN"; GetLocaleInfoW(MAKELCID(LOWORD(GetKeyboardLayout(0)), 0), LOCALE_SISO639LANGNAME, l, 16); CharUpperW(l); Text(g, l, bKeys.x, bKeys.y, bKeys.w, bKeys.h, 13.5f, FontStyleBold, hot == 5 ? t.text : t.muted, StringAlignmentCenter); } if (See(bPower)) Icon(g, "power", bPower.x + bPower.w / 2, bPower.y + bPower.h / 2, 20 * k, hot == 6 ? t.accent : t.muted);
            if (menuOn && See(menu, 30 * k)) { g.Flush(FlushIntentionSync); GdiFlush(); Soft2D s{ back, t, k }; s.Raised(menu, 20 * k, 8, 18); int i = 7; for (Box* b : { &mRestart, &mOff }) { UINT32 c = hot == i ? t.accent : t.text; Icon(g, i == 7 ? "restart" : "power", b->x + 24 * k, b->y + b->h / 2, 18 * k, c); Text(g, i == 7 ? L"Restart" : L"Shut down", b->x + 46 * k, b->y, b->w - 50 * k, b->h, 14.5f, 0, c); i++; } }
        }
        BitBlt(to, rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top, back.dc, rc.left, rc.top, SRCCOPY);
    }

    wstring Get(HWND e) { int n = GetWindowTextLengthW(e); wstring s(n + 1, 0); GetWindowTextW(e, s.data(), n + 1); s.resize(n); return s; }
    // After a refused password Windows shows its own message with an OK button behind this window and waits for it: press it.
    static BOOL CALLBACK Find(HWND w, LPARAM l) { auto* o = (HWND*)l; DWORD pid = 0; GetWindowThreadProcessId(w, &pid); wchar_t c[64] = L""; GetClassNameW(w, c, 64); if (pid == GetCurrentProcessId() && w != o[0] && IsWindowVisible(w) && wcsstr(c, L"LogonUI")) { o[1] = w; return FALSE; } return TRUE; }
    void PressOk() { if (g_test) return; HWND o[2] = { h, nullptr }; EnumWindows(Find, (LPARAM)o); if (!o[1]) return; SetForegroundWindow(o[1]); INPUT i[2] = {}; i[0].type = i[1].type = INPUT_KEYBOARD; i[0].ki.wVk = i[1].ki.wVk = VK_RETURN; i[1].ki.dwFlags = KEYEVENTF_KEYUP; if (GetForegroundWindow() == o[1]) SendInput(2, i, sizeof(INPUT)); }
    void Send() { wstring u = Get(eu), p = Get(ep); if (!g_uac) Keep(L""); g_taken = false; sentAt = GetTickCount64(); g_host.submit(u, p); if (!p.empty()) SecureZeroMemory(p.data(), p.size() * 2); }
    void Deny() { if (busy) return; busy = true; Mood("wave"); Say(L"Nothing was changed."); All(); UpdateWindow(h); SetWindowTextW(ep, L""); if (g_host.deny) g_host.deny(); }
    void Submit() { if (busy || good || (g_uac && !asked)) return; wstring u = Get(eu), p = Get(ep); if (u == L"") { Err(L"Type your user name first."); SetFocus(eu); return; } if (p == L"") { Err(L"Type your password first."); SetFocus(ep); return; } err = L""; busy = true; Mood("think"); Say(L"One moment…"); EnableWindow(eu, FALSE); EnableWindow(ep, FALSE); SetFocus(h); All(); UpdateWindow(h); again = 0; Send(); if (!p.empty()) SecureZeroMemory(p.data(), p.size() * 2); }
    void Err(const wstring& s) { err = s; Dirty(card); }
    void Done(const Res& r) {
        busy = false; sentAt = 0; again = 0; if (r.ok) { good = true; err = L""; Mood("celebrate"); Say(g_uac ? L"All right!" : L"Welcome!"); SetWindowTextW(ep, L""); All(); UpdateWindow(h); return; } SetWindowTextW(ep, L""); busy = true; okAt = GetTickCount64() + 450; err = r.text != L"" ? r.text : L"That did not work. Please try again."; Mood("dizzy", 2600); Say(L"Hmm, that didn't work."); if (g_test) Ready(); All();
    }
    void Ready() { okAt = okEnd = 0; busy = false; EnableWindow(eu, TRUE); EnableWindow(ep, TRUE); Front(); SetFocus(ep); Dirty(card); }
    void Front() { SetForegroundWindow(h); SetActiveWindow(h); }
    void Awake() { last = GetTickCount64(); }
    void Greeting() { if (g_uac) { Say(ask.known || !asked ? L"Shall this app have admin rights?" : L"Careful: nobody signed this app."); return; } SYSTEMTIME s; GetLocalTime(&s); Say(s.wHour < 5 ? L"Good night!" : s.wHour < 12 ? L"Good morning!" : s.wHour < 17 ? L"Good afternoon!" : L"Good evening!"); }
    void Clock() { wchar_t a[64], b[128]; GetTimeFormatEx(LOCALE_NAME_USER_DEFAULT, TIME_NOSECONDS, nullptr, nullptr, a, 64); GetDateFormatEx(LOCALE_NAME_USER_DEFAULT, DATE_LONGDATE, nullptr, nullptr, b, 128, nullptr); if (clock != a || date != b) { clock = a; date = b; Dirty({ pri.left + 40 * k, pri.bottom - 128 * k, 420 * k, 100 * k }); } }
    void Tick() {
        ULONGLONG n = GetTickCount64(); g_beat = n; if (hidden) return; if (!told && n - started > 6000) { told = true; if (g_host.alive) g_host.alive(); } if (backAt && n > backAt) { backAt = 0; Rest(); } if (mood == "dance" && !backAt && n - moodAt > 4200) Mood("wave", 3200);
        if (okAt && n > okAt) { okAt = 0; okEnd = n + 350; PressOk(); } if (okEnd && n > okEnd) { okEnd = 0; if (sentAt && busy && again) { Front(); Send(); } else Ready(); }
        if (busy && !okAt && !okEnd && sentAt && !g_taken && n - sentAt > 2500) { if (++again > 3) { sentAt = 0; again = 0; Err(L"Windows did not answer. Please try again."); Ready(); Mood("idle"); } else okAt = n; }        // not picked up yet: Windows is still showing something
        if (g_uac) { HWND f = GetFocus(); if (f == eu || f == ep) lastEdit = f; if (GetForegroundWindow() != h) { SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE); Front(); if (!busy) SetFocus(lastEdit ? lastEdit : eu); } }        // Windows' window behind takes the keyboard when it appears
        Clock(); bool c = GetKeyState(VK_CAPITAL) & 1; if (c != caps) { caps = c; Dirty(card); } if (n - last > 120000 && !busy) return;        // nobody is here: he stands still and the processor rests
        auto f = pak.moods.find(mood); if (f == pak.moods.end()) return; size_t z = f->second.size(); if (mood == "celebrate" || mood == "dance") { if (++frame >= z) frame = mood == "dance" ? 0 : z - 1; } else frame = (frame + 1) % z; Dirty(kilo, 0);
    }
    void Rest() { if (busy || good) return; HWND f = GetFocus(); if (f == ep && GetWindowTextLengthW(ep) > 0 && !show) { Mood("shy"); Say(L"I'm not looking."); } else if (f == eu && GetWindowTextLengthW(eu) > 0) { Mood("attentive"); } else Mood("idle"); }
    void Typed(HWND e) { Awake(); if (busy || good) return; if (err != L"") { err = L""; Dirty(card); } if (e == ep) { if (GetWindowTextLengthW(ep) > 0) { if (show) { Mood("attentive"); Say(L"I can see that one!"); } else { Mood("shy"); Say(L"I'm not looking."); } } } else { Mood("attentive"); Greeting(); } }
    void Power(bool restart) { if (g_test) return; HANDLE tk; if (OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &tk)) { TOKEN_PRIVILEGES p = { 1 }; LookupPrivilegeValueW(nullptr, L"SeShutdownPrivilege", &p.Privileges[0].Luid); p.Privileges[0].Attributes = SE_PRIVILEGE_ENABLED; AdjustTokenPrivileges(tk, FALSE, &p, 0, nullptr, nullptr); CloseHandle(tk); } InitiateSystemShutdownExW(nullptr, nullptr, 0, FALSE, restart, SHTDN_REASON_MAJOR_OTHER | SHTDN_REASON_FLAG_PLANNED); }
    int At(float x, float y) { if (g_uac && no.Has(x, y)) return 13; if (menuOn) { if (mRestart.Has(x, y)) return 7; if (mOff.Has(x, y)) return 8; } if (btn.Has(x, y)) return 1; if (eye.Has(x, y)) return 2; if (other.Has(x, y)) return 3; if (bTheme.Has(x, y)) return 4; if (bKeys.Has(x, y)) return 5; if (bPower.Has(x, y)) return 6; if (fu.Has(x, y)) return 10; if (fp.Has(x, y)) return 11; if (kilo.Has(x, y)) return 12; return 0; }
    void Click(int a) {
        Awake(); bool was = menuOn; if (a != 6 && menuOn) { menuOn = false; Dirty(menu, 40 * k); } switch (a) {
        case 1: Submit(); break; case 13: Deny(); break; case 2: show = !show; SendMessageW(ep, EM_SETPASSWORDCHAR, show ? 0 : 0x25CF, 0); InvalidateRect(ep, nullptr, TRUE); SetFocus(ep); Typed(ep); Dirty(eye); break; case 3: Conceal(); if (g_host.other) g_host.other(); break; case 4: dark = !dark; RegPut(L"Light", !dark); Rebuild(); InvalidateRect(eu, nullptr, TRUE); InvalidateRect(ep, nullptr, TRUE); All(); break;
        case 5: ActivateKeyboardLayout((HKL)HKL_NEXT, KLF_SETFORPROCESS); Dirty(bKeys); break; case 6: menuOn = !was; Dirty(menu, 40 * k); break; case 7: Power(true); break; case 8: Power(false); break; case 10: SetFocus(eu); break; case 11: SetFocus(ep); break; case 12: if (!busy && !good) Mood("dance", 4000); break; }
    }
    void Conceal() { okAt = okEnd = sentAt = 0; hidden = true; menuOn = false; SetWindowTextW(ep, L""); ShowWindow(h, SW_HIDE); }
    void Reveal() { if (!hidden) return; hidden = false; busy = good = false; EnableWindow(eu, TRUE); EnableWindow(ep, TRUE); err = L""; Mood("wave", 3200); Greeting(); Awake(); Layout(); ShowWindow(h, SW_SHOW); Front(); SetFocus(GetWindowTextLengthW(eu) ? ep : eu); All(); }
    void Tab(bool back2) { Box* s[] = { &fu, &fp, g_uac ? &no : &btn, g_uac ? &btn : &other, &other }; int cnt = g_uac ? 5 : 4; int i = GetFocus() == eu ? 0 : GetFocus() == ep ? 1 : -1; for (int j = 2; j < cnt; j++) if (focus && focus == s[j]) i = j; i = i < 0 ? 0 : (i + (back2 ? cnt - 1 : 1)) % cnt; focus = nullptr; if (i == 0) SetFocus(eu); else if (i == 1) SetFocus(ep); else { SetFocus(h); focus = s[i]; } Dirty(card); }
} *ui;

LRESULT CALLBACK EditProc(HWND e, UINT m, WPARAM w, LPARAM l, UINT_PTR, DWORD_PTR) {
    switch (m) {
    case WM_CHAR: if (w == VK_RETURN || w == VK_TAB || w == VK_ESCAPE) return 0; break;
    case WM_KEYDOWN: ui->Awake(); if (w == VK_ESCAPE && g_uac) { ui->Deny(); return 0; } if (w == VK_RETURN) { if (e == ui->eu && !GetWindowTextLengthW(ui->ep)) SetFocus(ui->ep); else ui->Submit(); return 0; } if (w == VK_TAB) { ui->Tab(GetKeyState(VK_SHIFT) < 0); return 0; } break;
    case WM_SETFOCUS: ui->focus = nullptr; ui->Dirty(ui->card); if (e == ui->eu) SendMessageW(e, EM_SETSEL, 0, -1); ui->Rest(); break;
    case WM_KILLFOCUS: ui->Dirty(ui->card); break;
    case WM_PAINT: { LRESULT r = DefSubclassProc(e, m, w, l); if (!GetWindowTextLengthW(e)) { HDC dc = GetDC(e); RECT rc; GetClientRect(e, &rc); SelectObject(dc, ui->fe); SetBkMode(dc, TRANSPARENT); UINT32 c = ui->t.muted; SetTextColor(dc, RGB(c >> 16 & 255, c >> 8 & 255, c & 255)); DrawTextW(dc, e == ui->eu ? L"User name" : L"Password", -1, &rc, DT_LEFT | DT_TOP | DT_SINGLELINE | DT_NOPREFIX); ReleaseDC(e, dc); } return r; }
    }
    return DefSubclassProc(e, m, w, l);
}

LRESULT CALLBACK Proc(HWND h, UINT m, WPARAM w, LPARAM l) {
    if (!ui || (ui->h && ui->h != h)) return DefWindowProcW(h, m, w, l);
    switch (m) {
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: { PAINTSTRUCT ps; HDC dc = BeginPaint(h, &ps); if (ui->back.px && ps.rcPaint.right > ps.rcPaint.left) ui->Paint(dc, ps.rcPaint); EndPaint(h, &ps); return 0; }
    case WM_TIMER: ui->Tick(); return 0;
    case WM_CTLCOLOREDIT: case WM_CTLCOLORSTATIC: { UINT32 c = ui->t.text; SetTextColor((HDC)w, RGB(c >> 16 & 255, c >> 8 & 255, c & 255)); c = ui->t.bg; SetBkColor((HDC)w, RGB(c >> 16 & 255, c >> 8 & 255, c & 255)); return (LRESULT)ui->bgBrush; }
    case WM_COMMAND: if (HIWORD(w) == EN_CHANGE) { HWND e = (HWND)l; if (!GetWindowTextLengthW(e) || GetWindowTextLengthW(e) == 1) InvalidateRect(e, nullptr, TRUE); if (IsWindowEnabled(e)) ui->Typed(e); } return 0;
    case WM_MOUSEMOVE: { int a = ui->At((float)GET_X_LPARAM(l), (float)GET_Y_LPARAM(l)); if (GetTickCount64() - ui->last > 1000) ui->Awake(); if (a != ui->hot) { ui->hot = a; if (!ui->hidden) { ui->Dirty(ui->eye); ui->Dirty(ui->other); ui->Dirty(ui->bTheme); ui->Dirty(ui->bKeys); ui->Dirty(ui->bPower); if (ui->menuOn) ui->Dirty(ui->menu, 40 * ui->k); } } SetCursor(LoadCursorW(nullptr, a == 10 || a == 11 ? (LPCWSTR)IDC_IBEAM : a && a != 12 ? (LPCWSTR)IDC_HAND : (LPCWSTR)IDC_ARROW)); return 0; }
    case WM_SETCURSOR: if (LOWORD(l) == HTCLIENT && (HWND)w == h) return TRUE; break;
    case WM_LBUTTONDOWN: { int a = ui->At((float)GET_X_LPARAM(l), (float)GET_Y_LPARAM(l)); SetCapture(h); if (a == 1) { ui->down = true; ui->Dirty(ui->btn); } else if (a == 13) { ui->downNo = true; ui->Dirty(ui->no); } else { ReleaseCapture(); ui->Click(a); } return 0; }
    case WM_LBUTTONUP: { if (GetCapture() == h) ReleaseCapture(); if (ui->downNo) { ui->downNo = false; ui->Dirty(ui->no); if (ui->At((float)GET_X_LPARAM(l), (float)GET_Y_LPARAM(l)) == 13) ui->Click(13); } if (ui->down) { ui->down = false; ui->Dirty(ui->btn); if (ui->At((float)GET_X_LPARAM(l), (float)GET_Y_LPARAM(l)) == 1) ui->Click(1); } return 0; }
    case WM_KEYDOWN: ui->Awake(); if (w == VK_ESCAPE && g_uac) { ui->Deny(); return 0; } if (w == VK_TAB) { ui->Tab(GetKeyState(VK_SHIFT) < 0); return 0; } if (w == VK_RETURN || w == VK_SPACE) { if (ui->focus == &ui->other) ui->Click(3); else if (ui->focus == &ui->btn) ui->Submit(); else if (ui->focus == &ui->no) ui->Deny(); return 0; } break;
    case WM_CHAR: if (w > 32 && !ui->busy && !ui->focus) { HWND e = GetWindowTextLengthW(ui->eu) ? ui->ep : ui->eu; SetFocus(e); SendMessageW(e, WM_CHAR, w, l); } return 0;
    case WM_DISPLAYCHANGE: case WM_DPICHANGED: ui->Layout(); ui->All(); return 0;
    case WM_CLOSE: return 0;
    case WM_G_RESULT: { std::unique_ptr<Res> r((Res*)l); ui->Done(*r); return 0; }
    case WM_G_ASK: { std::unique_ptr<OverlayAsk> a((OverlayAsk*)l); ui->ask = *a; ui->asked = true; if (a->account != L"") { SetWindowTextW(ui->eu, a->account.c_str()); SetFocus(ui->ep); } ui->Mood(a->known ? "attentive" : "dizzy", 2600); ui->Greeting(); ui->All(); return 0; }
    case WM_G_SHOW: ui->Reveal(); return 0;
    case WM_G_HIDE: ui->Conceal(); return 0;
    case WM_G_END: DestroyWindow(h); return 0;
    case WM_DESTROY: KillTimer(h, 1); PostQuitMessage(0); return 0;
    }
    return DefWindowProcW(h, m, w, l);
}

DWORD WINAPI Watch(void*) { while (g_run) { Sleep(1000); ULONGLONG b = g_beat; if (g_run && b && GetTickCount64() - b > 15000 && !g_test) TerminateProcess(GetCurrentProcess(), 1); } return 0; }        // a frozen picture may never keep anyone out: Windows starts its sign-in screen again

DWORD WINAPI Main(void*) {
    if (g_uac && !g_test) Uac::Join();
    SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); ULONG_PTR tok; GdiplusStartupInput in; if (GdiplusStartup(&tok, &in, nullptr) != Ok) return 1; {
        Ui u; ui = &u; u.dark = !RegNum(L"Light", 0); u.havePak = u.pak.Open(); WNDCLASSW wc = {}; wc.lpfnWndProc = Proc; wc.hInstance = g_dll; wc.lpszClassName = L"NexusSignIn"; wc.hCursor = LoadCursorW(nullptr, (LPCWSTR)IDC_ARROW); RegisterClassW(&wc); u.started = u.last = u.moodAt = GetTickCount64();
        HWND h = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, L"NexusSignIn", L"KILO-Shell sign-in", WS_POPUP | WS_CLIPCHILDREN, 0, 0, 10, 10, nullptr, nullptr, g_dll, nullptr); if (h) {
            u.h = h; g_wnd = h; u.eu = CreateWindowExW(0, L"EDIT", L"", WS_CHILD | WS_VISIBLE | ES_AUTOHSCROLL, 0, 0, 10, 10, h, (HMENU)1, g_dll, nullptr); u.ep = CreateWindowExW(0, L"EDIT", L"", WS_CHILD | WS_VISIBLE | ES_AUTOHSCROLL | ES_PASSWORD, 0, 0, 10, 10, h, (HMENU)2, g_dll, nullptr); SendMessageW(u.eu, EM_SETLIMITTEXT, 256, 0); SendMessageW(u.ep, EM_SETLIMITTEXT, 256, 0); SendMessageW(u.ep, EM_SETPASSWORDCHAR, 0x25CF, 0); SetWindowSubclass(u.eu, EditProc, 1, 0); SetWindowSubclass(u.ep, EditProc, 1, 0);
            if (!g_uac && !RegNumPolicy()) { const wchar_t* L = L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Authentication\\LogonUI"; wstring sam = RegStr(L, L"LastLoggedOnSAMUser"); u.who = RegStr(L, L"LastLoggedOnDisplayName"); wstring dom = RegStr(L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon", L"DefaultDomainName"); size_t s = sam.find(L'\\'); if (s != wstring::npos && _wcsicmp(sam.substr(0, s).c_str(), dom.c_str()) == 0) sam = sam.substr(s + 1); SetWindowTextW(u.eu, sam.c_str()); }
            u.err = L""; u.Mood("dance"); u.Greeting(); if (!g_uac) { wstring k = Kept(); if (k != L"") { u.err = k; u.Mood("dizzy", 2600); u.Say(L"Hmm, that didn't work."); } } u.Clock(); u.Layout(); ShowWindow(h, SW_SHOW); u.Front(); SetFocus(GetWindowTextLengthW(u.eu) ? u.ep : u.eu); SetTimer(h, 1, 50, nullptr); g_beat = GetTickCount64(); MSG m; while (GetMessageW(&m, nullptr, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); }
        }
        g_wnd = nullptr; u.cache.clear(); ui = nullptr; if (u.fe) DeleteObject(u.fe); if (u.bgBrush) DeleteObject(u.bgBrush); if (u.pak.p) UnmapViewOfFile(u.pak.p);
    } UnregisterClassW(L"NexusSignIn", g_dll); GdiplusShutdown(tok); return 0;
}
}

namespace Overlay {
bool StartAsk(HINSTANCE dll, OverlayHost host, bool test) { g_uac = true; return Start(dll, host, false, test); }
void Ask(const OverlayAsk& a) { for (int i = 0; i < 100 && !g_wnd; i++) Sleep(20); if (HWND h = g_wnd) { auto* p = new OverlayAsk(a); if (!PostMessageW(h, WM_G_ASK, 0, (LPARAM)p)) delete p; } }
bool Start(HINSTANCE dll, OverlayHost host, bool unlock, bool test) { if (g_run) return true; g_dll = dll; g_host = host; g_unlock = unlock; g_test = test; g_beat = 0; g_run = true; g_thread = CreateThread(nullptr, 0, Main, nullptr, 0, &g_tid); if (!g_thread) { g_run = false; return false; } CloseHandle(CreateThread(nullptr, 0, Watch, nullptr, 0, nullptr)); return true; }
void Stop() { if (!g_run) return; g_run = false; if (HWND h = g_wnd) PostMessageW(h, WM_G_END, 0, 0); if (g_thread) { WaitForSingleObject(g_thread, 4000); CloseHandle(g_thread); g_thread = nullptr; } }
void Show() { if (HWND h = g_wnd) PostMessageW(h, WM_G_SHOW, 0, 0); }
void Hide() { if (HWND h = g_wnd) PostMessageW(h, WM_G_HIDE, 0, 0); }
void Taken() { g_taken = true; }
void Result(bool ok, const std::wstring& text) { if (!g_uac) Keep(ok ? L"" : text); if (HWND h = g_wnd) { auto* r = new Res{ ok, text }; if (!PostMessageW(h, WM_G_RESULT, 0, (LPARAM)r)) delete r; } }
}
