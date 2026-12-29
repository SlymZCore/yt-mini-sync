import {
  DEFAULT_PLAYBACK_STATE,
  DEFAULT_PLAYLISTS_DATA,
  DEFAULT_UI_STATE,
  MODULE_ID
} from "./constants.js";
import { PlayerEngine } from "./player-engine.js";
import { SyncManager } from "./sync-manager.js";
import { MiniPlayerUI } from "./ui-player.js";

let engine = null;
let sync = null;
let uiPlayer = null;

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "controller", {
    name: "YTMS.Settings.Controller.Name",
    hint: "YTMS.Settings.Controller.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      gm: "YTMS.Settings.Controller.GM",
      assistant: "YTMS.Settings.Controller.Assistant",
      all: "YTMS.Settings.Controller.All"
    },
    default: "gm",
    onChange: () => {
      uiPlayer?._syncUIFromState();
      uiPlayer?._renderSearchResults();
      uiPlayer?._renderPlaylists();
    }
  });

  game.settings.register(MODULE_ID, "playbackEngine", {
    name: "YTMS.Settings.PlaybackEngine.Name",
    hint: "YTMS.Settings.PlaybackEngine.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      auto: "YTMS.Settings.PlaybackEngine.Auto",
      direct: "YTMS.Settings.PlaybackEngine.Direct",
      youtube: "YTMS.Settings.PlaybackEngine.YouTube"
    },
    default: "auto",
    onChange: () => {
      if (sync?.state?.videoId && engine) {
        engine.activeVideoId = "";
        engine.loadAndSync(sync.state);
      }
    }
  });

  game.settings.register(MODULE_ID, "apiKey", {
    name: "YTMS.Settings.ApiKey.Name",
    hint: "YTMS.Settings.ApiKey.Hint",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });

  game.settings.register(MODULE_ID, "customInstance", {
    name: "YTMS.Settings.CustomInstance.Name",
    hint: "YTMS.Settings.CustomInstance.Hint",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });

  game.settings.register(MODULE_ID, "theme", {
    name: "YTMS.Settings.Theme.Name",
    hint: "YTMS.Settings.Theme.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: {
      default: "YTMS.Settings.Theme.Default",
      arcane: "YTMS.Settings.Theme.Arcane",
      parchment: "YTMS.Settings.Theme.Parchment",
      rsi: "YTMS.Settings.Theme.RSI"
    },
    default: "default",
    onChange: () => {
      uiPlayer?._applyTheme();
    }
  });

  game.settings.register(MODULE_ID, "enableAnimations", {
    name: "YTMS.Settings.EnableAnimations.Name",
    hint: "YTMS.Settings.EnableAnimations.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "showRipperImport", {
    name: "YTMS.Settings.ShowRipperImport.Name",
    hint: "YTMS.Settings.ShowRipperImport.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      uiPlayer?._updateRipperImportVisibility();
    }
  });

  game.settings.register(MODULE_ID, "playbackState", {
    scope: "world",
    config: false,
    type: Object,
    default: DEFAULT_PLAYBACK_STATE,
    onChange: (value) => {
      if (!game.user?.isGM) {
        sync?.onRemoteStateSettingChange(value);
      }
    }
  });

  game.settings.register(MODULE_ID, "playlists", {
    scope: "world",
    config: false,
    type: Object,
    default: DEFAULT_PLAYLISTS_DATA,
    onChange: (value) => {
      if (!game.user?.isGM) {
        sync?.onRemotePlaylistsSettingChange(value);
      }
    }
  });

  game.settings.register(MODULE_ID, "localVolume", {
    scope: "client",
    config: false,
    type: Number,
    default: 50
  });

  game.settings.register(MODULE_ID, "localMuted", {
    scope: "client",
    config: false,
    type: Boolean,
    default: false
  });

  game.settings.register(MODULE_ID, "uiState", {
    scope: "client",
    config: false,
    type: Object,
    default: DEFAULT_UI_STATE
  });

  game.keybindings.register(MODULE_ID, "toggleCollapse", {
    name: "YTMS.Keybindings.Toggle.Name",
    hint: "YTMS.Keybindings.Toggle.Hint",
    editable: [{ key: "KeyY", modifiers: ["Alt"] }],
    onDown: () => {
      uiPlayer?.toggleCollapse();
      return true;
    },
    restricted: false
  });

  game.keybindings.register(MODULE_ID, "playPause", {
    name: "YTMS.Keybindings.PlayPause.Name",
    hint: "YTMS.Keybindings.PlayPause.Hint",
    editable: [{ key: "KeyP", modifiers: ["Alt"] }],
    onDown: () => {
      sync?.togglePlayPause();
      return true;
    },
    restricted: false
  });
});

Hooks.once("ready", () => {
  try {
    engine = new PlayerEngine();
    sync = new SyncManager(engine);
    uiPlayer = new MiniPlayerUI(engine, sync);

    uiPlayer.mount();
    sync.init();

    const mod = game.modules.get(MODULE_ID);
    if (mod) {
      mod.api = {
        engine,
        sync,
        ui: uiPlayer,
        toggle: () => uiPlayer?.toggleCollapse(),
        resync: () => sync?.resync(),
        resetPosition: () => uiPlayer?.resetPosition()
      };
    }

    console.info(`[${MODULE_ID}] Ready & mounted.`);
  } catch (err) {
    console.error(`[${MODULE_ID}] Failed to initialize:`, err);
    ui.notifications?.error(`[${MODULE_ID}] Erreur d'initialisation : ${err?.message || err}`);
  }
});
