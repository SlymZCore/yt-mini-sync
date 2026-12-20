export const MODULE_ID = "yt-mini-sync";
export const SOCKET_NAME = `module.${MODULE_ID}`;

export const DEFAULT_PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://api.piped.private.coffee",
  "https://pipedapi.reallyaweso.me",
  "https://pipedapi.ducks.party"
];

export const DEFAULT_INVIDIOUS_INSTANCES = [
  "https://inv.nadeko.net",
  "https://invidious.nerdvpn.de",
  "https://invidious.f5.si",
  "https://yewtu.be",
  "https://vid.puffyan.us"
];

export const REQUEST_TIMEOUT_MS = 5500;
export const DRIFT_CHECK_INTERVAL_MS = 12000;
export const DRIFT_THRESHOLD_SECONDS = 2.5;

export const DEFAULT_PLAYBACK_STATE = {
  videoId: "",
  title: "",
  channel: "",
  thumbnail: "",
  duration: 0,
  isPlaying: false,
  position: 0,
  updatedAt: 0,
  playlistId: "",
  trackIndex: -1,
  loop: "all", // "none" | "all" | "one"
  shuffle: false,
  version: 0
};

export const DEFAULT_PLAYLISTS_DATA = {
  activeId: "default",
  lists: [
    {
      id: "default",
      name: "Playlist",
      tracks: []
    }
  ]
};

export const DEFAULT_UI_STATE = {
  left: null,
  top: null,
  collapsed: false,
  showVideo: false,
  activeTab: "search",
  posVersion: 2
};

export function formatTime(seconds) {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function clamp(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function makeId(prefix = "pl") {
  if (globalThis.crypto?.randomUUID) {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getThumbnail(videoId) {
  return videoId ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : "";
}
