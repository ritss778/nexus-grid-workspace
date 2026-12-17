import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BASE } from "../api";
import { isMusicAllowedUser } from "../lib/musicAllow";
import { useApp } from "../store";
import { Slider } from "../motion";
import { Icon } from "./bits";

export { isMusicAllowedUser };

type Src = { type: "video" | "playlist"; id: string; v?: string; title?: string };
type Saved = { type: "video" | "playlist"; id: string; v?: string; title: string };
type YTPlaylist = { id: string; title: string; n?: number; thumb?: string };
type MediaMe = { yt?: boolean; gcid?: string; user?: string };

interface YTPersist {
  src: { type: "video" | "playlist"; id: string; v?: string } | null;
  srcKey?: string;
  saved: Saved[];
  vol: number;
  idx: number;
  pos: number;
  shuffle: boolean;
  open: boolean;
  speed: number;
  loop: "off" | "all" | "one";
  sleepM: number;
  sleepAt?: number;
  pip?: { x: number; y: number };
}

interface YTPlayerInstance {
  playVideo(): void;
  pauseVideo(): void;
  stopVideo?(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  nextVideo(): void;
  previousVideo(): void;
  playVideoAt(i: number): void;
  setVolume(v: number): void;
  isMuted(): boolean;
  mute(): void;
  unMute(): void;
  setPlaybackRate(r: number): void;
  setShuffle(b: boolean): void;
  setLoop(b: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlaylistIndex(): number;
  getPlaylist(): string[] | null;
  getVideoData(): { video_id?: string; title?: string; author?: string } | null;
  loadVideoById(o: { videoId: string; startSeconds?: number }): void;
  cueVideoById(o: { videoId: string; startSeconds?: number }): void;
  loadPlaylist(o: { listType: string; list: string; index?: number; startSeconds?: number }): void;
  cuePlaylist(o: { listType: string; list: string; index?: number; startSeconds?: number }): void;
  destroy(): void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        id: string,
        opts: {
          width: string;
          height: string;
          host: string;
          playerVars: Record<string, unknown>;
          events: {
            onReady?: () => void;
            onStateChange?: (e: { data: number }) => void;
            onError?: (e: { data: number }) => void;
          };
        }
      ) => YTPlayerInstance;
    };
    onYouTubeIframeAPIReady?: () => void;
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (opts: {
            client_id: string;
            scope: string;
            callback: (r: { access_token?: string; error?: string }) => void;
            error_callback: (e: { message?: string }) => void;
          }) => { requestAccessToken: () => void };
        };
      };
    };
  }
}

const DEF: YTPersist = { src: null, saved: [], vol: 70, idx: 0, pos: 0, shuffle: false, open: false, speed: 1, loop: "off", sleepM: 0 };

function loadLS(): YTPersist {
  try {
    return Object.assign({}, DEF, JSON.parse(localStorage.getItem("ga-yt") || "{}"));
  } catch {
    return { ...DEF };
  }
}

function saveLS(v: YTPersist) {
  try {
    localStorage.setItem("ga-yt", JSON.stringify(v));
  } catch {
    /* private mode */
  }
}

