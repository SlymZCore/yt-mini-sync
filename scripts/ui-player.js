import { DEFAULT_UI_STATE, MODULE_ID, clamp, formatTime } from "./constants.js";
import { FireAshFX } from "./fx-fire-ash.js";
import { convertRipperPlaylists, readRipperWorldLists } from "./ripper-import.js";
import { importPlaylist, searchVideos } from "./youtube-api.js";

function esc(str) {
  if (foundry.utils?.escapeHTML) return foundry.utils.escapeHTML(String(str ?? ""));
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function t(key, data = null) {
  return data ? game.i18n.format(key, data) : game.i18n.localize(key);
}

export class MiniPlayerUI {
  constructor(engine, sync) {
    this.engine = engine;
    this.sync = sync;
    this.root = null;
    this.mediaHost = null;
    this.uiState = { ...DEFAULT_UI_STATE };
    this.drawerOpen = false;
    this.searchResults = [];
    this.searchLoading = false;
    this.searchError = false;
    this.importLoading = false;
    this.autoplayBlocked = false;
    this.engineType = "idle";
    this.currentTime = 0;
    this.currentDuration = 0;
    this._dragState = null;
    this._volHideTimer = null;
    this._volDragging = false;
    this._pillAnimTimer = null;
    this._drawerAnimTimer = null;
    this._fabAnimTimer = null;
    this.fx = new FireAshFX();
    this._onVolPointerUp = () => {
      if (!this._volDragging) return;
      this._volDragging = false;
      const volWrap = this.root?.querySelector(".ytms-volume-wrap");
      const flyout = this.root?.querySelector('[data-role="volFlyout"]');
      if (!volWrap?.matches(":hover") && !flyout?.matches(":hover")) {
        this._scheduleHideVolume();
      }
    };
    this._onResize = () => this._clampAndApplyPosition();
  }

  mount() {
    const saved = game.settings.get(MODULE_ID, "uiState");
    this.uiState = { ...DEFAULT_UI_STATE, ...(saved && typeof saved === "object" ? saved : {}) };
    const shouldResetPos = (saved?.posVersion || 0) < DEFAULT_UI_STATE.posVersion;
    if (shouldResetPos) {
      this.uiState.left = null;
      this.uiState.top = null;
      this.uiState.collapsed = false;
      this.uiState.posVersion = DEFAULT_UI_STATE.posVersion;
    }

    const existing = document.getElementById("ytms-root");
    if (existing) existing.remove();

    this.root = document.createElement("div");
    this.root.id = "ytms-root";
    this.root.className = "ytms-root";

    this.root.innerHTML = `
      <div class="ytms-video-box" data-role="videoBox" style="display:none;"></div>

      <div class="ytms-drawer" data-role="drawer" style="display:none;">
        <div class="ytms-tabs">
          <button type="button" class="ytms-tab" data-tab="search">
            <i class="fa-solid fa-magnifying-glass"></i> ${esc(t("YTMS.UI.TabSearch"))}
          </button>
          <button type="button" class="ytms-tab" data-tab="playlists">
            <i class="fa-solid fa-list"></i> ${esc(t("YTMS.UI.TabPlaylists"))}
          </button>
        </div>

        <div class="ytms-tab-panel" data-panel="search">
          <form class="ytms-inline-form" data-role="searchForm">
            <input type="text" class="ytms-input" data-role="searchInput" placeholder="${esc(t("YTMS.UI.SearchPlaceholder"))}" />
            <button type="submit" class="ytms-btn ytms-btn-accent" data-role="searchBtn" title="${esc(t("YTMS.UI.SearchButton"))}">
              <i class="fa-solid fa-magnifying-glass"></i>
            </button>
          </form>
          <div class="ytms-list" data-role="searchResults"></div>
        </div>

        <div class="ytms-tab-panel" data-panel="playlists" style="display:none;">
          <form class="ytms-inline-form" data-role="importForm">
            <input type="text" class="ytms-input" data-role="importInput" placeholder="${esc(t("YTMS.UI.ImportPlaceholder"))}" />
            <button type="submit" class="ytms-btn ytms-btn-accent" data-role="importBtn" title="${esc(t("YTMS.UI.ImportButton"))}">
              <i class="fa-solid fa-download"></i>
            </button>
            <button type="button" class="ytms-btn ytms-btn-accent" data-action="import-ripper" data-role="ripperImportBtn" title="${esc(t("YTMS.UI.ImportRipper"))}">
              <i class="fa-solid fa-file-import"></i>
            </button>
          </form>
          <div class="ytms-playlist-bar">
            <select class="ytms-select" data-role="playlistSelect"></select>
            <button type="button" class="ytms-icon-btn" data-action="new-playlist" title="${esc(t("YTMS.UI.NewPlaylist"))}">
              <i class="fa-solid fa-plus"></i>
            </button>
            <button type="button" class="ytms-icon-btn" data-action="delete-playlist" title="${esc(t("YTMS.UI.DeletePlaylist"))}">
              <i class="fa-solid fa-trash"></i>
            </button>
            <button type="button" class="ytms-icon-btn" data-action="toggle-shuffle" data-role="shuffleBtn" title="${esc(t("YTMS.UI.Shuffle"))}">
              <i class="fa-solid fa-shuffle"></i>
            </button>
            <button type="button" class="ytms-icon-btn" data-action="cycle-loop" data-role="loopBtn" title="${esc(t("YTMS.UI.LoopAll"))}">
              <i class="fa-solid fa-repeat"></i>
            </button>
          </div>
          <div class="ytms-list" data-role="playlistTracks"></div>
        </div>

        <div class="ytms-drawer-footer">
          <span class="ytms-engine-badge" data-role="engineBadge"></span>
          <div class="ytms-footer-actions">
            <button type="button" class="ytms-icon-btn" data-action="cycle-theme" data-role="themeBtn" title="">
              <i class="fa-solid fa-circle-half-stroke"></i>
            </button>
            <button type="button" class="ytms-icon-btn" data-action="resync" title="${esc(t("YTMS.UI.Resync"))}">
              <i class="fa-solid fa-rotate"></i>
            </button>
            <button type="button" class="ytms-icon-btn" data-action="settings" title="${esc(t("YTMS.UI.OpenSettings"))}">
              <i class="fa-solid fa-gear"></i>
            </button>
          </div>
        </div>
      </div>

      <button type="button" class="ytms-fab" data-action="expand" title="${esc(t("YTMS.UI.Expand"))}" style="display:none;">
        <span class="ytms-fab-seed" data-role="fabSeed" aria-hidden="true"></span>
        <i class="fa-solid fa-music"></i>
        <span class="ytms-fab-dot" data-role="fabDot"></span>
      </button>

      <div class="ytms-vol-flyout" data-role="volFlyout" aria-label="${esc(t("YTMS.UI.Volume"))}">
        <div class="ytms-vol-flyout-inner">
          <button type="button" class="ytms-icon-btn" data-action="mute" data-role="flyoutMuteBtn" title="${esc(t("YTMS.UI.Mute"))}">
            <i class="fa-solid fa-volume-high"></i>
          </button>
          <input type="range" class="ytms-vol-slider" data-role="volSlider" min="0" max="100" step="1" title="${esc(t("YTMS.UI.Volume"))}" />
          <span class="ytms-vol-pct" data-role="volPct">50%</span>
        </div>
      </div>

      <div class="ytms-pill" data-role="pill">
        <div class="ytms-theme-chrome" aria-hidden="true">
          <span class="ytms-deco-left"></span>
          <span class="ytms-deco-right"></span>
          <span class="ytms-deco-frame"></span>
        </div>

        <div class="ytms-rsi-header" aria-hidden="true">
          <span class="ytms-rsi-id">RSI // MFD-AUD 04</span>
          <span class="ytms-rsi-ticks"></span>
          <span class="ytms-rsi-tag">SYNC</span>
        </div>

        <div class="ytms-pill-row">
          <div class="ytms-drag-handle" data-role="dragHandle" title="${esc(t("YTMS.UI.Drag"))}">
            <span class="ytms-status-dot" data-role="statusDot"></span>
          </div>

          <div class="ytms-controls" data-role="controls">
            <button type="button" class="ytms-icon-btn" data-action="prev" title="${esc(t("YTMS.UI.Prev"))}">
              <i class="fa-solid fa-backward-step"></i>
            </button>
            <button type="button" class="ytms-icon-btn ytms-play-btn" data-action="play-pause" data-role="playBtn" title="${esc(t("YTMS.UI.Play"))}">
              <i class="fa-solid fa-play"></i>
            </button>
            <button type="button" class="ytms-icon-btn" data-action="next" title="${esc(t("YTMS.UI.Next"))}">
              <i class="fa-solid fa-forward-step"></i>
            </button>
          </div>

          <div class="ytms-track-info" data-action="toggle-drawer" title="${esc(t("YTMS.UI.ToggleDrawer"))}">
            <div class="ytms-track-title" data-role="trackTitle">${esc(t("YTMS.UI.NoTrack"))}</div>
            <div class="ytms-track-meta">
              <span data-role="timeLabel">0:00 / 0:00</span>
            </div>
          </div>

          <button type="button" class="ytms-unlock-btn" data-action="unlock-audio" data-role="unlockBtn" style="display:none;" title="${esc(t("YTMS.UI.EnableAudioHint"))}">
            <i class="fa-solid fa-volume-high"></i> ${esc(t("YTMS.UI.EnableAudio"))}
          </button>

          <div class="ytms-volume-wrap" title="${esc(t("YTMS.UI.Volume"))}">
            <button type="button" class="ytms-icon-btn" data-action="mute" data-role="muteBtn" title="${esc(t("YTMS.UI.Mute"))}">
              <i class="fa-solid fa-volume-high"></i>
            </button>
          </div>

          <div class="ytms-right-actions">
            <button type="button" class="ytms-icon-btn" data-action="toggle-video" data-role="videoBtn" title="${esc(t("YTMS.UI.ToggleVideo"))}">
              <i class="fa-solid fa-tv"></i>
            </button>
            <button type="button" class="ytms-icon-btn" data-action="toggle-drawer" data-role="drawerBtn" title="${esc(t("YTMS.UI.ToggleDrawer"))}">
              <i class="fa-solid fa-magnifying-glass"></i>
            </button>
            <button type="button" class="ytms-icon-btn" data-action="collapse" title="${esc(t("YTMS.UI.Collapse"))}">
              <i class="fa-solid fa-minus"></i>
            </button>
          </div>
        </div>

        <div class="ytms-seek-bar" data-role="seekBar" title="${esc(t("YTMS.UI.Seek"))}">
          <div class="ytms-seek-fill" data-role="seekFill"></div>
        </div>
      </div>
    `;

    document.body.appendChild(this.root);

    this.mediaHost = this.root.querySelector('[data-role="videoBox"]');
    this.engine.init(this.mediaHost, {
      onEnded: () => this.sync.handleTrackEnded(),
      onEngineChange: (type) => {
        this.engineType = type;
        this._updateEngineBadge();
        this._updateVideoVisibility();
      },
      onAutoplayBlocked: (blocked) => {
        this.autoplayBlocked = blocked;
        this._updateAutoplayBanner();
        if (blocked) {
          ui.notifications?.info(t("YTMS.Notifications.AutoplayBlocked"));
        }
      },
      onTimeUpdate: (cur, dur) => {
        this.currentTime = cur;
        this.currentDuration = dur || this.sync.state.duration || 0;
        this._updateTimeUI();
      }
    });

    // Apply saved local volume & mute
    const localVol = clamp(game.settings.get(MODULE_ID, "localVolume"), 0, 100);
    const localMuted = Boolean(game.settings.get(MODULE_ID, "localMuted"));
    this.engine.setVolume(localVol);
    this.engine.setMuted(localMuted);
    this.engine.setVideoVisible(this.uiState.showVideo);
    this.root.querySelector('[data-role="volSlider"]').value = String(localVol);

    this._bindEvents();
    this._syncUIFromState();
    this._updateVolumeUI();
    this._applyTheme();
    this._updateRipperImportVisibility();
    this._updateVideoVisibility();
    this._updateCollapsedUI();
    this._setActiveTab(this.uiState.activeTab || "search", false);
    this._renderSearchResults();
    this._renderPlaylists();
    this._applyInitialPosition();
    if (shouldResetPos) {
      this._saveUiState();
    }

    window.addEventListener("resize", this._onResize);
    this.sync.onChange((ev) => {
      if (ev === "state" || ev === "init") this._syncUIFromState();
      if (ev === "playlists" || ev === "init") this._renderPlaylists();
      if (ev === "state") this._renderPlaylists();
    });
  }

  _bindEvents() {
    this.root.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-action]");
      if (btn) {
        this._handleAction(btn.dataset.action, btn);
        return;
      }
      const tab = ev.target.closest("[data-tab]");
      if (tab) {
        this._setActiveTab(tab.dataset.tab, true);
      }
    });

    const volSlider = this.root.querySelector('[data-role="volSlider"]');
    const volWrap = this.root.querySelector(".ytms-volume-wrap");
    const volFlyout = this.root.querySelector('[data-role="volFlyout"]');

    const showVol = () => this._showVolume();
    const hideVol = () => this._scheduleHideVolume();

    volWrap.addEventListener("mouseenter", showVol);
    volWrap.addEventListener("mouseleave", hideVol);
    volFlyout.addEventListener("mouseenter", showVol);
    volFlyout.addEventListener("mouseleave", hideVol);

    volSlider.addEventListener("pointerdown", () => {
      this._volDragging = true;
      this._showVolume();
    });
    window.addEventListener("pointerup", this._onVolPointerUp);
    window.addEventListener("pointercancel", this._onVolPointerUp);

    volSlider.addEventListener("input", (ev) => {
      const val = clamp(ev.target.value, 0, 100);
      this.engine.setVolume(val);
      if (val > 0 && this.engine.muted) {
        this.engine.setMuted(false);
        game.settings.set(MODULE_ID, "localMuted", false);
      }
      game.settings.set(MODULE_ID, "localVolume", val);
      this._updateVolumeUI();
    });

    const seekBar = this.root.querySelector('[data-role="seekBar"]');
    seekBar.addEventListener("click", (ev) => {
      if (!this.sync.canControl()) return;
      const dur = this.currentDuration || this.sync.state.duration || 0;
      if (dur <= 0) return;
      const rect = seekBar.getBoundingClientRect();
      const ratio = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
      this.sync.seekTo(ratio * dur);
    });

    const searchForm = this.root.querySelector('[data-role="searchForm"]');
    searchForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      this._runSearch();
    });

    const importForm = this.root.querySelector('[data-role="importForm"]');
    importForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      this._runImport();
    });

    const playlistSelect = this.root.querySelector('[data-role="playlistSelect"]');
    playlistSelect.addEventListener("change", (ev) => {
      this.sync.setActivePlaylist(ev.target.value);
    });

    // Drag handling on pill handle & collapsed FAB
    const handle = this.root.querySelector('[data-role="dragHandle"]');
    const fab = this.root.querySelector(".ytms-fab");
    this._bindDrag(handle);
    this._bindDrag(fab, true);
  }

  _bindDrag(el, isFab = false) {
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      const rect = this.root.getBoundingClientRect();
      this._dragState = {
        startX: ev.clientX,
        startY: ev.clientY,
        origLeft: rect.left,
        origTop: rect.top,
        moved: false,
        isFab
      };
      el.setPointerCapture(ev.pointerId);
    });

    el.addEventListener("pointermove", (ev) => {
      if (!this._dragState) return;
      const dx = ev.clientX - this._dragState.startX;
      const dy = ev.clientY - this._dragState.startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        this._dragState.moved = true;
      }
      if (!this._dragState.moved) return;

      const left = this._dragState.origLeft + dx;
      const top = this._dragState.origTop + dy;
      this.uiState.left = left;
      this.uiState.top = top;
      this._clampAndApplyPosition(false);
    });

    const finishDrag = (ev) => {
      if (!this._dragState) return;
      const moved = this._dragState.moved;
      this._dragState = null;
      try { el.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
      if (moved) {
        this._clampAndApplyPosition(true);
        if (isFab) {
          // Suppress the click event right after dragging the FAB
          const blocker = (e) => { e.stopPropagation(); e.preventDefault(); };
          el.addEventListener("click", blocker, { capture: true, once: true });
          setTimeout(() => el.removeEventListener("click", blocker, { capture: true }), 0);
        }
      }
    };

    el.addEventListener("pointerup", finishDrag);
    el.addEventListener("pointercancel", finishDrag);
  }

  _applyInitialPosition() {
    if (this.uiState.left === null || this.uiState.top === null) {
      this.uiState.left = Math.max(16, Math.round(window.innerWidth - 344 - 330));
      this.uiState.top = 12;
    }
    this._clampAndApplyPosition(false);
  }

  resetPosition() {
    this.uiState.left = null;
    this.uiState.top = null;
    this.uiState.collapsed = false;
    this.uiState.posVersion = DEFAULT_UI_STATE.posVersion;
    this._updateCollapsedUI();
    this._applyInitialPosition();
    this._saveUiState();
  }

  _clampAndApplyPosition(persist = false) {
    if (!this.root) return;
    const rect = this.root.getBoundingClientRect();
    const w = rect.width || 336;
    const h = rect.height || 46;
    const maxLeft = Math.max(8, window.innerWidth - w - 8);
    const maxTop = Math.max(8, window.innerHeight - h - 8);

    const left = clamp(this.uiState.left ?? maxLeft, 8, maxLeft);
    const top = clamp(this.uiState.top ?? maxTop, 8, maxTop);
    this.uiState.left = Math.round(left);
    this.uiState.top = Math.round(top);

    this.root.style.left = `${this.uiState.left}px`;
    this.root.style.top = `${this.uiState.top}px`;

    // Position drawer/video box above when in bottom half, below when in top half
    const openUpward = this.uiState.top > window.innerHeight * 0.45;
    this.root.classList.toggle("ytms-open-up", openUpward);
    this.root.classList.toggle("ytms-open-down", !openUpward);

    if (persist) {
      this._saveUiState();
    }
  }

  _saveUiState() {
    game.settings.set(MODULE_ID, "uiState", { ...this.uiState });
  }

  async _handleAction(action, btn) {
    switch (action) {
      case "prev":
        await this.sync.prev();
        break;
      case "play-pause":
        await this.sync.togglePlayPause();
        break;
      case "next":
        await this.sync.next();
        break;
      case "mute": {
        const nextMuted = !this.engine.muted;
        this.engine.setMuted(nextMuted);
        await game.settings.set(MODULE_ID, "localMuted", nextMuted);
        this._updateVolumeUI();
        break;
      }
      case "toggle-video":
        this.uiState.showVideo = !this.uiState.showVideo;
        this.engine.setVideoVisible(this.uiState.showVideo);
        this._updateVideoVisibility();
        this._saveUiState();
        break;
      case "toggle-drawer":
        this._setDrawerOpen(!this.drawerOpen, true);
        break;
      case "collapse":
        this._setCollapsed(true, true);
        break;
      case "expand":
        this._setCollapsed(false, true);
        break;
      case "unlock-audio":
        this.engine.retryGestureResume();
        break;
      case "resync":
        this.sync.resync();
        break;
      case "cycle-theme": {
        const order = ["default", "arcane", "parchment", "rsi"];
        const current = this._getTheme();
        const next = order[(order.indexOf(current) + 1) % order.length];
        await game.settings.set(MODULE_ID, "theme", next);
        this._applyTheme();
        const label = this._getThemeLabel(next);
        ui.notifications?.info(t("YTMS.Notifications.AnimationChanged", { style: label }));
        break;
      }
      case "settings":
        game.settings.sheet.render(true);
        break;
      case "new-playlist": {
        if (!this.sync.canControl()) {
          ui.notifications?.warn(t("YTMS.Notifications.NoPermission"));
          return;
        }
        const name = await this._promptText(t("YTMS.UI.NewPlaylist"), t("YTMS.UI.NewPlaylistPrompt"));
        if (name !== null) {
          await this.sync.createPlaylist(name);
        }
        break;
      }
      case "delete-playlist": {
        if (!this.sync.canControl()) {
          ui.notifications?.warn(t("YTMS.Notifications.NoPermission"));
          return;
        }
        const active = this.sync.getActivePlaylist();
        if (!active) return;
        const ok = await this._confirmDialog(
          t("YTMS.UI.DeletePlaylist"),
          t("YTMS.UI.DeletePlaylistConfirm", { name: active.name })
        );
        if (ok) await this.sync.deleteActivePlaylist();
        break;
      }
      case "import-ripper":
        await this._runRipperImport();
        break;
      case "toggle-shuffle":
        await this.sync.toggleShuffle();
        break;
      case "cycle-loop":
        await this.sync.cycleLoop();
        break;
      case "play-search": {
        const idx = Number(btn.dataset.index);
        const track = this.searchResults[idx];
        if (track) await this.sync.playTrack(track);
        break;
      }
      case "add-search": {
        const idx = Number(btn.dataset.index);
        const track = this.searchResults[idx];
        if (track) {
          const target = await this.sync.addTracksToPlaylist([track]);
          if (target) {
            ui.notifications?.info(t("YTMS.Notifications.AddedTrack", { playlist: target.name, title: track.title }));
          }
        }
        break;
      }
      case "play-pl-track": {
        const idx = Number(btn.dataset.index);
        const active = this.sync.getActivePlaylist();
        const track = active?.tracks?.[idx];
        if (track) {
          await this.sync.playTrack(track, { playlistId: active.id, trackIndex: idx });
        }
        break;
      }
      case "remove-pl-track": {
        const idx = Number(btn.dataset.index);
        await this.sync.removeTrackFromActive(idx);
        break;
      }
    }
  }

  async _promptText(title, label) {
    if (foundry.applications?.api?.DialogV2?.prompt) {
      try {
        return await foundry.applications.api.DialogV2.prompt({
          window: { title },
          content: `<label style="display:block;margin-bottom:6px;">${esc(label)}</label><input name="value" type="text" style="width:100%;" autofocus />`,
          ok: {
            callback: (_ev, button) => button.form?.elements?.value?.value ?? ""
          },
          rejectClose: false
        });
      } catch {
        return null;
      }
    }
    return globalThis.prompt(label) ?? null;
  }

  async _confirmDialog(title, content) {
    if (foundry.applications?.api?.DialogV2?.confirm) {
      return Boolean(await foundry.applications.api.DialogV2.confirm({
        window: { title },
        content: `<p>${esc(content)}</p>`,
        rejectClose: false
      }));
    }
    return globalThis.confirm(content);
  }

  toggleCollapse() {
    this._setCollapsed(!this.uiState.collapsed, true);
  }

  _clearAnimTimers() {
    if (this._pillAnimTimer) {
      clearTimeout(this._pillAnimTimer);
      this._pillAnimTimer = null;
    }
    if (this._fabAnimTimer) {
      clearTimeout(this._fabAnimTimer);
      this._fabAnimTimer = null;
    }
  }

  _getTheme() {
    try {
      const val = game.settings.get(MODULE_ID, "theme");
      return ["default", "arcane", "parchment", "rsi"].includes(val) ? val : "default";
    } catch {
      return "default";
    }
  }

  _getThemeLabel(theme = this._getTheme()) {
    const keyMap = {
      default: "YTMS.Settings.Theme.Default",
      arcane: "YTMS.Settings.Theme.Arcane",
      parchment: "YTMS.Settings.Theme.Parchment",
      rsi: "YTMS.Settings.Theme.RSI"
    };
    return t(keyMap[theme] || keyMap.default);
  }

  _areAnimationsEnabled() {
    try {
      return game.settings.get(MODULE_ID, "enableAnimations") !== false;
    } catch {
      return true;
    }
  }

  _applyTheme() {
    if (!this.root) return;
    const theme = this._getTheme();
    this.root.dataset.theme = theme;

    const btn = this.root.querySelector('[data-role="themeBtn"]');
    if (btn) {
      const iconMap = {
        default: "fa-circle-half-stroke",
        arcane: "fa-fire",
        parchment: "fa-scroll",
        rsi: "fa-rocket"
      };
      btn.innerHTML = `<i class="fa-solid ${iconMap[theme] || iconMap.default}"></i>`;
      btn.title = t("YTMS.UI.CycleAnimation", { style: this._getThemeLabel(theme) });
    }
    this._clampAndApplyPosition(false);
  }

  _clearAnimClasses(el) {
    if (!el) return;
    el.style.clipPath = "";
    el.style.removeProperty("--ytms-morph-dx");
    el.style.removeProperty("--ytms-morph-dy");
    el.classList.remove(
      "ytms-anim-classic-in",
      "ytms-anim-classic-out",
      "ytms-anim-ignite",
      "ytms-anim-ash",
      "ytms-anim-parchment-in",
      "ytms-anim-parchment-out",
      "ytms-anim-rsi-in",
      "ytms-anim-rsi-out",
      "ytms-fab-morph",
      "ytms-fab-emerge",
      "ytms-fab-emerge-classic",
      "ytms-fab-emerge-rsi"
    );
  }

  _restartClass(el, className) {
    if (!el) return;
    this._clearAnimClasses(el);
    void el.offsetWidth;
    el.classList.add(className);
  }

  _setCollapsed(collapsed, animate = true) {
    const next = Boolean(collapsed);
    const pill = this.root?.querySelector('[data-role="pill"]');
    const fab = this.root?.querySelector(".ytms-fab");
    if (!pill || !fab) return;

    this._clearAnimTimers();
    this.fx.cancelElement(pill);
    this.uiState.collapsed = next;
    const runAnim = animate && this._areAnimationsEnabled();
    const theme = this._getTheme();

    if (next) {
      // Hide volume flyout immediately
      if (this._volHideTimer) {
        clearTimeout(this._volHideTimer);
        this._volHideTimer = null;
      }
      this._volDragging = false;
      this.root.querySelector('[data-role="volFlyout"]')?.classList.remove("is-open");

      if (this.drawerOpen) {
        this._setDrawerOpen(false, runAnim);
      }

      if (!runAnim) {
        this._clearAnimClasses(pill);
        this._clearAnimClasses(fab);
        this._updateCollapsedUI();
        this._clampAndApplyPosition(true);
        return;
      }

      const outMap = {
        default: { cls: "ytms-anim-classic-out" },
        arcane: { cls: "ytms-anim-ash" },
        parchment: { cls: "ytms-anim-parchment-out" },
        rsi: { cls: "ytms-anim-rsi-out" }
      };
      const cfg = outMap[theme] || outMap.default;

      // Capture the exact screen center of the left status dot before collapse
      const statusDot = pill.querySelector('[data-role="statusDot"]');
      const dotRect = statusDot?.getBoundingClientRect() || null;

      this._restartClass(pill, cfg.cls);

      const onComplete = () => {
        if (!this.uiState.collapsed || !this.root) return;
        this._clearAnimClasses(pill);
        this._updateCollapsedUI();
        this._clampAndApplyPosition(true);

        if (dotRect && dotRect.width > 0) {
          const fabRect = fab.getBoundingClientRect();
          const dx = (dotRect.left + dotRect.width * 0.5) - (fabRect.left + fabRect.width * 0.5);
          const dy = (dotRect.top + dotRect.height * 0.5) - (fabRect.top + fabRect.height * 0.5);
          fab.style.setProperty("--ytms-morph-dx", `${dx.toFixed(1)}px`);
          fab.style.setProperty("--ytms-morph-dy", `${dy.toFixed(1)}px`);
        } else {
          fab.style.setProperty("--ytms-morph-dx", "0px");
          fab.style.setProperty("--ytms-morph-dy", "0px");
        }

        fab.classList.remove("ytms-fab-morph");
        void fab.offsetWidth;
        fab.classList.add("ytms-fab-morph");

        this._fabAnimTimer = setTimeout(() => {
          this._fabAnimTimer = null;
          this._clearAnimClasses(fab);
        }, 480);
      };

      if (theme === "parchment") {
        this.fx.parchmentBurn(pill, { duration: 0.78, intensity: 1.1, onComplete });
      } else if (theme === "rsi") {
        this.fx.rsiShutdown(pill, { direction: "rl", endOffset: 36, duration: 0.48, intensity: 1.05, onComplete });
      } else if (theme === "arcane") {
        this.fx.ash(pill, { direction: "rl", endOffset: 36, duration: 0.58, intensity: 1.05, onComplete });
      } else {
        this.fx.classicOut(pill, { direction: "rl", endOffset: 36, duration: 0.28, onComplete });
      }
    } else {
      this._clearAnimClasses(pill);
      this._clearAnimClasses(fab);
      this._updateCollapsedUI();
      this._clampAndApplyPosition(true);

      if (runAnim) {
        const inMap = {
          default: { cls: "ytms-anim-classic-in" },
          arcane: { cls: "ytms-anim-ignite" },
          parchment: { cls: "ytms-anim-parchment-in" },
          rsi: { cls: "ytms-anim-rsi-in" }
        };
        const cfg = inMap[theme] || inMap.default;

        this._restartClass(pill, cfg.cls);

        const onComplete = () => {
          if (this.uiState.collapsed || !this.root) return;
          this._clearAnimClasses(pill);
        };

        if (theme === "parchment") {
          this.fx.parchmentUnroll(pill, { duration: 0.72, intensity: 1.05, onComplete });
        } else if (theme === "rsi") {
          this.fx.rsiBoot(pill, { direction: "lr", startOffset: 36, duration: 0.54, intensity: 1.05, onComplete });
        } else if (theme === "arcane") {
          this.fx.ignite(pill, { direction: "lr", startOffset: 36, duration: 0.6, intensity: 1.05, onComplete });
        } else {
          this.fx.classicIn(pill, { direction: "lr", startOffset: 36, duration: 0.34, onComplete });
        }
      }
    }
  }

  _setDrawerOpen(open, animate = true) {
    const next = Boolean(open) && !this.uiState.collapsed;
    const drawer = this.root?.querySelector('[data-role="drawer"]');
    const btn = this.root?.querySelector('[data-role="drawerBtn"]');
    if (!drawer || !btn) return;

    if (this._drawerAnimTimer) {
      clearTimeout(this._drawerAnimTimer);
      this._drawerAnimTimer = null;
    }
    this.fx.cancelElement(drawer);

    this.drawerOpen = next;
    btn.classList.toggle("is-active", next);
    const runAnim = animate && this._areAnimationsEnabled();
    const theme = this._getTheme();
    const openUp = this.root.classList.contains("ytms-open-up");

    if (next) {
      drawer.style.display = "flex";
      this._clearAnimClasses(drawer);
      this._clampAndApplyPosition(false);

      if (runAnim) {
        const dir = openUp ? "bt" : "tb";
        const inMap = {
          default: { cls: "ytms-anim-classic-in" },
          arcane: { cls: "ytms-anim-ignite" },
          parchment: { cls: "ytms-anim-parchment-in" },
          rsi: { cls: "ytms-anim-rsi-in" }
        };
        const cfg = inMap[theme] || inMap.default;

        this._restartClass(drawer, cfg.cls);

        const onComplete = () => {
          if (!this.drawerOpen || !this.root) return;
          this._clearAnimClasses(drawer);
        };

        if (theme === "parchment") {
          this.fx.parchmentUnroll(drawer, { duration: 0.64, intensity: 1.05, onComplete });
        } else if (theme === "rsi") {
          this.fx.rsiBoot(drawer, { direction: dir, startOffset: 0, duration: 0.5, intensity: 1.0, onComplete });
        } else if (theme === "arcane") {
          this.fx.ignite(drawer, { direction: dir, startOffset: 0, duration: 0.54, intensity: 1.0, onComplete });
        } else {
          this.fx.classicIn(drawer, { direction: dir, startOffset: 0, duration: 0.3, onComplete });
        }
      }
    } else {
      if (!runAnim || drawer.style.display === "none") {
        this._clearAnimClasses(drawer);
        drawer.style.display = "none";
        return;
      }

      const dir = openUp ? "tb" : "bt";
      const outMap = {
        default: { cls: "ytms-anim-classic-out" },
        arcane: { cls: "ytms-anim-ash" },
        parchment: { cls: "ytms-anim-parchment-out" },
        rsi: { cls: "ytms-anim-rsi-out" }
      };
      const cfg = outMap[theme] || outMap.default;

      this._restartClass(drawer, cfg.cls);

      const onComplete = () => {
        if (this.drawerOpen || !this.root) return;
        drawer.style.display = "none";
        this._clearAnimClasses(drawer);
      };

      if (theme === "parchment") {
        this.fx.parchmentBurn(drawer, { duration: 0.68, intensity: 1.1, onComplete });
      } else if (theme === "rsi") {
        this.fx.rsiShutdown(drawer, { direction: dir, endOffset: 0, duration: 0.46, intensity: 1.0, onComplete });
      } else if (theme === "arcane") {
        this.fx.ash(drawer, { direction: dir, endOffset: 0, duration: 0.52, intensity: 1.0, onComplete });
      } else {
        this.fx.classicOut(drawer, { direction: dir, endOffset: 0, duration: 0.26, onComplete });
      }
    }
  }

  _showVolume() {
    if (this.uiState.collapsed) return;
    if (this._volHideTimer) {
      clearTimeout(this._volHideTimer);
      this._volHideTimer = null;
    }
    this.root?.querySelector('[data-role="volFlyout"]')?.classList.add("is-open");
  }

  _scheduleHideVolume() {
    if (this._volDragging) return;
    if (this._volHideTimer) clearTimeout(this._volHideTimer);
    this._volHideTimer = setTimeout(() => {
      this._volHideTimer = null;
      if (!this._volDragging) {
        this.root?.querySelector('[data-role="volFlyout"]')?.classList.remove("is-open");
      }
    }, 160);
  }

  _updateCollapsedUI() {
    const pill = this.root.querySelector('[data-role="pill"]');
    const fab = this.root.querySelector(".ytms-fab");
    pill.style.display = this.uiState.collapsed ? "none" : "flex";
    fab.style.display = this.uiState.collapsed ? "flex" : "none";
    this.root.classList.toggle("ytms-collapsed", this.uiState.collapsed);
    if (this.uiState.collapsed) {
      if (this._volHideTimer) {
        clearTimeout(this._volHideTimer);
        this._volHideTimer = null;
      }
      this._volDragging = false;
      this.root.querySelector('[data-role="volFlyout"]')?.classList.remove("is-open");
    }
    this._updateVideoVisibility();
  }

  _updateDrawerVisibility() {
    const drawer = this.root.querySelector('[data-role="drawer"]');
    const btn = this.root.querySelector('[data-role="drawerBtn"]');
    drawer.style.display = this.drawerOpen && !this.uiState.collapsed ? "flex" : "none";
    btn.classList.toggle("is-active", this.drawerOpen);
    this._clampAndApplyPosition(false);
  }

  _updateVideoVisibility() {
    const show = Boolean(this.uiState.showVideo) && !this.uiState.collapsed;
    this.mediaHost.style.display = show ? "flex" : "none";
    const btn = this.root.querySelector('[data-role="videoBtn"]');
    btn.classList.toggle("is-active", Boolean(this.uiState.showVideo));
    this.root.classList.toggle("ytms-has-video", show);
  }

  _updateRipperImportVisibility() {
    const btn = this.root?.querySelector('[data-role="ripperImportBtn"]');
    if (btn) btn.style.display = game.settings.get(MODULE_ID, "showRipperImport") ? "" : "none";
  }

  _setActiveTab(tab, persist = true) {
    const chosen = tab === "playlists" ? "playlists" : "search";
    this.uiState.activeTab = chosen;
    for (const el of this.root.querySelectorAll(".ytms-tab")) {
      el.classList.toggle("is-active", el.dataset.tab === chosen);
    }
    for (const panel of this.root.querySelectorAll(".ytms-tab-panel")) {
      panel.style.display = panel.dataset.panel === chosen ? "flex" : "none";
    }
    if (persist) this._saveUiState();
  }

  _syncUIFromState() {
    const s = this.sync.state;
    const canCtrl = this.sync.canControl();

    const titleEl = this.root.querySelector('[data-role="trackTitle"]');
    titleEl.textContent = s.title || t("YTMS.UI.NoTrack");
    titleEl.title = s.title ? `${s.title}${s.channel ? ` — ${s.channel}` : ""}` : t("YTMS.UI.NoTrack");

    const playBtn = this.root.querySelector('[data-role="playBtn"]');
    playBtn.innerHTML = s.isPlaying
      ? '<i class="fa-solid fa-pause"></i>'
      : '<i class="fa-solid fa-play"></i>';
    playBtn.title = canCtrl ? (s.isPlaying ? t("YTMS.UI.Pause") : t("YTMS.UI.Play")) : t("YTMS.UI.ReadOnly");

    const controls = this.root.querySelector('[data-role="controls"]');
    controls.classList.toggle("is-readonly", !canCtrl);
    for (const b of controls.querySelectorAll("button")) {
      b.disabled = !canCtrl;
    }

    const statusDot = this.root.querySelector('[data-role="statusDot"]');
    const fabDot = this.root.querySelector('[data-role="fabDot"]');
    const fabSeed = this.root.querySelector('[data-role="fabSeed"]');
    statusDot.classList.toggle("is-playing", Boolean(s.isPlaying));
    fabDot.classList.toggle("is-playing", Boolean(s.isPlaying));
    fabSeed?.classList.toggle("is-playing", Boolean(s.isPlaying));

    const shuffleBtn = this.root.querySelector('[data-role="shuffleBtn"]');
    shuffleBtn.classList.toggle("is-active", Boolean(s.shuffle));

    const loopBtn = this.root.querySelector('[data-role="loopBtn"]');
    loopBtn.classList.toggle("is-active", s.loop !== "none");
    if (s.loop === "one") {
      loopBtn.innerHTML = '<i class="fa-solid fa-1"></i>';
      loopBtn.title = t("YTMS.UI.LoopOne");
    } else if (s.loop === "all") {
      loopBtn.innerHTML = '<i class="fa-solid fa-repeat"></i>';
      loopBtn.title = t("YTMS.UI.LoopAll");
    } else {
      loopBtn.innerHTML = '<i class="fa-solid fa-repeat"></i>';
      loopBtn.title = t("YTMS.UI.LoopOff");
    }

    this._updateTimeUI();
    this._updateEngineBadge();
  }

  _updateVolumeUI() {
    const muteBtn = this.root.querySelector('[data-role="muteBtn"]');
    const flyoutMuteBtn = this.root.querySelector('[data-role="flyoutMuteBtn"]');
    const slider = this.root.querySelector('[data-role="volSlider"]');
    const pctLabel = this.root.querySelector('[data-role="volPct"]');
    const vol = this.engine.volume;
    const muted = this.engine.muted || vol === 0;
    const displayPct = muted ? 0 : Math.round(vol);
    slider.value = String(vol);
    slider.style.setProperty("--ytms-vol-pct", `${displayPct}%`);
    if (pctLabel) pctLabel.textContent = `${displayPct}%`;

    const title = muted ? t("YTMS.UI.Unmute") : t("YTMS.UI.Mute");
    const iconHtml = muted
      ? '<i class="fa-solid fa-volume-xmark"></i>'
      : vol < 50
        ? '<i class="fa-solid fa-volume-low"></i>'
        : '<i class="fa-solid fa-volume-high"></i>';

    for (const btn of [muteBtn, flyoutMuteBtn]) {
      if (!btn) continue;
      btn.title = title;
      btn.innerHTML = iconHtml;
    }
  }

  _updateAutoplayBanner() {
    const unlockBtn = this.root.querySelector('[data-role="unlockBtn"]');
    const trackInfo = this.root.querySelector(".ytms-track-info");
    unlockBtn.style.display = this.autoplayBlocked ? "inline-flex" : "none";
    trackInfo.style.display = this.autoplayBlocked ? "none" : "flex";
  }

  _updateEngineBadge() {
    const badge = this.root.querySelector('[data-role="engineBadge"]');
    const map = {
      direct: { label: t("YTMS.UI.EngineDirect"), cls: "is-direct", icon: "fa-shield-halved" },
      youtube: { label: t("YTMS.UI.EngineYouTube"), cls: "is-yt", icon: "fa-brands fa-youtube" },
      loading: { label: t("YTMS.UI.EngineLoading"), cls: "is-loading", icon: "fa-spinner fa-spin" },
      error: { label: t("YTMS.UI.EngineError"), cls: "is-error", icon: "fa-triangle-exclamation" },
      idle: { label: t("YTMS.UI.EngineIdle"), cls: "is-idle", icon: "fa-circle" }
    };
    const info = map[this.engineType] || map.idle;
    const iconCls = info.icon.startsWith("fa-brands") ? info.icon : `fa-solid ${info.icon}`;
    badge.className = `ytms-engine-badge ${info.cls}`;
    badge.innerHTML = `<i class="${iconCls}"></i> ${esc(info.label)}`;
  }

  _updateTimeUI() {
    const timeLabel = this.root.querySelector('[data-role="timeLabel"]');
    const seekFill = this.root.querySelector('[data-role="seekFill"]');
    const dur = this.currentDuration || this.sync.state.duration || 0;
    const cur = this.sync.state.videoId ? this.currentTime : 0;
    timeLabel.textContent = `${formatTime(cur)} / ${dur > 0 ? formatTime(dur) : "--:--"}`;
    const pct = dur > 0 ? clamp((cur / dur) * 100, 0, 100) : 0;
    seekFill.style.width = `${pct}%`;
  }

  async _runSearch() {
    const input = this.root.querySelector('[data-role="searchInput"]');
    const q = input.value.trim();
    if (!q) return;

    this.searchLoading = true;
    this.searchError = false;
    this._renderSearchResults();

    try {
      this.searchResults = await searchVideos(q);
    } catch (err) {
      console.warn(`[${MODULE_ID}] Search failed:`, err);
      this.searchResults = [];
      this.searchError = true;
      ui.notifications?.error(t("YTMS.Notifications.SearchError"));
    } finally {
      this.searchLoading = false;
      this._renderSearchResults();
    }
  }

  _renderSearchResults() {
    const host = this.root.querySelector('[data-role="searchResults"]');
    if (this.searchLoading) {
      host.innerHTML = `<div class="ytms-empty"><i class="fa-solid fa-spinner fa-spin"></i> ${esc(t("YTMS.UI.Searching"))}</div>`;
      return;
    }
    if (this.searchError) {
      host.innerHTML = `<div class="ytms-empty">${esc(t("YTMS.Notifications.SearchError"))}</div>`;
      return;
    }
    if (!this.searchResults.length) {
      const input = this.root.querySelector('[data-role="searchInput"]')?.value?.trim();
      host.innerHTML = `<div class="ytms-empty">${esc(t(input ? "YTMS.UI.SearchNoResults" : "YTMS.UI.SearchEmpty"))}</div>`;
      return;
    }

    const canCtrl = this.sync.canControl();
    host.innerHTML = this.searchResults
      .map((item, idx) => `
        <div class="ytms-row">
          <img class="ytms-thumb" src="${esc(item.thumbnail)}" alt="" loading="lazy" />
          <div class="ytms-row-info">
            <div class="ytms-row-title" title="${esc(item.title)}">${esc(item.title)}</div>
            <div class="ytms-row-sub">${esc(item.channel)}${item.duration ? ` · ${formatTime(item.duration)}` : ""}</div>
          </div>
          <div class="ytms-row-actions">
            <button type="button" class="ytms-icon-btn" data-action="play-search" data-index="${idx}" title="${esc(t("YTMS.UI.PlayNow"))}" ${canCtrl ? "" : "disabled"}>
              <i class="fa-solid fa-play"></i>
            </button>
            <button type="button" class="ytms-icon-btn" data-action="add-search" data-index="${idx}" title="${esc(t("YTMS.UI.AddToPlaylist"))}" ${canCtrl ? "" : "disabled"}>
              <i class="fa-solid fa-plus"></i>
            </button>
          </div>
        </div>
      `)
      .join("");
  }

  async _runImport() {
    if (!this.sync.canControl()) {
      ui.notifications?.warn(t("YTMS.Notifications.NoPermission"));
      return;
    }
    const input = this.root.querySelector('[data-role="importInput"]');
    const btn = this.root.querySelector('[data-role="importBtn"]');
    const raw = input.value.trim();
    if (!raw || this.importLoading) return;

    this.importLoading = true;
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';

    try {
      const res = await importPlaylist(raw);
      if (res.type === "playlist") {
        await this.sync.addTracksToPlaylist(res.tracks, { createName: res.name });
        ui.notifications?.info(t("YTMS.Notifications.ImportedPlaylist", { name: res.name, count: res.tracks.length }));
      } else if (res.type === "track" && res.track) {
        await this.sync.addTracksToPlaylist([res.track]);
        ui.notifications?.info(t("YTMS.Notifications.ImportedTrack", { title: res.track.title }));
      }
      input.value = "";
    } catch (err) {
      if (err?.code === "INVALID_URL") {
        ui.notifications?.warn(t("YTMS.Notifications.InvalidUrl"));
      } else {
        console.warn(`[${MODULE_ID}] Import failed:`, err);
        ui.notifications?.error(t("YTMS.Notifications.ImportError"));
      }
    } finally {
      this.importLoading = false;
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-download"></i>';
    }
  }

  async _runRipperImport() {
    if (!this.sync.canControl()) {
      ui.notifications?.warn(t("YTMS.Notifications.NoPermission"));
      return;
    }
    const selected = await this._promptRipperLists();
    if (!selected?.length) return;

    const res = await this.sync.importPlaylists(selected);
    if (!res) return;
    ui.notifications?.info(
      res.added
        ? t("YTMS.Notifications.ImportedRipper", { playlists: selected.length, count: res.added })
        : t("YTMS.Notifications.ImportedRipperNothing")
    );
  }

  /** Let the user pick among the widget's playlists found in this world and/or in an exported file. */
  _promptRipperLists() {
    const lists = readRipperWorldLists(t("YTMS.UI.RipperLibrary"));

    const rowsHtml = (from) => lists
      .slice(from)
      .map((l, i) => {
        const skipped = l.skipped ? ` — ${t("YTMS.UI.RipperSkipped", { count: l.skipped })}` : "";
        return `
          <label class="ytms-ripper-row">
            <input type="checkbox" name="list" value="${from + i}" checked />
            <span>${esc(l.name)} (${l.tracks.length})${esc(skipped)}</span>
          </label>`;
      })
      .join("");

    return foundry.applications.api.DialogV2.prompt({
      window: { title: t("YTMS.UI.ImportRipper"), icon: "fa-solid fa-file-import" },
      position: { width: 420 },
      content: `
        <div class="ytms-ripper-lists">${rowsHtml(0) || `<p>${esc(t("YTMS.UI.RipperNone"))}</p>`}</div>
        <div class="form-group stacked">
          <label>${esc(t("YTMS.UI.RipperFile"))}</label>
          <input type="file" name="file" accept=".json,application/json" />
        </div>`,
      ok: {
        label: t("YTMS.UI.ImportButton"),
        icon: "fa-solid fa-download",
        callback: (_ev, button) =>
          [...button.form.querySelectorAll('[name="list"]:checked')].map((el) => lists[Number(el.value)])
      },
      render: (_ev, dialog) => {
        const host = dialog.element.querySelector(".ytms-ripper-lists");
        const fileInput = dialog.element.querySelector('[name="file"]');
        fileInput.addEventListener("change", async () => {
          const file = fileInput.files[0];
          if (!file) return;
          let found = [];
          try {
            found = convertRipperPlaylists(JSON.parse(await file.text()));
          } catch (err) {
            console.warn(`[${MODULE_ID}] Unreadable playlists file:`, err);
          }
          if (!found.length) {
            ui.notifications?.warn(t("YTMS.Notifications.RipperFileInvalid"));
            return;
          }
          if (!lists.length) host.replaceChildren();
          const from = lists.length;
          lists.push(...found);
          host.insertAdjacentHTML("beforeend", rowsHtml(from));
        });
      },
      rejectClose: false
    });
  }

  _renderPlaylists() {
    const select = this.root.querySelector('[data-role="playlistSelect"]');
    const host = this.root.querySelector('[data-role="playlistTracks"]');
    const data = this.sync.playlists;
    const active = this.sync.getActivePlaylist();
    const canCtrl = this.sync.canControl();

    select.innerHTML = data.lists
      .map((l) => `<option value="${esc(l.id)}" ${l.id === data.activeId ? "selected" : ""}>${esc(l.name)} (${l.tracks.length})</option>`)
      .join("");
    select.disabled = !canCtrl;

    if (!active?.tracks?.length) {
      host.innerHTML = `<div class="ytms-empty">${esc(t("YTMS.UI.PlaylistEmpty"))}</div>`;
      return;
    }

    host.innerHTML = active.tracks
      .map((track, idx) => {
        const isCurrent =
          this.sync.state.playlistId === active.id &&
          Number(this.sync.state.trackIndex) === idx &&
          this.sync.state.videoId === track.videoId;
        return `
          <div class="ytms-row ${isCurrent ? "is-current" : ""}">
            <button type="button" class="ytms-row-play" data-action="play-pl-track" data-index="${idx}" title="${esc(t("YTMS.UI.PlayNow"))}" ${canCtrl ? "" : "disabled"}>
              <i class="fa-solid ${isCurrent && this.sync.state.isPlaying ? "fa-volume-high" : "fa-play"}"></i>
            </button>
            <div class="ytms-row-info">
              <div class="ytms-row-title" title="${esc(track.title)}">${esc(track.title)}</div>
              <div class="ytms-row-sub">${esc(track.channel)}${track.duration ? ` · ${formatTime(track.duration)}` : ""}</div>
            </div>
            <div class="ytms-row-actions">
              <button type="button" class="ytms-icon-btn" data-action="remove-pl-track" data-index="${idx}" title="${esc(t("YTMS.UI.RemoveTrack"))}" ${canCtrl ? "" : "disabled"}>
                <i class="fa-solid fa-xmark"></i>
              </button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  destroy() {
    this._clearAnimTimers();
    if (this._drawerAnimTimer) {
      clearTimeout(this._drawerAnimTimer);
      this._drawerAnimTimer = null;
    }
    if (this._volHideTimer) {
      clearTimeout(this._volHideTimer);
      this._volHideTimer = null;
    }
    this.fx?.destroy();
    window.removeEventListener("pointerup", this._onVolPointerUp);
    window.removeEventListener("pointercancel", this._onVolPointerUp);
    window.removeEventListener("resize", this._onResize);
    this.root?.remove();
    this.root = null;
  }
}
