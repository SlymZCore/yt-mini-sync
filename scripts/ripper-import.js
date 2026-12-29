import { normalizeTrack, parseYouTubeUrl } from "./youtube-api.js";

/** Module id of theripper93's "Youtube Player Widget". */
const RIPPER_ID = "fvtt-youtube-player";

function toTracks(rawTracks) {
  const byId = new Map();
  let skipped = 0;
  for (const raw of rawTracks) {
    // The widget stores either a bare video id or whatever URL was pasted
    const { videoId } = parseYouTubeUrl(raw?.url);
    const track = videoId ? normalizeTrack({ videoId, title: raw.title }) : null;
    if (!track) skipped += 1;
    else if (!byId.has(videoId)) byId.set(videoId, track);
  }
  return { tracks: [...byId.values()], skipped };
}

/**
 * Convert the widget's playlists (world setting or exported playlists.json) to Mini Sync lists.
 * Playlists without any usable track are left out.
 */
export function convertRipperPlaylists(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p) => Array.isArray(p?.tracks))
    .map((p) => ({ name: String(p.name || "").trim() || "Playlist", ...toTracks(p.tracks) }))
    .filter((p) => p.tracks.length);
}

/**
 * Read a widget setting straight from the world's stored settings: the module may be
 * disabled or uninstalled, in which case game.settings.get() would throw.
 */
function readStoredSetting(key) {
  const fullKey = `${RIPPER_ID}.${key}`;
  const doc = game.settings.storage.get("world")?.find((s) => s.key === fullKey);
  const value = doc?._source?.value ?? doc?.value ?? null;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** Playlists and sound library left in the current world by the widget. */
export function readRipperWorldLists(libraryName) {
  const lists = convertRipperPlaylists(readStoredSetting("playlists"));
  const library = readStoredSetting("soundsLibrary");
  if (library && typeof library === "object") {
    lists.push(...convertRipperPlaylists([{ name: libraryName, tracks: Object.values(library) }]));
  }
  return lists;
}