function fmtTime(s: number): string {
  const sec = Math.max(0, Math.round(s || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const r = String(sec % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

function parseYouTubeLink(text: string): Src | null {
  let raw = String(text || "").trim();
  if (!raw) return null;
  const urlMatch = raw.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch) raw = urlMatch[0];
  let v: string | null = null;
  let list: string | null = null;
  try {
    const u = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`);
    if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/.test(u.hostname)) {
      list = u.searchParams.get("list");
      v = u.searchParams.get("v");
      if (!v && u.hostname.endsWith("youtu.be")) v = u.pathname.slice(1).split("/")[0] || null;
      const m = u.pathname.match(/^\/(shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
      if (!v && m) v = m[2];
    }
  } catch {
    /* inspect raw id */
  }
  if (!v && !list) {
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) v = raw;
    else if (/^(PL|OLAK5uy_|RD|UU|LL|LM|FL)[A-Za-z0-9_-]{0,60}$/.test(raw)) list = raw;
  }
  if (v && !/^[A-Za-z0-9_-]{11}$/.test(v)) v = null;
  if (list && !/^[A-Za-z0-9_-]{2,64}$/.test(list)) list = null;
  // Auto-generated Mix/Radio playlists (RD...) frequently refuse third-party embeds; prefer playing the seed video
  if (list && /^RD/i.test(list) && v) return { type: "video", id: v };
  return list ? { type: "playlist", id: list, ...(v ? { v } : {}) } : v ? { type: "video", id: v } : null;
}

const thumb = (id?: string) => (id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : "");

class MusicController {
  me: MediaMe = {};
  meLoaded = false;
  persist: YTPersist = loadLS();
  now = { id: "", title: "", author: "", state: -1, cur: 0, dur: 0, at: 0 };
  queue: string[] = [];
  titles: Record<string, { id: string; title: string; author: string }> = {};
  lists: YTPlaylist[] | null = null;
  oauthToken: string | null = null;
  muted = false;
  queueOnly = false;
  googleBusy = "";

  private player: YTPlayerInstance | null = null;
  private mountEl: HTMLElement | null = null;
  private ensuring: Promise<void> | null = null;
  private ready = false;
  private apiPromise: Promise<void> | null = null;
  private pendingPlay = false;
  private tickTimer = 0;
  private pollCount = 0;
  private sleepTimer = 0;
  private errorSkipTimer = 0;
  private cueCfgTimer = 0;
  private msKey = "";
  private listeners = new Set<() => void>();
  private snapVersion = 0;

  constructor() {
    this.init();
  }

  setMount(el: HTMLElement | null) {
    this.mountEl = el;
    if (el && this.me.yt && this.persist.src && !this.player && !this.ensuring) {
      this.ensurePlayer().catch(() => undefined);
    }
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.snapVersion;

  private emit() {
    this.snapVersion++;
    this.listeners.forEach(fn => fn());
  }

  private async init() {
    try {
      const r = await fetch(`${BASE}/svc/media/me`, { credentials: "same-origin" });
      this.me = r.ok ? await r.json() : {};
    } catch {
      this.me = {};
    }
    this.meLoaded = true;
    this.emit();
    if (this.me.yt && this.persist.src && this.mountEl) {
      this.ensurePlayer().catch(() => undefined);
    }
  }

  get allowed(): boolean {
    return !!this.me.yt;
  }

  get playing(): boolean {
    return this.now.state === 1 || this.now.state === 3;
  }

  get sleepLeftMin(): number {
    if (!this.persist.sleepAt || this.persist.sleepAt <= Date.now()) return 0;
    return Math.ceil((this.persist.sleepAt - Date.now()) / 60000);
  }

  livePosition(): number {
    let p = this.now.cur || 0;
    if (this.now.state === 1 && this.now.at) p += (performance.now() - this.now.at) / 1000;
    return this.now.dur ? Math.min(p, this.now.dur) : p;
  }

  private loadIframeApi(): Promise<void> {
    return (
      this.apiPromise ||
      (this.apiPromise = new Promise((ok, bad) => {
        if (window.YT?.Player) return ok();
        let settled = false;
        const done = (fn: () => void) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          fn();
        };
        const timer = window.setTimeout(() => {
          this.apiPromise = null;
          done(() => bad(new Error("YouTube player script timed out (check browser Shields or network)")));
        }, 9000);
        const prev = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => {
          prev?.();
          done(ok);
        };
        const s = document.createElement("script");
        s.src = "https://www.youtube.com/iframe_api";
        s.onerror = () => {
          this.apiPromise = null;
          done(() => bad(new Error("YouTube is blocked or unreachable from this network")));
        };
        document.head.appendChild(s);
      }))
    );
  }

  private destroyPlayerInstance() {
    window.clearInterval(this.tickTimer);
    this.tickTimer = 0;
    window.clearTimeout(this.errorSkipTimer);
    window.clearTimeout(this.cueCfgTimer);
    try {
      this.player?.destroy();
    } catch {
      /* ignore */
    }
    this.player = null;
    this.ready = false;
    if (this.mountEl) this.mountEl.innerHTML = "";
  }

  async ensurePlayer(): Promise<void> {
    if (!this.me.yt) return;
    if (this.player) return;
    if (this.ensuring) return this.ensuring;
    this.ensuring = (async () => {
      await this.loadIframeApi();
      const host = this.mountEl;
      if (!host || !host.isConnected || this.player) return;
      host.innerHTML = '<div id="ga-yt-frame"></div>';
      const src = this.persist.src;
      const pv: Record<string, unknown> = { playsinline: 1, rel: 0, origin: location.origin, enablejsapi: 1 };
      if (src?.type === "playlist") {
        pv.listType = "playlist";
        pv.list = src.id;
      }
      this.player = new window.YT!.Player("ga-yt-frame", {
        width: "100%",
        height: "100%",
        host: "https://www.youtube.com",
        ...(src?.type === "video" ? { videoId: src.id } : {}),
        playerVars: pv,
        events: {
          onReady: () => {
            this.ready = true;
            this.player?.setVolume(this.persist.vol);
            this.registerMediaSession();
            if (this.persist.src) this.cue(this.persist.src, this.pendingPlay);
            this.pendingPlay = false;
          },
          onStateChange: e => {
            this.now.state = e.data;
            if (e.data === 0 && (this.persist.loop === "one" || (this.persist.loop === "all" && this.queue.length <= 1))) {
              try {
                this.player?.seekTo(0, true);
                this.player?.playVideo();
              } catch {
                /* ignore */
              }
            }
            if (e.data === 1 && this.persist.speed && this.persist.speed !== 1) {
              try {
                this.player?.setPlaybackRate(this.persist.speed);
              } catch {
                /* ignore */
              }
            }
            clearInterval(this.tickTimer);
            this.tickTimer = 0;
            if (e.data === 1) this.tickTimer = window.setInterval(() => this.pollPlayer(), 500);
            this.pollPlayer();
            this.refreshQueue();
          },
          onError: e => {
            // If a playlist refuses embedding but has a seed video id, fall back to playing the video
            if (this.persist.src?.type === "playlist" && this.persist.src.v) {
              const fallback: Src = { type: "video", id: this.persist.src.v, title: this.now.title || undefined };
              this.persist.src = fallback;
              saveLS(this.persist);
              this.cue(fallback, true);
              return;
            }
            this.now.title =
              e.data === 100
                ? "This video is private or was removed"
                : e.data === 101 || e.data === 150
                ? "Owner disallowed embedded playback"
                : "YouTube couldn't play this track";
            this.now.author = this.queue.length > 1 ? "Skipping…" : "Tap External link to open on YouTube";
            this.emit();
            window.clearTimeout(this.errorSkipTimer);
            if (this.queue.length > 1) {
              this.errorSkipTimer = window.setTimeout(() => {
                try {
                  this.player?.nextVideo();
                } catch {
                  /* ignore */
                }
              }, 1500);
            }
          },
        },
      });
    })();
    try {
      await this.ensuring;
    } finally {
      this.ensuring = null;
    }
  }

  private cue(src: { type: "video" | "playlist"; id: string; v?: string }, play: boolean) {
    window.clearTimeout(this.errorSkipTimer);
    window.clearTimeout(this.cueCfgTimer);
    if (!this.ready || !this.player) return;
    if (src.type === "video") this.now.id = src.id;
    else if (src.v) this.now.id = src.v;
    const same = src.id === this.persist.srcKey;
    try {
      if (src.type === "playlist") {
        const fn = play ? "loadPlaylist" : "cuePlaylist";
        this.player[fn]({ listType: "playlist", list: src.id, index: same ? this.persist.idx || 0 : 0, startSeconds: same ? this.persist.pos || 0 : 0 });
      } else {
        const fn = play ? "loadVideoById" : "cueVideoById";
        this.player[fn]({ videoId: src.id, startSeconds: same ? this.persist.pos || 0 : 0 });
      }
      if (play) {
        try {
          this.player.playVideo();
        } catch {
          /* ignore */
        }
      }
      this.persist.srcKey = src.id;
      saveLS(this.persist);
      this.emit();
      this.cueCfgTimer = window.setTimeout(() => {
        try {
          this.player?.setShuffle(!!this.persist.shuffle);
          this.player?.setLoop(this.persist.loop === "all");
          this.pollPlayer();
        } catch {
          /* ignore */
        }
      }, 1200);
    } catch {
      /* ignore */
    }
  }

  async load(src: Src, play: boolean) {
    this.persist.src = { type: src.type, id: src.id, ...(src.v ? { v: src.v } : {}) };
    if (this.persist.srcKey !== src.id) {
      this.persist.idx = 0;
      this.persist.pos = 0;
    }
    this.now.id = src.type === "video" ? src.id : src.v || "";
    if (!this.persist.saved.some(x => x.id === src.id)) {
      this.persist.saved.unshift({ type: src.type, id: src.id, ...(src.v ? { v: src.v } : {}), title: src.title || "" });
      this.persist.saved = this.persist.saved.slice(0, 12);
    }
    saveLS(this.persist);
    this.queue = [];
    this.now.title = "Loading…";
    this.now.author = play ? "Tap ▶ inside video if autoplay is paused" : "";
    this.emit();
    try {
      if (!this.player) {
        this.pendingPlay = play;
        await this.ensurePlayer();
      } else if (this.ready) {
        this.cue(this.persist.src, play);
      } else {
        this.pendingPlay = play;
      }
    } catch (e) {
      this.now.title = (e as Error).message;
      this.now.author = "";
      this.emit();
    }
  }

  quit() {
    clearTimeout(this.sleepTimer);
    this.persist.sleepM = 0;
    this.persist.sleepAt = 0;
    try {
      this.player?.stopVideo?.();
    } catch {
      /* ignore */
    }
    this.destroyPlayerInstance();
    this.persist.src = null;
    this.persist.srcKey = undefined;
    this.persist.open = false;
    this.queueOnly = false;
    this.queue = [];
    this.pendingPlay = false;
    this.now = { id: "", title: "", author: "", state: -1, cur: 0, dur: 0, at: 0 };
    saveLS(this.persist);
    this.updateMediaSession();
    this.emit();
  }

  private pollPlayer() {
    if (!this.ready || !this.player) return;
    try {
      const d = this.player.getVideoData() || {};
      this.now.id = d.video_id || this.now.id;
      if (d.title) {
        this.now.title = d.title;
        this.now.author = d.author || "";
      }
      this.now.cur = this.player.getCurrentTime() || 0;
      this.now.dur = this.player.getDuration() || 0;
      this.now.at = performance.now();
      this.muted = !!this.player.isMuted();
      const idx = this.player.getPlaylistIndex();
      if (idx >= 0) this.persist.idx = idx;
      this.persist.pos = Math.floor(this.now.cur);
      if (this.now.title && this.persist.src) {
        const s = this.persist.saved.find(x => x.id === this.persist.src!.id);
        if (s && !s.title && d.title) s.title = this.persist.src.type === "video" ? d.title : `${d.title} · playlist`;
      }
      if (++this.pollCount % 10 === 0) saveLS(this.persist);
    } catch {
      /* ignore */
    }
    this.updateMediaSession();
    this.emit();
  }

  async refreshQueue() {
    if (!this.ready || !this.player) return;
    let q: string[] = [];
    try {
      q = this.player.getPlaylist() || [];
    } catch {
      /* ignore */
    }
    this.queue = q;
    this.emit();
    const start = Math.max(0, this.persist.idx || 0);
    const want = q.slice(start, start + 25).filter(id => !this.titles[id]);
    if (!want.length) return;
    try {
      const r = await fetch(`${BASE}/svc/media/yt/meta?ids=${want.join(",")}`, { credentials: "same-origin" });
      if (r.ok) {
        const j = await r.json();
        for (const m of j.items || []) this.titles[m.id] = m;
        this.emit();
      }
    } catch {
      /* ignore */
    }
  }

  private registerMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const h = (n: MediaSessionAction, f: MediaSessionActionHandler) => {
      try {
        navigator.mediaSession.setActionHandler(n, f);
      } catch {
        /* unsupported */
      }
    };
    h("play", () => this.player?.playVideo());
    h("pause", () => this.player?.pauseVideo());
    h("previoustrack", () => this.act("prev"));
    h("nexttrack", () => this.act("next"));
    h("seekbackward", () => this.act("back10"));
    h("seekforward", () => this.act("fwd10"));
    h("seekto", d => {
      if (d.seekTime != null) this.seekTo(d.seekTime);
    });
  }

  private updateMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const k = `${this.now.id}|${this.now.title}`;
    if (k !== this.msKey) {
      this.msKey = k;
      try {
        navigator.mediaSession.metadata =
          this.now.title && this.now.id
            ? new MediaMetadata({
                title: this.now.title,
                artist: this.now.author || "",
                album: "NEXUS-GRID WORKSPACE",
                artwork: [{ src: thumb(this.now.id), sizes: "320x180", type: "image/jpeg" }],
              })
            : null;
      } catch {
        /* ignore */
      }
    }
    try {
      navigator.mediaSession.playbackState = this.playing ? "playing" : this.now.title ? "paused" : "none";
      if (this.now.dur) navigator.mediaSession.setPositionState({ duration: this.now.dur, position: Math.min(this.now.cur || 0, this.now.dur), playbackRate: this.persist.speed || 1 });
    } catch {
      /* ignore */
    }
  }

  openModal(on?: boolean) {
    this.persist.open = on ?? !this.persist.open;
    saveLS(this.persist);
    this.emit();
    if (this.persist.open && this.persist.src && !this.player) this.ensurePlayer().catch(() => undefined);
  }

  seekTo(seconds: number) {
    if (!this.ready || !this.player) return;
    const t = Math.max(0, Math.min(this.now.dur || 1e9, seconds));
    try {
      this.player.seekTo(t, true);
      this.now.cur = t;
      this.now.at = performance.now();
      this.emit();
      setTimeout(() => this.pollPlayer(), 150);
    } catch {
      /* ignore */
    }
  }

  setVolume(v: number) {
    this.persist.vol = Math.round(Math.max(0, Math.min(100, v)));
    saveLS(this.persist);
    if (this.ready && this.player) {
      try {
        this.player.unMute();
        this.player.setVolume(this.persist.vol);
        this.muted = false;
      } catch {
        /* ignore */
      }
    }
    this.emit();
  }

  setPip(pip: { x: number; y: number } | undefined) {
    this.persist.pip = pip;
    saveLS(this.persist);
  }

  removeSaved(id: string) {
    this.persist.saved = this.persist.saved.filter(x => x.id !== id);
    saveLS(this.persist);
    this.emit();
  }

  playQueueAt(idx: number) {
    if (!this.ready || !this.player) return;
    try {
      this.player.playVideoAt(idx);
    } catch {
      /* ignore */
    }
  }

  async connectGoogle() {
    if (!this.me.gcid) return;
    this.googleBusy = "Connecting…";
    this.emit();
    try {
      await new Promise<void>((ok, bad) => {
        if (window.google?.accounts?.oauth2) return ok();
        const s = document.createElement("script");
        s.src = "https://accounts.google.com/gsi/client";
        s.onload = () => ok();
        s.onerror = () => bad(new Error("Google sign-in unavailable"));
        document.head.appendChild(s);
      });
      this.oauthToken = await new Promise<string>((ok, bad) => {
        const c = window.google!.accounts!.oauth2!.initTokenClient({
          client_id: this.me.gcid!,
          scope: "https://www.googleapis.com/auth/youtube.readonly",
          callback: r => (r.access_token ? ok(r.access_token) : bad(new Error(r.error || "Sign-in cancelled"))),
          error_callback: e => bad(new Error(e.message || "Sign-in cancelled")),
        });
        c.requestAccessToken();
      });
      const j = await fetch("https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=50", {
        headers: { Authorization: `Bearer ${this.oauthToken}` },
      }).then(r => r.json());
      if (j.error) throw new Error(j.error.message || "YouTube refused the request");
      this.lists = [{ id: "LL", title: "Liked videos" }].concat(
        (j.items || []).map((p: { id: string; snippet?: { title?: string; thumbnails?: { medium?: { url?: string } } }; contentDetails?: { itemCount?: number } }) => ({
          id: p.id,
          title: p.snippet?.title || "Playlist",
          n: p.contentDetails?.itemCount,
          thumb: p.snippet?.thumbnails?.medium?.url,
        }))
      );
      this.googleBusy = "";
    } catch (e) {
      this.googleBusy = (e as Error).message;
      setTimeout(() => {
        this.googleBusy = "";
        this.emit();
      }, 2800);
    }
    this.emit();
  }

  act(cmd: string) {
    if (cmd === "open") return this.openModal(true);
    if (cmd === "close") return this.openModal(false);
    if (cmd === "stop") {
      try {
        this.player?.pauseVideo();
      } catch {
        /* ignore */
      }
      this.now.state = 2;
      this.emit();
      return;
    }
    if (cmd === "queue") {
      this.queueOnly = !this.queueOnly;
      this.emit();
      return;
    }
    if (cmd === "signin") {
      window.open("https://accounts.google.com/ServiceLogin?service=youtube&continue=" + encodeURIComponent("https://www.youtube.com/"), "ga-yt-signin", "width=520,height=680,noopener,noreferrer");
      return;
    }
    if (cmd === "quit") return this.quit();
    if (cmd === "reload") {
      this.destroyPlayerInstance();
      if (this.persist.src) this.ensurePlayer().catch(x => { this.now.title = (x as Error).message; this.emit(); });
      this.emit();
      return;
    }
    if (cmd === "shuffle") {
      this.persist.shuffle = !this.persist.shuffle;
      saveLS(this.persist);
      try {
        this.player?.setShuffle(this.persist.shuffle);
      } catch {
        /* ignore */
      }
      setTimeout(() => this.refreshQueue(), 600);
      this.emit();
      return;
    }
    if (!this.persist.src) return this.openModal(true);
    if (!this.player || !this.ready) {
      this.pendingPlay = cmd === "toggle";
      this.ensurePlayer().catch(x => {
        this.now.title = (x as Error).message;
        this.emit();
      });
      return;
    }
    try {
      if (cmd === "toggle") {
        if (this.playing) this.player.pauseVideo();
        else this.player.playVideo();
      } else if (cmd === "prev") {
        if (this.queue.length > 1 && this.now.cur < 4) this.player.previousVideo();
        else this.player.seekTo(0, true);
      } else if (cmd === "next") {
        if (this.queue.length > 1) this.player.nextVideo();
      } else if (cmd === "back10" || cmd === "fwd10") {
        this.seekTo(this.livePosition() + (cmd === "back10" ? -10 : 10));
      } else if (cmd === "speed") {
        const rates = [0.75, 1, 1.25, 1.5, 1.75, 2];
        const i = rates.indexOf(this.persist.speed || 1);
        this.persist.speed = rates[(i + 1) % rates.length];
        this.player.setPlaybackRate(this.persist.speed);
        saveLS(this.persist);
      } else if (cmd === "loop") {
        this.persist.loop = ({ off: "all", all: "one", one: "off" } as const)[this.persist.loop || "off"];
        this.player.setLoop(this.persist.loop === "all");
        saveLS(this.persist);
      } else if (cmd === "mute") {
        if (this.player.isMuted()) {
          this.player.unMute();
          this.muted = false;
        } else {
          this.player.mute();
          this.muted = true;
        }
      } else if (cmd === "sleep") {
        const opts = [0, 15, 30, 60];
        this.persist.sleepM = opts[(opts.indexOf(this.persist.sleepM || 0) + 1) % opts.length];
        clearTimeout(this.sleepTimer);
        this.persist.sleepAt = this.persist.sleepM ? Date.now() + this.persist.sleepM * 60000 : 0;
        if (this.persist.sleepM) {
          this.sleepTimer = window.setTimeout(() => {
            try {
              this.player?.pauseVideo();
            } catch {
              /* ignore */
            }
            this.persist.sleepM = 0;
            this.persist.sleepAt = 0;
            saveLS(this.persist);
            this.emit();
          }, this.persist.sleepM * 60000);
        }
        saveLS(this.persist);
      } else if (cmd === "ytlink" && this.now.id) {
        window.open(`https://www.youtube.com/watch?v=${this.now.id}${this.persist.src?.type === "playlist" ? `&list=${this.persist.src.id}` : ""}`, "_blank", "noopener,noreferrer");
      }
    } catch {
      /* ignore */
    }
    this.emit();
  }
}

const musicCtrl = new MusicController();

function useMusicState() {
  useSyncExternalStore(musicCtrl.subscribe, musicCtrl.getSnapshot);
  return musicCtrl;
}

// Smooth Android 17 wavy seek bar drawn at 60fps when playing
function WavySeekBar({ compact }: { compact?: boolean }) {
  const mc = useMusicState();
  const barRef = useRef<HTMLDivElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const stateRef = useRef({ amp: 0, ph: 0, disp: -1, drag: null as number | null, hot: false, th: compact ? 0 : 18 });

  useEffect(() => {
    let raf = 0;
    let prev = 0;
    const draw = (ts: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden) {
        prev = 0;
        return;
      }
      const bar = barRef.current;
      const c = cvRef.current;
      if (!bar || !c) return;
      const dt = prev ? Math.min(64, ts - prev) : 16;
      prev = ts;
      const st = stateRef.current;
      const calm = document.documentElement.classList.contains("ga-calm") || matchMedia("(prefers-reduced-motion: reduce)").matches;
      const playing = mc.playing;
      st.amp += ((playing && !calm ? 1 : 0) - st.amp) * (1 - Math.exp(-dt / 160));
      if (playing && !calm) st.ph += dt * 0.0056;
      const rawFrac = st.drag != null ? st.drag : mc.now.dur ? Math.min(1, mc.livePosition() / mc.now.dur) : 0;
      st.disp = st.disp < 0 ? rawFrac : st.disp + (rawFrac - st.disp) * (1 - Math.exp(-dt / (st.drag != null ? 25 : 70)));

      const rect = bar.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(devicePixelRatio || 1, 3);
      const W = Math.round(rect.width * dpr);
      const H = Math.round(rect.height * dpr);
      if (c.width !== W || c.height !== H) {
        c.width = W;
        c.height = H;
      }
      const g = c.getContext("2d");
      if (!g) return;
      const cs = getComputedStyle(document.documentElement);
      const fill = cs.getPropertyValue("--accent").trim() || "#2563eb";
      const track = cs.getPropertyValue("--st-border").trim() || "rgba(128,128,128,.24)";
      const sw = (compact ? 2.6 : 4) * dpr;
      const A = compact ? 0 : st.amp * 3.1 * dpr;
      const mid = H / 2;
      const gap = compact ? 0 : 7 * dpr;
      g.clearRect(0, 0, W, H);
      g.lineCap = "round";
      g.lineJoin = "round";
      const x = Math.max(sw / 2, Math.min(W - sw / 2, st.disp * W));
      const start = x + gap + sw / 2;
      if (start < W - sw / 2) {
        g.strokeStyle = track;
        g.lineWidth = sw;
        g.beginPath();
        g.moveTo(start, mid);
        g.lineTo(W - sw / 2, mid);
        g.stroke();
      }
      g.strokeStyle = fill;
      g.lineWidth = sw;
      g.beginPath();
      const lam = 24 * dpr;
      const end = Math.max(sw / 2, x - gap);
      const x0 = sw / 2;
      if (A < 0.2) {
        g.moveTo(x0, mid);
        g.lineTo(end, mid);
      } else {
        for (let px = x0; px <= end + 0.01; px += 1.5 * dpr) {
          const env = Math.min(1, (px - x0) / (16 * dpr));
          const y = mid + Math.sin((px / lam) * 6.2832 - st.ph) * A * env;
          if (px === x0) g.moveTo(px, y);
          else g.lineTo(px, y);
        }
      }
      g.stroke();
      if (!compact) {
        const want = (st.drag != null ? 24 : st.hot ? 20 : 16) * dpr;
        st.th = st.th + (want - st.th) * 0.35;
        const w = (st.drag != null ? 5 : 4) * dpr;
        g.fillStyle = fill;
        g.beginPath();
        if (g.roundRect) g.roundRect(x - w / 2, mid - st.th / 2, w, st.th, w / 2);
        else g.rect(x - w / 2, mid - st.th / 2, w, st.th);
        g.fill();
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [mc, compact]);

  const fracAt = (clientX: number) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
  };

  return (
    <div
      ref={barRef}
      className={`gyt-bar wv ${compact ? "compact" : ""}`}
      role="slider"
      aria-label="Seek"
      aria-valuenow={mc.now.dur ? Math.round((mc.livePosition() / mc.now.dur) * 100) : 0}
      tabIndex={0}
      onClick={e => e.stopPropagation()}
      onPointerEnter={() => {
        stateRef.current.hot = true;
      }}
      onPointerLeave={() => {
        stateRef.current.hot = false;
        if (tipRef.current) tipRef.current.style.opacity = "0";
      }}
      onPointerMove={e => {
        if (!mc.now.dur) return;
        const f = fracAt(e.clientX);
        if (tipRef.current && !compact) {
          tipRef.current.textContent = fmtTime(f * mc.now.dur);
          tipRef.current.style.left = `${f * 100}%`;
          tipRef.current.style.opacity = "1";
        }
        if (stateRef.current.drag != null) stateRef.current.drag = f;
      }}
      onPointerDown={e => {
        if (!mc.now.dur || e.button > 0) return;
        e.preventDefault();
        e.stopPropagation();
        const el = e.currentTarget;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        stateRef.current.drag = fracAt(e.clientX);
        const up = (ev: PointerEvent) => {
          el.removeEventListener("pointerup", up);
          el.removeEventListener("pointercancel", up);
          const f = ev.type === "pointercancel" ? null : fracAt(ev.clientX);
          stateRef.current.drag = null;
          if (f != null) mc.seekTo(f * mc.now.dur);
        };
        el.addEventListener("pointerup", up);
        el.addEventListener("pointercancel", up);
      }}
      onKeyDown={e => {
        const delta = ({ ArrowLeft: -5, ArrowRight: 5, PageDown: -30, PageUp: 30 } as Record<string, number>)[e.key];
        if (delta && mc.now.dur) {
          e.preventDefault();
          e.stopPropagation();
          mc.seekTo(mc.livePosition() + delta);
        } else if (e.key === "Home") {
          e.preventDefault();
          mc.seekTo(0);
        }
      }}
    >
      <canvas ref={cvRef} className="gyt-wv" />
      <span ref={tipRef} className="gyt-tip" aria-hidden="true" />
    </div>
  );
}

export function MusicTopbarPill() {
  const { me } = useApp();
  const mc = useMusicState();
  if (!mc.allowed || !isMusicAllowedUser(me.user.username)) return null;
  const art = thumb(mc.now.id);
  return (
    <div className={`st-yt-pill ${mc.playing ? "playing" : ""}`} onClick={() => mc.openModal(true)} title="Now playing — open queue & player">
      <span className="st-yt-art" style={art ? { backgroundImage: `url("${art}")` } : undefined}>
        {!art && <Icon name="music" size={14} />}
      </span>
      <span className="st-yt-tx">
        <b>{mc.now.title || (mc.persist.src ? "Ready to play" : "Music")}</b>
        <small>{mc.now.author || (mc.playing ? "Playing" : "YouTube")}</small>
      </span>
      <div className="st-yt-btns" onClick={e => e.stopPropagation()}>
        <button type="button" className="ib sm" onClick={() => mc.act("prev")} title="Previous track" aria-label="Previous track"><Icon name="skip-back" size={13} /></button>
        <button type="button" className="ib sm play" onClick={() => mc.act("toggle")} title="Play / pause" aria-label={mc.playing ? "Pause" : "Play"}><Icon name={mc.playing ? "pause" : "play"} size={13} /></button>
        <button type="button" className="ib sm" onClick={() => mc.act("next")} title="Next track" aria-label="Next track"><Icon name="skip-forward" size={13} /></button>
      </div>
    </div>
  );
}

export function NowPlayingHomeCard() {
  const { me } = useApp();
  const mc = useMusicState();
  if (!mc.allowed || !isMusicAllowedUser(me.user.username)) return null;
  const art = thumb(mc.now.id);
  const q = mc.queue.length ? mc.queue : mc.now.id ? [mc.now.id] : [];
  const idx = Math.min(Math.max(0, mc.persist.idx || 0), Math.max(0, q.length - 1));
  const upNext = q.slice(idx + 1, idx + 4);
  return (
    <section className="st-card a17-media-card" style={{ cursor: "pointer" }} onClick={() => mc.openModal(true)}>
      <header className="st-card-head">
        <div className="st-card-title">
          <span className="st-card-ic" style={{ background: "linear-gradient(135deg,#ef4444,#ec4899)", color: "#fff" }}><Icon name="music" size={15} /></span>
          <div>
            <h3>Now Playing</h3>
            <small className="faint" style={{ display: "block", fontSize: 11.5 }}>YouTube &amp; YouTube Music · native controls</small>
          </div>
        </div>
        <button type="button" className="btn xs" onClick={e => { e.stopPropagation(); mc.openModal(true); }}>
          <Icon name="list" size={13} /> Queue
        </button>
      </header>

      <div className="st-yt-home-row">
        <div className="st-yt-home-art" style={art ? { backgroundImage: `url("${art}")` } : undefined}>
          {!art && <Icon name="music" size={26} />}
        </div>
        <div className="st-yt-home-main" onClick={e => e.stopPropagation()}>
          <b className="st-yt-home-t">{mc.now.title || (mc.persist.src ? "Ready to play" : "Nothing playing")}</b>
          <small className="muted" style={{ fontSize: 12, lineHeight: 1.35 }}>{mc.now.author || (mc.persist.src ? "" : "Open the player to paste a YouTube or YouTube Music link")}</small>
          <div className="gyt-prog" style={{ marginTop: 8 }}>
            <span>{fmtTime(mc.now.cur)}</span>
            <WavySeekBar compact={false} />
            <span>{fmtTime(mc.now.dur)}</span>
          </div>
          <div className="gyt-ctl st-yt-home-ctl" style={{ justifyContent: "flex-start", marginTop: 8 }}>
            <button type="button" className={`ib sm ${mc.persist.shuffle ? "on" : ""}`} onClick={() => mc.act("shuffle")} title="Shuffle" aria-label="Shuffle"><Icon name="swap" size={14} /></button>
            <button type="button" className="ib sm" onClick={() => mc.act("prev")} title="Previous" aria-label="Previous track"><Icon name="skip-back" size={14} /></button>
            <button type="button" className="gyt-pp" onClick={() => mc.act("toggle")} title="Play / pause" aria-label={mc.playing ? "Pause" : "Play"}><Icon name={mc.playing ? "pause" : "play"} size={16} /></button>
            <button type="button" className="ib sm" onClick={() => mc.act("next")} title="Next" aria-label="Next track"><Icon name="skip-forward" size={14} /></button>
            <button type="button" className="ib sm" onClick={() => mc.act("open")} title="Queue & playlists" aria-label="Queue and playlists"><Icon name="list" size={14} /></button>
          </div>
        </div>
      </div>

      {upNext.length > 0 && (
        <div className="st-yt-upnext" onClick={e => e.stopPropagation()}>
          <small className="faint" style={{ fontWeight: 700, fontSize: 10.5, letterSpacing: ".06em", textTransform: "uppercase" }}>Up next</small>
          {upNext.map((id, i) => (
            <button key={id + i} type="button" className="st-yt-qrow" onClick={() => mc.playQueueAt(idx + 1 + i)}>
              <i style={{ backgroundImage: `url('${thumb(id)}')` }} />
              <span><b>{mc.titles[id]?.title || "Track"}</b><small>{mc.titles[id]?.author || ""}</small></span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export default function MusicPlayer() {
  const mc = useMusicState();
  const [linkInput, setLinkInput] = useState("");
  const [badLink, setBadLink] = useState(false);
  const hostRef = useRef<HTMLElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mc.setMount(mountRef.current);
    return () => mc.setMount(null);
  }, [mc, mc.allowed]);

  // Sync keyboard shortcuts when modal is open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!mc.allowed || !mc.persist.open) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "Escape") {
        mc.openModal(false);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const m: Record<string, string> = {
        " ": "toggle",
        k: "toggle",
        j: "back10",
        l: "fwd10",
        ArrowLeft: "back10",
        ArrowRight: "fwd10",
        m: "mute",
        n: "next",
        p: "prev",
        ">": "speed",
        "<": "speed",
        s: "shuffle",
        r: "loop",
      };
      const cmd = m[e.key];
      if (cmd && !(t?.closest("button, a, [role=slider]") && (e.key === " " || e.key.startsWith("Arrow")))) {
        e.preventDefault();
        mc.act(cmd);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [mc]);

  // Drag handler for docked corner PiP window
  const startPipDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mc.persist.open || (e.target as HTMLElement).closest("button") || !hostRef.current) return;
    const h = hostRef.current;
    const bar = e.currentTarget;
    const r = h.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    e.preventDefault();
    try {
      bar.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const mv = (x: PointerEvent) => {
      const L = Math.max(8, Math.min(innerWidth - r.width - 8, x.clientX - dx));
      const T = Math.max(8, Math.min(innerHeight - r.height - 8, x.clientY - dy));
      mc.setPip({ x: L / innerWidth, y: T / innerHeight });
      h.style.left = `${L}px`;
      h.style.top = `${T}px`;
    };
    const up = () => {
      bar.removeEventListener("pointermove", mv);
      bar.removeEventListener("pointerup", up);
      bar.removeEventListener("pointercancel", up);
    };
    bar.addEventListener("pointermove", mv);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);
  };

  if (!mc.allowed) return null;

  const isOpen = mc.persist.open;
  const hasSrc = !!mc.persist.src;
  const visible = isOpen || mc.playing || hasSrc;
  const q = mc.queue.length ? mc.queue : mc.now.id ? [mc.now.id] : [];
  const idx = Math.min(Math.max(0, mc.persist.idx || 0), Math.max(0, q.length - 1));
  const rows = q.map((id, n) => ({ id, n })).slice(idx, idx + 25);
  const sleepMin = mc.sleepLeftMin;

  const pipStyle =
    !isOpen && mc.persist.pip
      ? { left: `${Math.max(8, Math.min(innerWidth - 270, mc.persist.pip.x * innerWidth))}px`, top: `${Math.max(8, Math.min(innerHeight - 190, mc.persist.pip.y * innerHeight))}px`, right: "auto", bottom: "auto" }
      : undefined;

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseYouTubeLink(linkInput);
    if (!parsed) {
      setBadLink(true);
      setTimeout(() => setBadLink(false), 900);
      return;
    }
    setLinkInput("");
    mc.load(parsed, true);
  };

  return (
    <section
      ref={hostRef}
      id="ga-yt"
      className={`gyt glass ${isOpen ? "open" : ""} ${hasSrc ? "has" : ""} ${mc.queueOnly ? "q-only" : ""} ${!visible ? "dormant" : ""}`}
      style={pipStyle}
      aria-label="YouTube Media Player"
    >
      <header className="gyt-h">
        <span className="gyt-logo"><Icon name="music" size={16} /></span>
        <b>Now Playing</b>
        <span className="spacer" />
        <button type="button" className="ib sm" onClick={() => mc.act("queue")} title="Queue focus view" aria-label="Toggle queue view"><Icon name="list" size={15} /></button>
        <button type="button" className="ib sm" onClick={() => mc.openModal(false)} title="Minimize to PiP (keeps playing)" aria-label="Minimize player"><Icon name="chevron-down" size={15} /></button>
        <button type="button" className="ib sm" onClick={() => mc.quit()} title="Stop & close player" aria-label="Stop and close player"><Icon name="x" size={15} /></button>
      </header>

      <div className="gyt-pipbar" onPointerDown={startPipDrag} title="Drag to move">
        <span className="gyt-pip-title">{mc.now.title || (hasSrc ? "Ready" : "Music")}</span>
        <button type="button" className="ib xs" onClick={() => mc.openModal(true)} title="Open player & queue" aria-label="Open player and queue"><Icon name="maximize" size={13} /></button>
        <button type="button" className="ib xs" onClick={() => mc.act("toggle")} title={mc.playing ? "Pause" : "Play"} aria-label={mc.playing ? "Pause" : "Play"}><Icon name={mc.playing ? "pause" : "play"} size={13} /></button>
        <button type="button" className="ib xs" onClick={() => mc.quit()} title="Quit & close PiP" aria-label="Close mini player"><Icon name="x" size={13} /></button>
      </div>

      <div className="gyt-video">
        <div ref={mountRef} className="gyt-mount" />
        {!hasSrc && (
          <div className="gyt-empty">
            <Icon name="music" size={28} />
            <p>Paste any YouTube or YouTube Music URL below to begin streaming.</p>
          </div>
        )}
      </div>

      <div className="gyt-meta">
        <b>{mc.now.title || (hasSrc ? "Ready to play" : "Nothing playing")}</b>
        <small>{mc.now.author || (hasSrc ? "" : "Paste a link or select from saved")}</small>
      </div>

      <div className="gyt-prog">
        <span>{fmtTime(mc.now.cur)}</span>
        <WavySeekBar compact={false} />
        <span>{fmtTime(mc.now.dur)}</span>
      </div>

      <div className="gyt-ctl">
        <button type="button" className={`ib sm ${mc.persist.shuffle ? "on" : ""}`} onClick={() => mc.act("shuffle")} title="Shuffle" aria-label="Shuffle"><Icon name="swap" size={15} /></button>
        <button type="button" className="ib sm" onClick={() => mc.act("prev")} title="Previous (P)" aria-label="Previous track"><Icon name="skip-back" size={16} /></button>
        <button type="button" className="gyt-pp" onClick={() => mc.act("toggle")} title="Play / Pause (Space)" aria-label={mc.playing ? "Pause" : "Play"}><Icon name={mc.playing ? "pause" : "play"} size={18} /></button>
        <button type="button" className="ib sm" onClick={() => mc.act("next")} title="Next (N)" aria-label="Next track"><Icon name="skip-forward" size={16} /></button>
        <label className="gyt-vol" title="Volume">
          <Icon name={mc.muted ? "volume-x" : "volume"} size={14} />
          <Slider min={0} max={100} value={mc.persist.vol} aria-label="Volume" formatValue={v => `${v}%`} onChange={e => mc.setVolume(+e.target.value)} />
        </label>
      </div>

      <div className="gyt-ctl2" role="toolbar" aria-label="Playback options">
        <button type="button" className="btn xs" onClick={() => mc.act("back10")} title="Rewind 10s (J)">-10s</button>
        <button type="button" className="btn xs" onClick={() => mc.act("fwd10")} title="Forward 10s (L)">+10s</button>
        <button type="button" className={`btn xs ${mc.persist.loop !== "off" ? "primary" : ""}`} onClick={() => mc.act("loop")} title="Repeat mode">
          Loop: {mc.persist.loop}
        </button>
        <button type="button" className={`btn xs ${mc.persist.speed !== 1 ? "primary" : ""}`} onClick={() => mc.act("speed")} title="Playback speed">
          {mc.persist.speed || 1}x
        </button>
        <button type="button" className={`btn xs ${mc.muted ? "primary" : ""}`} onClick={() => mc.act("mute")} title="Mute (M)">
          {mc.muted ? "Muted" : "Mute"}
        </button>
        <button type="button" className={`btn xs ${sleepMin ? "primary" : ""}`} onClick={() => mc.act("sleep")} title="Sleep timer">
          {sleepMin ? `Sleep ${sleepMin}m` : "Sleep"}
        </button>
        {(mc.now.id || mc.persist.src?.id) && (
          <button type="button" className="btn xs" onClick={() => {
            const vid = mc.now.id || mc.persist.src?.v;
            const list = mc.persist.src?.type === "playlist" ? mc.persist.src.id : "";
            const url = vid ? `https://www.youtube.com/watch?v=${vid}${list ? `&list=${list}` : ""}` : `https://www.youtube.com/playlist?list=${list}`;
            window.open(url, "_blank", "noopener,noreferrer");
          }} title="Open on YouTube">
            <Icon name="external" size={12} />
          </button>
        )}
      </div>

      <div className="gyt-body">
        <div className="gyt-q">
          <h4>Up Next ({q.length})</h4>
          <ol>
            {rows.length > 0 ? (
              rows.map(({ id, n }) => (
                <li key={`${id}-${n}`} className={n === idx ? "on" : ""} onClick={() => mc.playQueueAt(n)}>
                  <i style={{ backgroundImage: `url('${thumb(id)}')` }} />
                  <span>
                    <b>{mc.titles[id]?.title || (n === idx && mc.now.title) || "Loading…"}</b>
                    <small>{mc.titles[id]?.author || (n === idx ? mc.now.author : "")}</small>
                  </span>
                  <em>{n === idx ? "Now" : n - idx}</em>
                </li>
              ))
            ) : (
              <li className="more">The queue appears once playback starts.</li>
            )}
            {q.length > idx + 25 && <li className="more">+{q.length - idx - 25} more tracks</li>}
          </ol>
        </div>

        <div className="gyt-src">
          <h4>Play Link</h4>
          <form className="gyt-add" onSubmit={onSubmit}>
            <input
              type="text"
              className={badLink ? "bad" : ""}
              value={linkInput}
              onChange={e => setLinkInput(e.target.value)}
              placeholder="Paste YouTube / YT Music link…"
              aria-label="YouTube link"
            />
            <button type="submit" className="btn primary sm">Play</button>
          </form>

          {mc.persist.saved.length > 0 && (
            <div className="gyt-saved">
              <h5>Recent</h5>
              {mc.persist.saved.map(x => (
                <div key={x.id} className={`gyt-srow ${mc.persist.src?.id === x.id ? "on" : ""}`}>
                  <button type="button" className="gyt-sbtn" onClick={() => mc.load(x, true)}>
                    <i style={x.type === "video" ? { backgroundImage: `url('${thumb(x.id)}')` } : undefined}>{x.type !== "video" && <Icon name="list" size={13} />}</i>
                    <span>{x.title || `${x.type === "playlist" ? "Playlist" : "Video"} ${x.id.slice(0, 12)}`}</span>
                  </button>
                  <button type="button" className="ib xs" title="Remove" aria-label={`Remove ${x.title || x.id}`} onClick={() => mc.removeSaved(x.id)}><Icon name="x" size={12} /></button>
                </div>
              ))}
            </div>
          )}

          {mc.lists && (
            <div className="gyt-saved">
              <h5>Your YouTube Playlists</h5>
              {mc.lists.map(pl => (
                <div key={pl.id} className="gyt-srow">
                  <button type="button" className="gyt-sbtn" onClick={() => mc.load({ type: "playlist", id: pl.id, title: pl.title }, true)}>
                    <i style={pl.thumb ? { backgroundImage: `url('${pl.thumb}')` } : undefined}>{!pl.thumb && <Icon name="list" size={13} />}</i>
                    <span>{pl.title}{pl.n != null ? ` (${pl.n})` : ""}</span>
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="gyt-acct">
            <h5>YouTube Session</h5>
            <p className="muted" style={{ fontSize: 11.5, margin: "0 0 8px" }}>Uses your browser's YouTube sign-in (Premium plays ad-free).</p>
            <div className="gyt-acts">
              <button type="button" className="btn xs" onClick={() => mc.act("signin")}>Sign in to YouTube</button>
              <button type="button" className="btn xs" onClick={() => mc.act("reload")}>Reload player</button>
              {mc.me.gcid && (
                <button type="button" className="btn xs primary" onClick={() => mc.connectGoogle()}>
                  {mc.googleBusy || (mc.oauthToken ? "Refresh playlists" : "Connect Google playlists")}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
