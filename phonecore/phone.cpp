// The sound side of a phone call: ICE, DTLS-SRTP and G.711 (libdatachannel), microphone and speakers (Windows Core Audio in the
// "communications" class, so Windows' own echo cancelling works). The signalling (SIP) is done by the shell in C#; it only passes
// session descriptions in and out. Sound frames are 20 ms at 8 kHz, as the phone system uses them.
#include <rtc/rtc.hpp>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <random>
#include <thread>
#ifdef _WIN32
#include <initguid.h>
#include <windows.h>
#include <audioclient.h>
#include <avrt.h>
#include <mmdeviceapi.h>
#define API extern "C" __declspec(dllexport)
#else
#define API extern "C" __attribute__((visibility("default")))
#endif
namespace {
constexpr int N = 160;                                  // samples in 20 ms
using Frame = int16_t[N];
int16_t alaw(uint8_t a) { a ^= 0x55; int t = (a & 15) << 4, s = (a & 0x70) >> 4; t += s ? 0x108 : 8; if (s > 1) t <<= s - 1; return int16_t(a & 0x80 ? t : -t); }
int16_t ulaw(uint8_t u) { u = ~u; int t = (((u & 15) << 3) + 0x84) << ((u & 0x70) >> 4); return int16_t(u & 0x80 ? 0x84 - t : t - 0x84); }
uint8_t toA(int p) { int m = 0xD5; if (p < 0) { m = 0x55; p = -p - 1; } if (p > 32767) p = 32767; int s = 0; for (int x = p >> 8; x; x >>= 1) s++; int v = s ? (s << 4) | ((p >> (s + 3)) & 15) : p >> 4; return uint8_t(v ^ m); }
uint8_t toU(int p) { int m = 0xFF; if (p < 0) { m = 0x7F; p = -p; } if (p > 32635) p = 32635; p += 0x84; int s = 0; for (int x = p >> 8; x; x >>= 1) s++; return uint8_t(((s << 4) | ((p >> (s + 3)) & 15)) ^ m); }
uint32_t rnd() { static std::random_device d; static std::mutex m; std::lock_guard<std::mutex> l(m); return d(); }

struct Call {
    std::shared_ptr<rtc::PeerConnection> pc; std::shared_ptr<rtc::Track> track; std::mutex mx;
    std::atomic<int> state{0}, codec{8}, dtmfType{101}, sent{0}, got{0}, lost{0}; std::atomic<bool> ready{false}, open{false}, muted{false}, held{false}; std::atomic<float> in{0}, out{0};
    uint32_t ssrc = rnd(), ts = rnd(); uint16_t seq = uint16_t(rnd()); bool first = true;
    std::map<uint32_t, std::vector<uint8_t>> jitter; uint32_t next = 0, high = 0; bool playing = false; int idle = 0; int16_t last[N]{};      // received sound, by running number
    int key = -1, step = 0; uint32_t keyTs = 0; std::string keys;                                                                       // key presses still to send

