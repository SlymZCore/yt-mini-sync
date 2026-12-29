import {
  DEFAULT_PLAYBACK_STATE,
  DEFAULT_PLAYLISTS_DATA,
  DRIFT_CHECK_INTERVAL_MS,
  DRIFT_THRESHOLD_SECONDS,
  MODULE_ID,
  SOCKET_NAME,
  makeId
} from "./constants.js";

function clone(obj) {
  return foundry.utils?.deepClone ? foundry.utils.deepClone(obj) : JSON.parse(JSON.stringify(obj));
}

export class SyncManager {
  constructor(engine) {
    this.engine = engine;
    this.state = clone(DEFAULT_PLAYBACK_STATE);
    this.playlists = clone(DEFAULT_PLAYLISTS_DATA);
    this.listeners = new Set();
    this._driftTimer = null;
    this._boundSocket = (msg) => this._onSocketMessage(msg);
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(event = "all") {
    for (const fn of this.listeners) {
      try { fn(event, this.state, this.playlists); } catch { /* ignore */ }
    }
  }

  init() {
    this.state = this._normalizeState(game.settings.get(MODULE_ID, "playbackState"));
    this.playlists = this._normalizePlaylists(game.settings.get(MODULE_ID, "playlists"));

    game.socket.on(SOCKET_NAME, this._boundSocket);

    // Sync immediately on join if a track is configured
    if (this.state.videoId) {
      this.engine.loadAndSync(this.state);
    }

    // Request latest live state from active GM if we are a joining player
    if (!game.user.isGM) {
      game.socket.emit(SOCKET_NAME, {
        type: "REQUEST_SYNC",
        senderId: game.user.id
      });
    }

    if (!this._driftTimer) {
      this._driftTimer = setInterval(() => this._checkDrift(), DRIFT_CHECK_INTERVAL_MS);
    }

    this._emit("init");
  }

  _normalizeState(raw) {
    return { ...clone(DEFAULT_PLAYBACK_STATE), ...(raw && typeof raw === "object" ? raw : {}) };
  }

  _normalizePlaylists(raw) {
    const base = clone(DEFAULT_PLAYLISTS_DATA);
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.lists) || !raw.lists.length) {
      return base;
    }
    const lists = raw.lists.map((l) => ({
      id: String(l.id || makeId("pl")),
      name: String(l.name || "Playlist"),
      tracks: Array.isArray(l.tracks) ? l.tracks.filter((t) => t?.videoId) : []
    }));
    const activeId = lists.some((l) => l.id === raw.activeId) ? raw.activeId : lists[0].id;
    return { activeId, lists };
  }

  canControl() {
    const mode = game.settings.get(MODULE_ID, "controller") || "gm";
    if (game.user.isGM) return true;
    if (mode === "all") return true;
    if (mode === "assistant" && game.user.role >= CONST.USER_ROLES.ASSISTANT) return true;
    return false;
  }

  _getPrimaryGM() {
    const gms = game.users.filter((u) => u.active && u.isGM).sort((a, b) => a.id.localeCompare(b.id));
    return gms[0] || null;
  }

  _isPrimaryController() {
    const primaryGM = this._getPrimaryGM();
    if (primaryGM) return game.user.id === primaryGM.id;
    const activeUsers = game.users.filter((u) => u.active).sort((a, b) => a.id.localeCompare(b.id));
    return activeUsers[0]?.id === game.user.id;
  }

  _ensurePermission() {
    if (this.canControl()) return true;
    ui.notifications?.warn(game.i18n.localize("YTMS.Notifications.NoPermission"));
    return false;
  }

  async _commitState(nextState) {
    const stamped = {
      ...this._normalizeState(nextState),
      version: (Number(this.state.version) || 0) + 1
    };

    if (game.user.isGM) {
      this.state = stamped;
      await game.settings.set(MODULE_ID, "playbackState", stamped);
      game.socket.emit(SOCKET_NAME, { type: "STATE_UPDATE", state: stamped, senderId: game.user.id });
      this.engine.loadAndSync(stamped);
      this._emit("state");
      return;
    }

    // Non-GM with permission: apply locally & ask active GM to persist + broadcast
    this.state = stamped;
    this.engine.loadAndSync(stamped);
    this._emit("state");

    const primaryGM = this._getPrimaryGM();
    if (primaryGM) {
      game.socket.emit(SOCKET_NAME, {
        type: "CONTROL_REQUEST",
        action: "SET_STATE",
        payload: stamped,
        senderId: game.user.id
      });
    } else {
      game.socket.emit(SOCKET_NAME, {
        type: "STATE_UPDATE",
        state: stamped,
        senderId: game.user.id
      });
    }
  }

  async _commitPlaylists(nextPlaylists) {
    const clean = this._normalizePlaylists(nextPlaylists);
    this.playlists = clean;
    this._emit("playlists");

    if (game.user.isGM) {
      await game.settings.set(MODULE_ID, "playlists", clean);
      game.socket.emit(SOCKET_NAME, { type: "PLAYLISTS_UPDATE", playlists: clean, senderId: game.user.id });
      return;
    }

    const primaryGM = this._getPrimaryGM();
    if (primaryGM) {
      game.socket.emit(SOCKET_NAME, {
        type: "CONTROL_REQUEST",
        action: "SET_PLAYLISTS",
        payload: clean,
        senderId: game.user.id
      });
    } else {
      game.socket.emit(SOCKET_NAME, {
        type: "PLAYLISTS_UPDATE",
        playlists: clean,
        senderId: game.user.id
      });
    }
  }

  async _onSocketMessage(msg) {
    if (!msg || typeof msg !== "object" || msg.senderId === game.user.id) return;

    if (msg.type === "STATE_UPDATE" && msg.state) {
      this.state = this._normalizeState(msg.state);
      this.engine.loadAndSync(this.state);
      this._emit("state");
      return;
    }

    if (msg.type === "PLAYLISTS_UPDATE" && msg.playlists) {
      this.playlists = this._normalizePlaylists(msg.playlists);
      this._emit("playlists");
      return;
    }

    if (msg.type === "REQUEST_SYNC" && this._isPrimaryController()) {
      const liveState = { ...this.state };
      if (liveState.isPlaying && this.state.videoId) {
        const cur = this.engine.getCurrentTime();
        if (cur > 0) {
          liveState.position = cur;
          liveState.updatedAt = Date.now();
        }
      }
      game.socket.emit(SOCKET_NAME, {
        type: "STATE_UPDATE",
        state: liveState,
        senderId: game.user.id
      });
      game.socket.emit(SOCKET_NAME, {
        type: "PLAYLISTS_UPDATE",
        playlists: this.playlists,
        senderId: game.user.id
      });
      return;
    }

    if (msg.type === "CONTROL_REQUEST" && this._isPrimaryController() && game.user.isGM) {
      const sender = game.users.get(msg.senderId);
      const mode = game.settings.get(MODULE_ID, "controller") || "gm";
      const allowed =
        sender?.isGM ||
        mode === "all" ||
        (mode === "assistant" && (sender?.role ?? 0) >= CONST.USER_ROLES.ASSISTANT);
      if (!allowed) return;

      if (msg.action === "SET_STATE" && msg.payload) {
        await this._commitState(msg.payload);
      } else if (msg.action === "SET_PLAYLISTS" && msg.payload) {
        await this._commitPlaylists(msg.payload);
      }
    }
  }

  onRemoteStateSettingChange(newValue) {
    if (!newValue) return;
    const incoming = this._normalizeState(newValue);
    if ((incoming.version || 0) <= (this.state.version || 0)) return;
    this.state = incoming;
    this.engine.loadAndSync(this.state);
    this._emit("state");
  }

  onRemotePlaylistsSettingChange(newValue) {
    if (!newValue) return;
    this.playlists = this._normalizePlaylists(newValue);
    this._emit("playlists");
  }

  _checkDrift() {
    if (!this.state.videoId || !this.state.isPlaying) return;
    const engineType = this.engine.getEngineType();
    if (engineType !== "direct" && engineType !== "youtube") return;

    const expected = this.getLivePosition();
    const actual = this.engine.getCurrentTime();
    if (actual > 0 && Math.abs(actual - expected) > DRIFT_THRESHOLD_SECONDS) {
      this.engine.seek(expected);
    }
  }

  getLivePosition() {
    const base = Number(this.state.position) || 0;
    if (!this.state.isPlaying || !this.state.updatedAt) return Math.max(0, base);
    const elapsed = Math.max(0, (Date.now() - Number(this.state.updatedAt)) / 1000);
    const total = base + elapsed;
    return this.state.duration > 0 ? Math.min(total, this.state.duration) : total;
  }

  resync() {
    if (!this.state.videoId) return;
    this.engine.loadAndSync(this.state);
    ui.notifications?.info(game.i18n.localize("YTMS.Notifications.Resynced"));
    game.socket.emit(SOCKET_NAME, {
      type: "REQUEST_SYNC",
      senderId: game.user.id
    });
  }

  /* --------------------------- Playback Controls -------------------------- */

  async playTrack(track, { playlistId = "", trackIndex = -1 } = {}) {
    if (!this._ensurePermission() || !track?.videoId) return;
    await this._commitState({
      ...this.state,
      videoId: track.videoId,
      title: track.title || track.videoId,
      channel: track.channel || "",
      thumbnail: track.thumbnail || "",
      duration: Number(track.duration) || 0,
      isPlaying: true,
      position: 0,
      updatedAt: Date.now(),
      playlistId,
      trackIndex
    });
  }

  async togglePlayPause() {
    if (!this._ensurePermission()) return;
    if (!this.state.videoId) {
      const list = this.getActivePlaylist();
      if (list?.tracks?.length) {
        await this.playTrack(list.tracks[0], { playlistId: list.id, trackIndex: 0 });
      }
      return;
    }

    if (this.state.isPlaying) {
      const pos = this.engine.getCurrentTime() || this.getLivePosition();
      await this._commitState({
        ...this.state,
        isPlaying: false,
        position: Math.max(0, pos),
        updatedAt: Date.now()
      });
    } else {
      await this._commitState({
        ...this.state,
        isPlaying: true,
        position: Math.max(0, Number(this.state.position) || 0),
        updatedAt: Date.now()
      });
    }
  }

  async seekTo(seconds) {
    if (!this._ensurePermission() || !this.state.videoId) return;
    const clamped = Math.max(0, Number(seconds) || 0);
    await this._commitState({
      ...this.state,
      position: clamped,
      updatedAt: Date.now()
    });
  }

  async next({ auto = false } = {}) {
    if (!auto && !this._ensurePermission()) return;
    const list = this.playlists.lists.find((l) => l.id === this.state.playlistId) || this.getActivePlaylist();
    if (!list?.tracks?.length) {
      if (auto && this.state.loop === "one" && this.state.videoId) {
        await this._commitState({ ...this.state, position: 0, isPlaying: true, updatedAt: Date.now() });
      }
      return;
    }

    if (auto && this.state.loop === "one" && this.state.videoId) {
      await this._commitState({ ...this.state, position: 0, isPlaying: true, updatedAt: Date.now() });
      return;
    }

    let nextIdx = -1;
    if (this.state.shuffle && list.tracks.length > 1) {
      const candidates = list.tracks.map((_, i) => i).filter((i) => i !== this.state.trackIndex);
      nextIdx = candidates[Math.floor(Math.random() * candidates.length)];
    } else {
      nextIdx = (Number(this.state.trackIndex) >= 0 ? Number(this.state.trackIndex) : -1) + 1;
      if (nextIdx >= list.tracks.length) {
        if (this.state.loop === "all" || !auto) {
          nextIdx = 0;
        } else {
          await this._commitState({ ...this.state, isPlaying: false, position: 0, updatedAt: Date.now() });
          return;
        }
      }
    }

    const track = list.tracks[nextIdx];
    if (track) {
      await this._commitState({
        ...this.state,
        videoId: track.videoId,
        title: track.title || track.videoId,
        channel: track.channel || "",
        thumbnail: track.thumbnail || "",
        duration: Number(track.duration) || 0,
        isPlaying: true,
        position: 0,
        updatedAt: Date.now(),
        playlistId: list.id,
        trackIndex: nextIdx
      });
    }
  }

  async prev() {
    if (!this._ensurePermission()) return;
    if (this.engine.getCurrentTime() > 4) {
      await this.seekTo(0);
      return;
    }
    const list = this.playlists.lists.find((l) => l.id === this.state.playlistId) || this.getActivePlaylist();
    if (!list?.tracks?.length) return;
    let prevIdx = (Number(this.state.trackIndex) >= 0 ? Number(this.state.trackIndex) : 0) - 1;
    if (prevIdx < 0) prevIdx = list.tracks.length - 1;
    const track = list.tracks[prevIdx];
    if (track) {
      await this.playTrack(track, { playlistId: list.id, trackIndex: prevIdx });
    }
  }

  async cycleLoop() {
    if (!this._ensurePermission()) return;
    const order = ["none", "all", "one"];
    const next = order[(order.indexOf(this.state.loop) + 1) % order.length];
    await this._commitState({ ...this.state, loop: next });
  }

  async toggleShuffle() {
    if (!this._ensurePermission()) return;
    await this._commitState({ ...this.state, shuffle: !this.state.shuffle });
  }

  handleTrackEnded() {
    if (!this._isPrimaryController()) return;
    this.next({ auto: true });
  }

  /* -------------------------- Playlist Operations ------------------------- */

  getActivePlaylist() {
    return this.playlists.lists.find((l) => l.id === this.playlists.activeId) || this.playlists.lists[0];
  }

  async setActivePlaylist(id) {
    if (!this._ensurePermission()) return;
    if (!this.playlists.lists.some((l) => l.id === id)) return;
    await this._commitPlaylists({ ...this.playlists, activeId: id });
  }

  async createPlaylist(name) {
    if (!this._ensurePermission()) return null;
    const trimmed = String(name || "").trim() || game.i18n.localize("YTMS.UI.NewPlaylistDefault");
    const newList = { id: makeId("pl"), name: trimmed, tracks: [] };
    await this._commitPlaylists({
      activeId: newList.id,
      lists: [...this.playlists.lists, newList]
    });
    return newList;
  }

  async deleteActivePlaylist() {
    if (!this._ensurePermission()) return;
    const lists = this.playlists.lists.filter((l) => l.id !== this.playlists.activeId);
    if (!lists.length) {
      lists.push({ id: makeId("pl"), name: game.i18n.localize("YTMS.UI.NewPlaylistDefault"), tracks: [] });
    }
    await this._commitPlaylists({ activeId: lists[0].id, lists });
  }

  async addTracksToPlaylist(tracks, { playlistId = null, createName = null } = {}) {
    if (!this._ensurePermission()) return null;
    const listTracks = Array.isArray(tracks) ? tracks.filter((t) => t?.videoId) : [];
    if (!listTracks.length) return null;

    const lists = clone(this.playlists.lists);
    let target;

    if (createName) {
      target = { id: makeId("pl"), name: String(createName).trim() || "Playlist", tracks: [...listTracks] };
      lists.push(target);
    } else {
      const targetId = playlistId || this.playlists.activeId;
      target = lists.find((l) => l.id === targetId) || lists[0];
      target.tracks.push(...listTracks);
    }

    await this._commitPlaylists({ activeId: target.id, lists });
    return target;
  }

  /**
   * Import several playlists at once. A playlist whose name already exists is completed
   * with its missing tracks, so running the same import twice never creates duplicates.
   */
  async importPlaylists(incoming) {
    if (!this._ensurePermission() || !incoming?.length) return null;
    const lists = clone(this.playlists.lists);
    let activeId = null;
    let added = 0;

    for (const { name, tracks } of incoming) {
      let target = lists.find((l) => l.name.trim().toLowerCase() === name.trim().toLowerCase());
      if (!target) {
        target = { id: makeId("pl"), name, tracks: [] };
        lists.push(target);
      }
      const known = new Set(target.tracks.map((t) => t.videoId));
      const missing = tracks.filter((t) => !known.has(t.videoId));
      target.tracks.push(...missing);
      added += missing.length;
      activeId ??= target.id;
    }

    if (added) await this._commitPlaylists({ activeId, lists });
    return { added };
  }

  async removeTrackFromActive(index) {
    if (!this._ensurePermission()) return;
    const lists = clone(this.playlists.lists);
    const active = lists.find((l) => l.id === this.playlists.activeId);
    if (!active || index < 0 || index >= active.tracks.length) return;
    active.tracks.splice(index, 1);
    await this._commitPlaylists({ activeId: active.id, lists });
  }

  destroy() {
    if (this._driftTimer) {
      clearInterval(this._driftTimer);
      this._driftTimer = null;
    }
    game.socket.off(SOCKET_NAME, this._boundSocket);
  }
}
