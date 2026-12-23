// Two calls on this computer talk to each other: sound must arrive in both directions, stop when muted, and survive losing one side.
#include <chrono>
#include <cstdio>
#include <string>
#include <thread>
extern "C" { int gp_open(const char*); int gp_local(int, char*, int); int gp_answer(int, const char*); void gp_mute(int, int); void gp_hold(int, int); void gp_key(int, int); int gp_stats(int, int*, float*); int gp_trouble(); void gp_close(int); }
static int bad = 0; static void ok(const char* what, bool v) { printf("%s %s\n", v ? "ok  " : "FAIL", what); bad += !v; }
static void nap(int ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); }
static std::string local(int h) { static char b[20000]; for (int i = 0; i < 100; i++) { int n = gp_local(h, b, sizeof b); if (n > 0) return std::string(b, n); if (n < 0) break; nap(50); } return ""; }
int main() {
    setbuf(stdout, nullptr);
    int a = gp_open(""); auto offer = local(a); ok("offer", offer.find("PCMA/8000") != std::string::npos && offer.find("telephone-event") != std::string::npos); printf("%s\n", offer.c_str());
    int b = gp_open(offer.c_str()); auto ans = local(b); ok("answer", ans.find("a=setup:active") != std::string::npos); ok("accepted", gp_answer(a, ans.c_str()) == 0); int n[4]; float v[2]; for (int i = 0; i < 60 && gp_stats(a, n, v) != 2; i++) nap(50); ok("connected", gp_stats(a, n, v) == 2);
    nap(2000); int s = gp_stats(a, n, v); printf("a: state %d sent %d got %d lost %d codec %d in %.3f out %.3f\n", s, n[0], n[1], n[2], n[3], v[0], v[1]); ok("sound a", n[1] > 80 && v[1] > 0.1 && n[2] < 3); gp_stats(b, n, v); ok("sound b", n[1] > 80 && v[1] > 0.1);
    gp_mute(a, 1); nap(400); gp_stats(b, n, v); ok("muted", v[1] < 0.002); gp_stats(a, n, v); ok("still hears", v[1] > 0.1); gp_mute(a, 0); gp_key(a, '5'); nap(900); gp_stats(b, n, v); ok("sound after a key", v[1] > 0.1);
    gp_close(b); nap(300); gp_stats(a, n, v); ok("silence after the other side left", v[1] < 0.002); gp_close(a); ok("unknown call", gp_open("nonsense") == -1 && gp_stats(a, n, v) == 4); ok("again", gp_open("") > 0); return bad;
}