    void packet(int pt, bool mark, uint32_t t, const uint8_t* d, size_t n) {
        rtc::binary b(12 + n); auto* p = reinterpret_cast<uint8_t*>(b.data()); p[0] = 0x80; p[1] = uint8_t(pt | (mark ? 0x80 : 0)); p[2] = uint8_t(seq >> 8); p[3] = uint8_t(seq); seq++;
        for (int i = 0; i < 4; i++) { p[4 + i] = uint8_t(t >> (24 - 8 * i)); p[8 + i] = uint8_t(ssrc >> (24 - 8 * i)); } memcpy(p + 12, d, n);
        try { track->send(std::move(b)); sent++; } catch (...) { }
    }
    void send(const int16_t* pcm) {                       // every 20 ms
        std::lock_guard<std::mutex> l(mx); if (!open || !track) return; ts += N;
        if (key < 0 && !keys.empty()) { static const std::string all = "0123456789*#"; key = int(all.find(keys[0])); keys.erase(0, 1); step = 0; keyTs = ts; }
        if (key >= 0) {                                   // RFC 4733: 160 ms per key, the end three times, then a short pause
            if (step < 11) { bool end = step >= 8; int dur = N * (end ? 8 : step + 1); uint8_t d[4] = {uint8_t(key), uint8_t((end ? 0x80 : 0) | 10), uint8_t(dur >> 8), uint8_t(dur)}; packet(dtmfType, step == 0, keyTs, d, 4); }
            if (++step >= 16) key = -1; return;
        }
        bool quiet = muted || held || !pcm; uint8_t d[N]; float e = 0; for (int i = 0; i < N; i++) { int s = quiet ? 0 : pcm[i]; e += float(s) * s; d[i] = codec == 0 ? toU(s) : toA(s); } in = std::sqrt(e / N) / 32768;
        packet(codec, first, ts, d, N); first = false;
    }
    void receive(const uint8_t* p, size_t n) {
        if (n < 13 || (p[0] >> 6) != 2) return; int pt = p[1] & 127; if (pt >= 64 && pt <= 95) return; size_t h = 12 + 4 * (p[0] & 15); if (p[0] & 16) { if (n < h + 4) return; h += 4 + 4 * (p[h + 2] << 8 | p[h + 3]); } size_t end = n; if (p[0] & 32) end -= p[n - 1]; if (h >= end || end > n) return;
        if (pt != 0 && pt != 8) return; got++; std::lock_guard<std::mutex> l(mx); uint16_t s = uint16_t(p[2] << 8 | p[3]); if (!high) high = 0x10000u + s; uint32_t x = (high & ~0xFFFFu) | s; if (int32_t(x - high) > 32768) x -= 0x10000; else if (int32_t(high - x) > 32768) x += 0x10000;
        if (x + 500 < high || x > high + 500) { jitter.clear(); playing = false; high = 0x10000u + s; x = high; }         // the other side started again (transfer, voicemail)
        if (x > high) high = x; if (playing && x < next) return; std::vector<uint8_t> v(end - h + 1); v[0] = uint8_t(pt); memcpy(v.data() + 1, p + h, end - h); jitter[x] = std::move(v); if (jitter.size() > 50) jitter.erase(jitter.begin());
    }
    void mix(int32_t* sum) {                              // every 20 ms
        std::lock_guard<std::mutex> l(mx); int16_t f[N]{}; if (!playing) { if (jitter.size() < 3) { out = 0; return; } playing = true; next = jitter.begin()->first; idle = 0; }
        if (jitter.size() > 9) { while (jitter.size() > 4) jitter.erase(jitter.begin()); next = jitter.begin()->first; }       // too far behind: catch up
        auto it = jitter.find(next); if (it != jitter.end()) { auto& v = it->second; for (size_t i = 1; i < v.size() && i <= N; i++) f[i - 1] = v[0] == 0 ? ulaw(v[i]) : alaw(v[i]); memcpy(last, f, sizeof f); jitter.erase(it); next++; idle = 0; }
        else { idle++; if (jitter.empty()) { if (idle > 5) { playing = false; } } else { lost++; next++; } for (int i = 0; i < N; i++) f[i] = last[i] = int16_t(last[i] * (idle > 4 ? 0 : 0.6f)); }       // a gap: let the last sound fade
        float e = 0; for (int i = 0; i < N; i++) { e += float(f[i]) * f[i]; if (!held) sum[i] += f[i]; } out = std::sqrt(e / N) / 32768;
    }
    void wire(std::shared_ptr<rtc::Track> t) { track = t; t->onOpen([this] { open = true; }); t->onClosed([this] { open = false; }); t->onMessage([this](rtc::binary b) { receive(reinterpret_cast<const uint8_t*>(b.data()), b.size()); }, nullptr); }
};
std::mutex gate; std::map<int, std::shared_ptr<Call>> calls; int ids = 0; std::atomic<int> trouble{0}; std::atomic<bool> run{false}; std::thread &mic = *new std::thread, &speaker = *new std::thread;        // never destroyed: the program may end during a call
std::vector<std::shared_ptr<Call>> all() { std::lock_guard<std::mutex> l(gate); std::vector<std::shared_ptr<Call>> v; for (auto& c : calls) v.push_back(c.second); return v; }
std::shared_ptr<Call> get(int h) { std::lock_guard<std::mutex> l(gate); auto i = calls.find(h); return i == calls.end() ? nullptr : i->second; }
void spoken(const int16_t* f) { for (auto& c : all()) c->send(f); }
void heard(Frame f) { int32_t s[N]{}; for (auto& c : all()) c->mix(s); for (int i = 0; i < N; i++) f[i] = int16_t(s[i] > 32767 ? 32767 : s[i] < -32768 ? -32768 : s[i]); }
struct Beat { std::chrono::steady_clock::time_point t = std::chrono::steady_clock::now(); void wait() { t += std::chrono::milliseconds(20); std::this_thread::sleep_until(t); } };
#ifdef _WIN32
template <class T> struct Com { T* p = nullptr; ~Com() { if (p) p->Release(); } T* operator->() { return p; } T** operator&() { return &p; } };
// Opens the default device for calls and keeps it filled or emptied until it goes away. The result says why it ended.
HRESULT sound(bool rec) {
    Com<IMMDeviceEnumerator> e; HRESULT r = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&e)); if (FAILED(r)) return r; Com<IMMDevice> d; r = e->GetDefaultAudioEndpoint(rec ? eCapture : eRender, eCommunications, &d); if (FAILED(r)) return r;
    LPWSTR id = nullptr; d->GetId(&id); std::wstring mine = id ? id : L""; CoTaskMemFree(id);
    Com<IAudioClient2> c; r = d->Activate(__uuidof(IAudioClient2), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&c)); if (FAILED(r)) return r; AudioClientProperties pr{}; pr.cbSize = sizeof pr; pr.eCategory = AudioCategory_Communications; c->SetClientProperties(&pr);
    WAVEFORMATEX w{WAVE_FORMAT_PCM, 1, 8000, 16000, 2, 16, 0}; HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr); struct Shut { HANDLE h; ~Shut() { CloseHandle(h); } } shut{ev};
    r = c->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_EVENTCALLBACK | 0x80000000 | 0x08000000, 1000000, 0, &w, nullptr); if (FAILED(r)) return r; c->SetEventHandle(ev); UINT32 size = 0; c->GetBufferSize(&size);        // let Windows convert to the device's own format
    Com<IAudioCaptureClient> in; Com<IAudioRenderClient> out; r = rec ? c->GetService(IID_PPV_ARGS(&in)) : c->GetService(IID_PPV_ARGS(&out)); if (FAILED(r)) return r; r = c->Start(); if (FAILED(r)) return r; trouble &= rec ? ~3 : ~4; DWORD ti = 0; HANDLE av = AvSetMmThreadCharacteristicsW(L"Pro Audio", &ti);
    std::vector<int16_t> q; Frame f; auto check = std::chrono::steady_clock::now(); while (run && SUCCEEDED(r)) {
        WaitForSingleObject(ev, 200);
        if (rec) { UINT32 n = 0; while (SUCCEEDED(r = in->GetNextPacketSize(&n)) && n) { BYTE* b; DWORD fl; if (FAILED(r = in->GetBuffer(&b, &n, &fl, nullptr, nullptr))) break; auto* s = reinterpret_cast<int16_t*>(b); if (fl & AUDCLNT_BUFFERFLAGS_SILENT) q.insert(q.end(), n, 0); else q.insert(q.end(), s, s + n); in->ReleaseBuffer(n); } while (q.size() >= N) { spoken(q.data()); q.erase(q.begin(), q.begin() + N); } }
        else { UINT32 pad = 0; if (FAILED(r = c->GetCurrentPadding(&pad))) break; while (pad + N <= 480 && pad + N <= size) { BYTE* b; if (FAILED(r = out->GetBuffer(N, &b))) break; heard(f); memcpy(b, f, sizeof f); r = out->ReleaseBuffer(N, 0); pad += N; } }
        if (std::chrono::steady_clock::now() - check > std::chrono::seconds(1)) { check = std::chrono::steady_clock::now(); Com<IMMDevice> x; LPWSTR i2 = nullptr; if (SUCCEEDED(e->GetDefaultAudioEndpoint(rec ? eCapture : eRender, eCommunications, &x)) && SUCCEEDED(x->GetId(&i2))) { bool same = mine == i2; CoTaskMemFree(i2); if (!same) break; } }      // a headset was plugged in: use it
    }
    c->Stop(); if (av) AvRevertMmThreadCharacteristics(av); return r;
}
void device(bool rec) {
    CoInitializeEx(nullptr, COINIT_MULTITHREADED); while (run) { HRESULT r = sound(rec); if (!run) break; if (FAILED(r)) trouble |= rec ? (r == E_ACCESSDENIED ? 2 : 1) : 4; else continue;
        Beat t; Frame f; for (int i = 0; i < 100 && run; i++) { if (rec) spoken(nullptr); else heard(f); t.wait(); } }        // no device: the call goes on, silent on this side, and tries again every two seconds
    CoUninitialize();
}
#else
void device(bool rec) { Beat t; Frame f; double a = 0; while (run) { if (rec) { for (auto& s : f) { s = int16_t(8000 * std::sin(a)); a += 2 * M_PI * 440 / 8000; } spoken(f); } else heard(f); t.wait(); } }       // test computer: a tone instead of a microphone
#endif
void start() { if (run.exchange(true)) return; trouble = 0; mic = std::thread(device, true); speaker = std::thread(device, false); }
void stop() { if (!run.exchange(false)) return; mic.join(); speaker.join(); }
int guard(std::function<int()> f) { try { return f(); } catch (...) { return -1; } }
void learn(Call& c, const std::string& sdp) {              // which of the two codecs, and the number for key presses, the other side chose
    rtc::Description d(sdp, rtc::Description::Type::Answer); for (int i = 0; i < d.mediaCount(); i++) { auto any = d.media(i); auto m = std::get_if<rtc::Description::Media*>(&any); if (!m) continue; bool found = false;
        for (int pt : (*m)->payloadTypes()) { if (!found && (pt == 0 || pt == 8)) { c.codec = pt; found = true; } auto* r = (*m)->rtpMap(pt); if (r && r->format == "telephone-event" && r->clockRate == 8000) c.dtmfType = pt; } return; }
}
}
/// A new call. offer = "" makes our own offer, otherwise this answers the given one. Gives a number, or -1.
API int gp_open(const char* offer) {
    return guard([&] {
        rtc::Configuration cfg; cfg.disableAutoNegotiation = true; cfg.forceMediaTransport = true; auto c = std::make_shared<Call>(); c->pc = std::make_shared<rtc::PeerConnection>(cfg); auto* p = c.get();
        c->pc->onStateChange([p](rtc::PeerConnection::State s) { p->state = s == rtc::PeerConnection::State::Connected ? 2 : s == rtc::PeerConnection::State::Failed ? 3 : s == rtc::PeerConnection::State::Closed ? 4 : 1; });
        c->pc->onGatheringStateChange([p](rtc::PeerConnection::GatheringState s) { if (s == rtc::PeerConnection::GatheringState::Complete) p->ready = true; });
        std::string mid = "0", in = offer ? offer : ""; int tel = 101; if (!in.empty()) { learn(*c, in); tel = c->dtmfType; rtc::Description d(in, rtc::Description::Type::Offer); if (d.mediaCount() < 1) return -1; auto m = d.media(0); if (auto x = std::get_if<rtc::Description::Media*>(&m)) mid = (*x)->mid(); c->pc->setRemoteDescription(d); }
        rtc::Description::Audio a(mid, rtc::Description::Direction::SendRecv); if (c->codec == 0) { a.addPCMUCodec(0); a.addPCMACodec(8); } else { a.addPCMACodec(8); a.addPCMUCodec(0); } rtc::Description::Media::RtpMap t(std::to_string(tel) + " telephone-event/8000"); t.fmtps.push_back("0-15"); a.addRtpMap(t); a.addSSRC(c->ssrc, "nexus", "nexus", "sound");
        c->wire(c->pc->addTrack(a)); c->pc->setLocalDescription(in.empty() ? rtc::Description::Type::Offer : rtc::Description::Type::Answer); int id; { std::lock_guard<std::mutex> l(gate); id = ++ids; calls[id] = c; } start(); return id;
    });
}
/// Our session description once it is complete: its length, 0 while it is being made.
API int gp_local(int h, char* buf, int size) { return guard([&] { auto c = get(h); if (!c || !c->ready) return c ? 0 : -1; auto d = c->pc->localDescription(); if (!d) return 0; std::string s = std::string(*d); if (int(s.size()) >= size) return -1; memcpy(buf, s.c_str(), s.size() + 1); return int(s.size()); }); }
/// The other side's answer to our offer.
API int gp_answer(int h, const char* sdp) { return guard([&] { auto c = get(h); if (!c) return -1; learn(*c, sdp); c->pc->setRemoteDescription(rtc::Description(sdp, rtc::Description::Type::Answer)); return 0; }); }
API void gp_mute(int h, int on) { if (auto c = get(h)) c->muted = on != 0; }
API void gp_hold(int h, int on) { if (auto c = get(h)) c->held = on != 0; }
API void gp_key(int h, int key) { if (auto c = get(h)) { std::lock_guard<std::mutex> l(c->mx); if (strchr("0123456789*#", key) && key && c->keys.size() < 40) c->keys.push_back(char(key)); } }
/// 0 new, 1 connecting, 2 connected, 3 failed, 4 closed. n: sent, received, lost, codec; v: loudness here and there (0..1).
API int gp_stats(int h, int* n, float* v) { auto c = get(h); if (!c) return 4; n[0] = c->sent; n[1] = c->got; n[2] = c->lost; n[3] = c->codec; v[0] = c->in; v[1] = c->out; return c->state; }
/// 1 no microphone, 2 the microphone is blocked in Windows' settings, 4 no speakers (added up).
API int gp_trouble() { return run ? trouble.load() : 0; }
API void gp_close(int h) { std::shared_ptr<Call> c; bool last; { std::lock_guard<std::mutex> l(gate); auto i = calls.find(h); if (i == calls.end()) return; c = i->second; calls.erase(i); last = calls.empty(); } guard([&] { if (c->track) c->track->resetCallbacks(); c->pc->resetCallbacks(); c->pc->close(); return 0; }); if (last) stop(); }
