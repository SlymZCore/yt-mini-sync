import { MODULE_ID, clamp } from "./constants.js";
import { resolveDirectStream } from "./youtube-api.js";

let ytApiPromise = null;

function loadYouTubeIframeApi() {
  if (globalThis.YT?.Player) {
    return Promise.resolve(globalThis.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve, reject) => {
    const prevReady = globalThis.onYouTubeIframeAPIReady;
    const timeout = setTimeout(() => {
      ytApiPromise = null;
      reject(new Error("YouTube IFrame API load timeout"));
    }, 12000);

    globalThis.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout);
      if (typeof prevReady === "function") {
        try { prevReady(); } catch { /* ignore */ }
      }
      resolve(globalThis.YT);
    };

    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        clearTimeout(timeout);
        ytApiPromise = null;
        reject(new Error("Failed to load YouTube IFrame API"));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

export class PlayerEngine {
  constructor() {
    this.container = null;
    this.callbacks = {};
    this.htmlMedia = null;
    this.ytMount = null;
    this.ytPlayer = null;
    this.ytReady = false;
    this.engineType = "idle"; // "idle" | "loading" | "direct" | "youtube" | "error"
    this.activeVideoId = "";
    this.activeIsVideo = false;
    this.volume = 50;
    this.muted = false;
    this.videoVisible = false;
    this.autoplayBlocked = false;
    this.pendingState = null;
    this.loadToken = 0;
    this._gestureHandler = null;
    this._timeInterval = null;
  }

  init(containerEl, callbacks = {}) {
    this.container = containerEl;
    this.callbacks = callbacks;
    this.container.innerHTML = "";

    this.htmlMedia = document.createElement("video");
    this.htmlMedia.className = "ytms-html-media";
    this.htmlMedia.playsInline = true;
    this.htmlMedia.preload = "auto";
    this.htmlMedia.controls = false;
    this.htmlMedia.style.display = "none";

    this.htmlMedia.addEventListener("ended", () => {
      if (this.engineType === "direct") {
        this.callbacks.onEnded?.();
      }
    });
    this.htmlMedia.addEventListener("playing", () => {
      if (this.engineType === "direct") {
        this._clearAutoplayBlocked();
        this.callbacks.onStateChange?.("playing");
      }
    });
    this.htmlMedia.addEventListener("pause", () => {
      if (this.engineType === "direct" && !this.htmlMedia.ended) {
        this.callbacks.onStateChange?.("paused");
      }
    });
    this.htmlMedia.addEventListener("error", () => {
      if (this.engineType === "direct") {
        this._handleDirectError();
      }
    });
    this.htmlMedia.addEventListener("loadedmetadata", () => {
      if (this.engineType === "direct") {
        this.callbacks.onTimeUpdate?.(this.getCurrentTime(), this.getDuration());
      }
    });

    this.ytMount = document.createElement("div");
    this.ytMount.className = "ytms-yt-mount";
    this.ytMount.style.display = "none";

    this.container.appendChild(this.htmlMedia);
    this.container.appendChild(this.ytMount);

    this.setVolume(this.volume);
    this.setMuted(this.muted);

    if (!this._timeInterval) {
      this._timeInterval = setInterval(() => {
        if (this.engineType === "direct" || this.engineType === "youtube") {
          this.callbacks.onTimeUpdate?.(this.getCurrentTime(), this.getDuration());
        }
      }, 500);
    }
  }

  _setEngineType(type, detail = "") {
    this.engineType = type;
    this.callbacks.onEngineChange?.(type, detail);
  }

  _getMode() {
    try {
      return game.settings.get(MODULE_ID, "playbackEngine") || "auto";
    } catch {
      return "auto";
    }
  }

  _markAutoplayBlocked() {
    if (this.autoplayBlocked) return;
    this.autoplayBlocked = true;
    this.callbacks.onAutoplayBlocked?.(true);

    if (!this._gestureHandler) {
      this._gestureHandler = () => {
        this.retryGestureResume();
      };
      document.addEventListener("pointerdown", this._gestureHandler, { capture: true, once: true });
      document.addEventListener("keydown", this._gestureHandler, { capture: true, once: true });
    }
  }

  _clearAutoplayBlocked() {
    if (this._gestureHandler) {
      document.removeEventListener("pointerdown", this._gestureHandler, { capture: true });
      document.removeEventListener("keydown", this._gestureHandler, { capture: true });
      this._gestureHandler = null;
    }
    if (this.autoplayBlocked) {
      this.autoplayBlocked = false;
      this.callbacks.onAutoplayBlocked?.(false);
    }
  }

  _stopHtmlMedia() {
    if (!this.htmlMedia) return;
    try {
      this.htmlMedia.pause();
      this.htmlMedia.removeAttribute("src");
      this.htmlMedia.load();
    } catch {
      // ignore
    }
    this.htmlMedia.style.display = "none";
  }

  _stopYtPlayer() {
    if (this.ytPlayer && this.ytReady) {
      try {
        this.ytPlayer.stopVideo();
      } catch {
        // ignore
      }
    }
    if (this.ytMount) {
      this.ytMount.style.display = "none";
    }
  }

  stop() {
    this.loadToken += 1;
    this.activeVideoId = "";
    this.pendingState = null;
    this._clearAutoplayBlocked();
    this._stopHtmlMedia();
    this._stopYtPlayer();
    this._setEngineType("idle");
  }

  async _handleDirectError() {
    const mode = this._getMode();
    const state = this.pendingState;
    if (!state?.videoId) {
      this._setEngineType("error");
      return;
    }

    if (mode === "auto") {
      console.warn(`[${MODULE_ID}] Direct stream errored, falling back to YouTube No-Cookie.`);
      this._stopHtmlMedia();
      await this._loadYouTube(state, this.loadToken);
    } else {
      this._setEngineType("error");
      ui.notifications?.warn(game.i18n.localize("YTMS.Notifications.DirectUnavailable"));
    }
  }

  async loadAndSync(state, preferVideo = this.videoVisible) {
    if (!state?.videoId) {
      this.stop();
      return;
    }

    this.pendingState = { ...state };
    const targetPos = this._computeLivePosition(state);
    const sameTrack = state.videoId === this.activeVideoId;
    const needVideoUpgrade = preferVideo && this.engineType === "direct" && !this.activeIsVideo;

    // Fast path: same track already loaded on an active engine (just sync play/pause/time)
    if (sameTrack && !needVideoUpgrade && (this.engineType === "direct" || this.engineType === "youtube")) {
      const current = this.getCurrentTime();
      if (Math.abs(current - targetPos) > 1.5) {
        this.seek(targetPos);
      }
      if (state.isPlaying) {
        this.play();
      } else {
        this.pause();
      }
      return;
    }

    const token = ++this.loadToken;
    this.activeVideoId = state.videoId;
    this._clearAutoplayBlocked();
    this._stopHtmlMedia();
    this._stopYtPlayer();
    this._setEngineType("loading");

    const mode = this._getMode();

    if (mode === "direct" || mode === "auto") {
      const stream = await resolveDirectStream(state.videoId, preferVideo);
      if (token !== this.loadToken) return;

      if (stream?.url) {
        this._startDirect(stream, state, token);
        return;
      }

      if (mode === "direct") {
        this._setEngineType("error");
        ui.notifications?.warn(game.i18n.localize("YTMS.Notifications.DirectUnavailable"));
        return;
      }

      console.info(`[${MODULE_ID}] No direct stream found, falling back to YouTube No-Cookie.`);
    }

    if (token !== this.loadToken) return;
    await this._loadYouTube(state, token);
  }

  _startDirect(stream, state, token) {
    if (token !== this.loadToken || !this.htmlMedia) return;

    this.activeIsVideo = Boolean(stream.isVideo);
    this.htmlMedia.src = stream.url;
    this.htmlMedia.volume = this.muted ? 0 : this.volume / 100;
    this.htmlMedia.muted = this.muted;
    this.htmlMedia.style.display = this.videoVisible && this.activeIsVideo ? "block" : "none";
    this._setEngineType("direct", stream.instance || "");

    const applyStart = () => {
      if (token !== this.loadToken) return;
      const latestState = this.pendingState || state;
      const pos = this._computeLivePosition(latestState);
      if (pos > 0.5 && Number.isFinite(this.htmlMedia.duration) && pos < this.htmlMedia.duration) {
        try { this.htmlMedia.currentTime = pos; } catch { /* ignore */ }
      } else if (pos > 0.5) {
        try { this.htmlMedia.currentTime = pos; } catch { /* ignore */ }
      }
      if (latestState.isPlaying) {
        this._safeHtmlPlay();
      } else {
        this.htmlMedia.pause();
      }
    };

    if (this.htmlMedia.readyState >= 1) {
      applyStart();
    } else {
      this.htmlMedia.addEventListener("loadedmetadata", applyStart, { once: true });
    }
  }

  _safeHtmlPlay() {
    if (!this.htmlMedia) return;
    const p = this.htmlMedia.play();
    if (p && typeof p.catch === "function") {
      p.then(() => this._clearAutoplayBlocked()).catch((err) => {
        if (err?.name === "NotAllowedError" || err?.name === "AbortError") {
          if (err?.name === "NotAllowedError") {
            this._markAutoplayBlocked();
          }
        } else {
          this._handleDirectError();
        }
      });
    }
  }

  async _ensureYtPlayer(videoId, startSeconds) {
    const YT = await loadYouTubeIframeApi();
    if (this.ytPlayer && this.ytReady) {
      return this.ytPlayer;
    }

    // Create a clean inner mount div because YT.Player replaces its target node
    this.ytMount.innerHTML = "";
    const target = document.createElement("div");
    this.ytMount.appendChild(target);

    const origin = globalThis.location?.origin;
    const playerVars = {
      autoplay: 1,
      controls: 0,
      disablekb: 1,
      fs: 0,
      iv_load_policy: 3,
      modestbranding: 1,
      playsinline: 1,
      rel: 0,
      start: Math.max(0, Math.floor(startSeconds || 0))
    };
    if (origin && /^https?:\/\//i.test(origin)) {
      playerVars.origin = origin;
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("YT.Player ready timeout"));
        }
      }, 12000);

      try {
        this.ytPlayer = new YT.Player(target, {
          host: "https://www.youtube-nocookie.com",
          width: "240",
          height: "135",
          videoId,
          playerVars,
          events: {
            onReady: () => {
              clearTimeout(timer);
              this.ytReady = true;
              this.setVolume(this.volume);
              this.setMuted(this.muted);
              if (!settled) {
                settled = true;
                resolve(this.ytPlayer);
              }
            },
            onStateChange: (ev) => {
              if (this.engineType !== "youtube") return;
              const S = YT.PlayerState;
              if (ev.data === S.PLAYING) {
                this._clearAutoplayBlocked();
                this.callbacks.onStateChange?.("playing");
              } else if (ev.data === S.PAUSED) {
                this.callbacks.onStateChange?.("paused");
              } else if (ev.data === S.ENDED) {
                this.callbacks.onEnded?.();
              } else if (ev.data === S.UNSTARTED && this.pendingState?.isPlaying) {
                // Autoplay may be blocked by browser
                setTimeout(() => {
                  try {
                    if (
                      this.engineType === "youtube" &&
                      this.pendingState?.isPlaying &&
                      this.ytPlayer?.getPlayerState?.() === S.UNSTARTED
                    ) {
                      this._markAutoplayBlocked();
                    }
                  } catch { /* ignore */ }
                }, 1200);
              }
            },
            onError: (ev) => {
              if (this.engineType !== "youtube") return;
              console.warn(`[${MODULE_ID}] YouTube No-Cookie player error:`, ev?.data);
              this._setEngineType("error");
            }
          }
        });
      } catch (err) {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    });
  }

  async _loadYouTube(state, token) {
    try {
      const startSeconds = this._computeLivePosition(state);
      this.ytMount.style.display = this.videoVisible ? "block" : "none";
      this._setEngineType("youtube");

      const hadPlayer = Boolean(this.ytPlayer && this.ytReady);
      const player = await this._ensureYtPlayer(state.videoId, startSeconds);
      if (token !== this.loadToken) return;

      const latest = this.pendingState || state;
      const livePos = this._computeLivePosition(latest);

      if (hadPlayer) {
        if (latest.isPlaying) {
          player.loadVideoById({ videoId: latest.videoId, startSeconds: livePos });
        } else {
          player.cueVideoById({ videoId: latest.videoId, startSeconds: livePos });
        }
      } else {
        if (latest.isPlaying) {
          player.seekTo(livePos, true);
          player.playVideo();
        } else {
          player.pauseVideo();
          player.seekTo(livePos, true);
        }
      }

      this.setVolume(this.volume);
      this.setMuted(this.muted);
    } catch (err) {
      if (token !== this.loadToken) return;
      console.error(`[${MODULE_ID}] Failed to initialize YouTube No-Cookie engine:`, err);
      this._setEngineType("error");
    }
  }

  _computeLivePosition(state) {
    if (!state) return 0;
    const base = Number(state.position) || 0;
    if (!state.isPlaying || !state.updatedAt) return Math.max(0, base);
    const elapsed = Math.max(0, (Date.now() - Number(state.updatedAt)) / 1000);
    const total = base + elapsed;
    if (state.duration > 0) return Math.min(total, state.duration);
    return total;
  }

  play() {
    if (this.pendingState) this.pendingState.isPlaying = true;
    if (this.engineType === "direct" && this.htmlMedia) {
      this._safeHtmlPlay();
    } else if (this.engineType === "youtube" && this.ytPlayer && this.ytReady) {
      try { this.ytPlayer.playVideo(); } catch { /* ignore */ }
    }
  }

  pause() {
    if (this.pendingState) this.pendingState.isPlaying = false;
    if (this.engineType === "direct" && this.htmlMedia) {
      this.htmlMedia.pause();
    } else if (this.engineType === "youtube" && this.ytPlayer && this.ytReady) {
      try { this.ytPlayer.pauseVideo(); } catch { /* ignore */ }
    }
  }

  seek(seconds) {
    const s = Math.max(0, Number(seconds) || 0);
    if (this.engineType === "direct" && this.htmlMedia) {
      try { this.htmlMedia.currentTime = s; } catch { /* ignore */ }
    } else if (this.engineType === "youtube" && this.ytPlayer && this.ytReady) {
      try { this.ytPlayer.seekTo(s, true); } catch { /* ignore */ }
    }
  }

  setVolume(vol) {
    this.volume = clamp(vol, 0, 100);
    if (this.htmlMedia) {
      this.htmlMedia.volume = this.muted ? 0 : this.volume / 100;
    }
    if (this.ytPlayer && this.ytReady) {
      try { this.ytPlayer.setVolume(this.volume); } catch { /* ignore */ }
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.htmlMedia) {
      this.htmlMedia.muted = this.muted;
      this.htmlMedia.volume = this.muted ? 0 : this.volume / 100;
    }
    if (this.ytPlayer && this.ytReady) {
      try {
        if (this.muted) this.ytPlayer.mute();
        else this.ytPlayer.unMute();
      } catch { /* ignore */ }
    }
  }

  setVideoVisible(visible) {
    this.videoVisible = Boolean(visible);
    if (this.engineType === "direct" && this.htmlMedia) {
      this.htmlMedia.style.display = this.videoVisible && this.activeIsVideo ? "block" : "none";
      if (this.videoVisible && !this.activeIsVideo && this.pendingState?.videoId) {
        // Reload track with video stream enabled at current live position
        this.loadAndSync(this.pendingState, true);
      }
    } else if (this.engineType === "youtube" && this.ytMount) {
      this.ytMount.style.display = this.videoVisible ? "block" : "none";
    }
  }

  getCurrentTime() {
    if (this.engineType === "direct" && this.htmlMedia) {
      return Number.isFinite(this.htmlMedia.currentTime) ? this.htmlMedia.currentTime : 0;
    }
    if (this.engineType === "youtube" && this.ytPlayer && this.ytReady) {
      try {
        const t = this.ytPlayer.getCurrentTime();
        return Number.isFinite(t) ? t : 0;
      } catch {
        return 0;
      }
    }
    return 0;
  }

  getDuration() {
    if (this.engineType === "direct" && this.htmlMedia) {
      return Number.isFinite(this.htmlMedia.duration) ? this.htmlMedia.duration : 0;
    }
    if (this.engineType === "youtube" && this.ytPlayer && this.ytReady) {
      try {
        const d = this.ytPlayer.getDuration();
        return Number.isFinite(d) ? d : 0;
      } catch {
        return 0;
      }
    }
    return 0;
  }

  getEngineType() {
    return this.engineType;
  }

  retryGestureResume() {
    this._clearAutoplayBlocked();
    if (!this.pendingState?.isPlaying) return;
    const pos = this._computeLivePosition(this.pendingState);
    this.seek(pos);
    this.play();
  }

  destroy() {
    if (this._timeInterval) {
      clearInterval(this._timeInterval);
      this._timeInterval = null;
    }
    this.stop();
  }
}
