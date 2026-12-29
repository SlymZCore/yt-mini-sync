import {
  DEFAULT_INVIDIOUS_INSTANCES,
  DEFAULT_PIPED_INSTANCES,
  MODULE_ID,
  REQUEST_TIMEOUT_MS,
  getThumbnail
} from "./constants.js";

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
let lastWorkingPiped = null;
let lastWorkingInvidious = null;

function getSetting(key, fallback = "") {
  try {
    return game.settings.get(MODULE_ID, key) ?? fallback;
  } catch {
    return fallback;
  }
}

function normalizeUrl(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

function getInstanceOrder() {
  const custom = normalizeUrl(getSetting("customInstance", ""));
  const piped = [...DEFAULT_PIPED_INSTANCES];
  const invidious = [...DEFAULT_INVIDIOUS_INSTANCES];

  if (lastWorkingPiped) {
    const idx = piped.indexOf(lastWorkingPiped);
    if (idx > 0) {
      piped.splice(idx, 1);
      piped.unshift(lastWorkingPiped);
    }
  }
  if (lastWorkingInvidious) {
    const idx = invidious.indexOf(lastWorkingInvidious);
    if (idx > 0) {
      invidious.splice(idx, 1);
      invidious.unshift(lastWorkingInvidious);
    }
  }

  return {
    custom: custom && /^https?:\/\//i.test(custom) ? custom : "",
    piped,
    invidious
  };
}

async function fetchJson(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseIsoDuration(iso) {
  if (!iso || typeof iso !== "string") return 0;
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
}

function extractVideoIdFromPipedUrl(url = "") {
  if (!url) return "";
  const match = String(url).match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (match) return match[1];
  const parts = String(url).split("/");
  const last = parts[parts.length - 1];
  return VIDEO_ID_RE.test(last) ? last : "";
}

function isDirectStreamCompatible(mimeType = "") {
  const mime = String(mimeType).toLowerCase();
  if (!mime) return false;
  if (typeof document === "undefined") return true;
  const media = document.createElement(mime.startsWith("video/") ? "video" : "audio");
  const can = media.canPlayType(mime);
  return can === "probably" || can === "maybe";
}

export function normalizeTrack(raw = {}) {
  const videoId = String(raw.videoId || "").trim();
  if (!VIDEO_ID_RE.test(videoId)) return null;
  return {
    videoId,
    title: String(raw.title || videoId).trim(),
    channel: String(raw.channel || "").trim(),
    duration: Number.isFinite(Number(raw.duration)) && Number(raw.duration) > 0 ? Math.floor(Number(raw.duration)) : 0,
    thumbnail: raw.thumbnail || getThumbnail(videoId)
  };
}

export function parseYouTubeUrl(input) {
  const raw = String(input || "").trim();
  if (!raw) return { videoId: null, playlistId: null };

  if (VIDEO_ID_RE.test(raw)) {
    return { videoId: raw, playlistId: null };
  }

  // Raw playlist ID heuristic
  if (/^(PL|OLAK5uy_|UU|FL|RD|LL)[a-zA-Z0-9_-]{10,}$/.test(raw) && !raw.includes("/") && !raw.includes(".")) {
    return { videoId: null, playlistId: raw };
  }

  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const u = new URL(candidate);
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();
    const playlistId = u.searchParams.get("list") || null;
    let videoId = u.searchParams.get("v") || null;

    if (!videoId && host === "youtu.be") {
      const seg = u.pathname.split("/").filter(Boolean)[0];
      if (seg && VIDEO_ID_RE.test(seg)) videoId = seg;
    }

    if (!videoId && /(youtube\.com|youtube-nocookie\.com|music\.youtube\.com)$/i.test(host)) {
      const parts = u.pathname.split("/").filter(Boolean);
      const markerIdx = parts.findIndex((p) => ["shorts", "live", "embed", "v"].includes(p));
      if (markerIdx >= 0 && parts[markerIdx + 1] && VIDEO_ID_RE.test(parts[markerIdx + 1])) {
        videoId = parts[markerIdx + 1];
      }
    }

    return {
      videoId: videoId && VIDEO_ID_RE.test(videoId) ? videoId : null,
      playlistId: playlistId || null
    };
  } catch {
    return { videoId: null, playlistId: null };
  }
}

/* -------------------------------- Search -------------------------------- */

async function searchWithYouTubeApi(query, apiKey) {
  const q = encodeURIComponent(query);
  const searchUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=15&q=${q}&key=${encodeURIComponent(apiKey)}`;
  const data = await fetchJson(searchUrl, 7000);
  const items = Array.isArray(data?.items) ? data.items : [];
  const ids = items.map((i) => i?.id?.videoId).filter((id) => VIDEO_ID_RE.test(id || ""));
  if (!ids.length) return [];

  const durationMap = new Map();
  try {
    const detailUrl = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids.join(",")}&key=${encodeURIComponent(apiKey)}`;
    const details = await fetchJson(detailUrl, 6000);
    for (const d of details?.items || []) {
      durationMap.set(d.id, parseIsoDuration(d?.contentDetails?.duration));
    }
  } catch {
    // Non-fatal: durations will be 0
  }

  return items
    .map((item) => {
      const id = item?.id?.videoId;
      return normalizeTrack({
        videoId: id,
        title: item?.snippet?.title,
        channel: item?.snippet?.channelTitle,
        duration: durationMap.get(id) || 0,
        thumbnail: item?.snippet?.thumbnails?.medium?.url || getThumbnail(id)
      });
    })
    .filter(Boolean);
}

async function searchWithPiped(baseUrl, query) {
  const data = await fetchJson(`${baseUrl}/search?q=${encodeURIComponent(query)}&filter=videos`);
  const items = Array.isArray(data?.items) ? data.items : [];
  return items
    .filter((i) => i?.type === "stream" || i?.url?.includes("watch"))
    .map((item) => {
      const id = extractVideoIdFromPipedUrl(item.url);
      return normalizeTrack({
        videoId: id,
        title: item.title,
        channel: item.uploaderName || item.author || "",
        duration: Number(item.duration) > 0 ? Number(item.duration) : 0,
        thumbnail: item.thumbnail || getThumbnail(id)
      });
    })
    .filter(Boolean)
    .slice(0, 15);
}

async function searchWithInvidious(baseUrl, query) {
  const data = await fetchJson(`${baseUrl}/api/v1/search?q=${encodeURIComponent(query)}&type=video`);
  const items = Array.isArray(data) ? data : [];
  return items
    .map((item) => {
      const thumbs = Array.isArray(item.videoThumbnails) ? item.videoThumbnails : [];
      const mq = thumbs.find((t) => t.quality === "medium") || thumbs[0];
      return normalizeTrack({
        videoId: item.videoId,
        title: item.title,
        channel: item.author || "",
        duration: Number(item.lengthSeconds) > 0 ? Number(item.lengthSeconds) : 0,
        thumbnail: mq?.url || getThumbnail(item.videoId)
      });
    })
    .filter(Boolean)
    .slice(0, 15);
}

export async function searchVideos(query) {
  const trimmed = String(query || "").trim();
  if (!trimmed) return [];

  const apiKey = String(getSetting("apiKey", "")).trim();
  if (apiKey) {
    try {
      return await searchWithYouTubeApi(trimmed, apiKey);
    } catch (err) {
      console.warn(`[${MODULE_ID}] YouTube API search failed, falling back:`, err);
    }
  }

  const { custom, piped, invidious } = getInstanceOrder();

  if (custom) {
    try {
      const results = await searchWithPiped(custom, trimmed);
      if (results.length) return results;
    } catch { /* try invidious shape */ }
    try {
      const results = await searchWithInvidious(custom, trimmed);
      if (results.length) return results;
    } catch { /* continue to public pool */ }
  }

  for (const inst of piped) {
    try {
      const results = await searchWithPiped(inst, trimmed);
      if (results.length) {
        lastWorkingPiped = inst;
        return results;
      }
    } catch {
      // try next instance
    }
  }

  for (const inst of invidious) {
    try {
      const results = await searchWithInvidious(inst, trimmed);
      if (results.length) {
        lastWorkingInvidious = inst;
        return results;
      }
    } catch {
      // try next instance
    }
  }

  throw new Error("All search providers failed");
}

/* ---------------------------- Playlist Import --------------------------- */

async function fetchSingleVideoMeta(videoId) {
  const apiKey = String(getSetting("apiKey", "")).trim();
  if (apiKey) {
    try {
      const data = await fetchJson(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${videoId}&key=${encodeURIComponent(apiKey)}`,
        6000
      );
      const item = data?.items?.[0];
      if (item) {
        return normalizeTrack({
          videoId,
          title: item?.snippet?.title,
          channel: item?.snippet?.channelTitle,
          duration: parseIsoDuration(item?.contentDetails?.duration),
          thumbnail: item?.snippet?.thumbnails?.medium?.url || getThumbnail(videoId)
        });
      }
    } catch {
      // fallback to noembed
    }
  }

  try {
    const data = await fetchJson(`https://noembed.com/embed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}`, 5000);
    if (data && !data.error) {
      return normalizeTrack({
        videoId,
        title: data.title || videoId,
        channel: data.author_name || "",
        duration: 0,
        thumbnail: data.thumbnail_url || getThumbnail(videoId)
      });
    }
  } catch {
    // fallback below
  }

  return normalizeTrack({
    videoId,
    title: videoId,
    channel: "",
    duration: 0,
    thumbnail: getThumbnail(videoId)
  });
}

async function importPlaylistWithYouTubeApi(playlistId, apiKey) {
  let title = "YouTube Playlist";
  try {
    const meta = await fetchJson(
      `https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=${encodeURIComponent(playlistId)}&key=${encodeURIComponent(apiKey)}`,
      6000
    );
    title = meta?.items?.[0]?.snippet?.title || title;
  } catch {
    // keep fallback title
  }

  const tracks = [];
  let pageToken = "";
  let pages = 0;

  while (pages < 2 && tracks.length < 100) {
    const url =
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${encodeURIComponent(playlistId)}` +
      `${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}&key=${encodeURIComponent(apiKey)}`;
    const data = await fetchJson(url, 7000);
    const items = Array.isArray(data?.items) ? data.items : [];
    for (const item of items) {
      const id = item?.snippet?.resourceId?.videoId;
      const itemTitle = item?.snippet?.title || "";
      if (!VIDEO_ID_RE.test(id || "") || itemTitle === "Deleted video" || itemTitle === "Private video") continue;
      const norm = normalizeTrack({
        videoId: id,
        title: itemTitle,
        channel: item?.snippet?.videoOwnerChannelTitle || item?.snippet?.channelTitle || "",
        duration: 0,
        thumbnail: item?.snippet?.thumbnails?.medium?.url || getThumbnail(id)
      });
      if (norm) tracks.push(norm);
    }
    pageToken = data?.nextPageToken || "";
    pages += 1;
    if (!pageToken) break;
  }

  if (!tracks.length) throw new Error("Empty playlist");

  // Best-effort fetch durations for first 50 tracks
  try {
    const ids = tracks.slice(0, 50).map((t) => t.videoId);
    const details = await fetchJson(
      `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids.join(",")}&key=${encodeURIComponent(apiKey)}`,
      6000
    );
    const map = new Map();
    for (const d of details?.items || []) {
      map.set(d.id, parseIsoDuration(d?.contentDetails?.duration));
    }
    for (const t of tracks) {
      if (map.has(t.videoId)) t.duration = map.get(t.videoId);
    }
  } catch {
    // non-fatal
  }

  return { type: "playlist", name: title, tracks };
}

async function importPlaylistWithPiped(baseUrl, playlistId) {
  const data = await fetchJson(`${baseUrl}/playlists/${encodeURIComponent(playlistId)}`);
  const items = Array.isArray(data?.relatedStreams) ? data.relatedStreams : [];
  const tracks = items
    .map((item) => {
      const id = extractVideoIdFromPipedUrl(item.url);
      return normalizeTrack({
        videoId: id,
        title: item.title,
        channel: item.uploaderName || item.author || "",
        duration: Number(item.duration) > 0 ? Number(item.duration) : 0,
        thumbnail: item.thumbnail || getThumbnail(id)
      });
    })
    .filter(Boolean);
  if (!tracks.length) throw new Error("Empty Piped playlist");
  return {
    type: "playlist",
    name: String(data?.name || "YouTube Playlist").trim(),
    tracks
  };
}

async function importPlaylistWithInvidious(baseUrl, playlistId) {
  const data = await fetchJson(`${baseUrl}/api/v1/playlists/${encodeURIComponent(playlistId)}`);
  const items = Array.isArray(data?.videos) ? data.videos : [];
  const tracks = items
    .map((item) => normalizeTrack({
      videoId: item.videoId,
      title: item.title,
      channel: item.author || "",
      duration: Number(item.lengthSeconds) > 0 ? Number(item.lengthSeconds) : 0,
      thumbnail: getThumbnail(item.videoId)
    }))
    .filter(Boolean);
  if (!tracks.length) throw new Error("Empty Invidious playlist");
  return {
    type: "playlist",
    name: String(data?.title || "YouTube Playlist").trim(),
    tracks
  };
}

export async function importPlaylist(input) {
  const { videoId, playlistId } = parseYouTubeUrl(input);
  if (!videoId && !playlistId) {
    const err = new Error("INVALID_URL");
    err.code = "INVALID_URL";
    throw err;
  }

  // If playlist URL is given, import full playlist first
  if (playlistId && !playlistId.startsWith("RD")) {
    const apiKey = String(getSetting("apiKey", "")).trim();
    if (apiKey) {
      try {
        return await importPlaylistWithYouTubeApi(playlistId, apiKey);
      } catch (err) {
        console.warn(`[${MODULE_ID}] YouTube API playlist import failed, falling back:`, err);
      }
    }

    const { custom, piped, invidious } = getInstanceOrder();

    if (custom) {
      try {
        return await importPlaylistWithPiped(custom, playlistId);
      } catch { /* try invidious shape */ }
      try {
        return await importPlaylistWithInvidious(custom, playlistId);
      } catch { /* continue */ }
    }

    for (const inst of piped) {
      try {
        const res = await importPlaylistWithPiped(inst, playlistId);
        lastWorkingPiped = inst;
        return res;
      } catch {
        // next
      }
    }

    for (const inst of invidious) {
      try {
        const res = await importPlaylistWithInvidious(inst, playlistId);
        lastWorkingInvidious = inst;
        return res;
      } catch {
        // next
      }
    }

    // If URL also contained a video ID, fallback to importing just that track
    if (!videoId) {
      throw new Error("All playlist import providers failed");
    }
  }

  const track = await fetchSingleVideoMeta(videoId);
  if (!track) throw new Error("Could not resolve video metadata");
  return { type: "track", track };
}

/* ------------------------- Direct Stream Resolver ----------------------- */

function pickPipedStream(data, preferVideo) {
  if (!data || typeof data !== "object") return null;

  if (preferVideo) {
    const videoStreams = (Array.isArray(data.videoStreams) ? data.videoStreams : [])
      .filter((s) => s?.url && s.videoOnly === false && isDirectStreamCompatible(s.mimeType || "video/mp4"))
      .sort((a, b) => {
        const heightA = Number(a.height || parseInt(a.quality, 10) || 0);
        const heightB = Number(b.height || parseInt(b.quality, 10) || 0);
        // Prefer compact 360p-480p for mini-player efficiency
        const score = (h) => (h >= 360 && h <= 480 ? 1000 - h : h > 480 ? 500 - h : h);
        return score(heightB) - score(heightA);
      });
    if (videoStreams.length) {
      return { url: videoStreams[0].url, isVideo: true };
    }
    if (data.hls) {
      return { url: data.hls, isVideo: true };
    }
  }

  const audioStreams = (Array.isArray(data.audioStreams) ? data.audioStreams : [])
    .filter((s) => s?.url && isDirectStreamCompatible(s.mimeType || "audio/mp4"))
    .sort((a, b) => {
      // Slightly prefer mp4/m4a for broad codec compatibility
      const aM4a = String(a.mimeType || "").includes("mp4") ? 1 : 0;
      const bM4a = String(b.mimeType || "").includes("mp4") ? 1 : 0;
      if (aM4a !== bM4a) return bM4a - aM4a;
      return Number(b.bitrate || 0) - Number(a.bitrate || 0);
    });

  if (audioStreams.length) {
    return { url: audioStreams[0].url, isVideo: false };
  }

  // Fallback to muxed video stream if no audio-only stream is compatible
  const muxed = (Array.isArray(data.videoStreams) ? data.videoStreams : [])
    .filter((s) => s?.url && s.videoOnly === false && isDirectStreamCompatible(s.mimeType || "video/mp4"))
    .sort((a, b) => Number(a.height || 0) - Number(b.height || 0));
  if (muxed.length) {
    return { url: muxed[0].url, isVideo: true };
  }

  return null;
}

function pickInvidiousStream(data, preferVideo) {
  if (!data || typeof data !== "object") return null;

  const formatStreams = (Array.isArray(data.formatStreams) ? data.formatStreams : [])
    .filter((s) => s?.url && isDirectStreamCompatible(s.type || "video/mp4"))
    .sort((a, b) => {
      const hA = parseInt(a.qualityLabel || a.resolution || "0", 10) || 0;
      const hB = parseInt(b.qualityLabel || b.resolution || "0", 10) || 0;
      const score = (h) => (h >= 360 && h <= 480 ? 1000 - h : h > 480 ? 500 - h : h);
      return score(hB) - score(hA);
    });

  if (preferVideo && formatStreams.length) {
    return { url: formatStreams[0].url, isVideo: true };
  }

  const adaptive = Array.isArray(data.adaptiveFormats) ? data.adaptiveFormats : [];
  const audioStreams = adaptive
    .filter((s) => s?.url && String(s.type || "").startsWith("audio/") && isDirectStreamCompatible(s.type))
    .sort((a, b) => {
      const aM4a = String(a.type || "").includes("mp4") ? 1 : 0;
      const bM4a = String(b.type || "").includes("mp4") ? 1 : 0;
      if (aM4a !== bM4a) return bM4a - aM4a;
      return Number(b.bitrate || 0) - Number(a.bitrate || 0);
    });

  if (audioStreams.length) {
    return { url: audioStreams[0].url, isVideo: false };
  }

  if (formatStreams.length) {
    return { url: formatStreams[0].url, isVideo: true };
  }

  return null;
}

async function resolveFromPiped(baseUrl, videoId, preferVideo) {
  const data = await fetchJson(`${baseUrl}/streams/${encodeURIComponent(videoId)}`, 5000);
  const picked = pickPipedStream(data, preferVideo);
  if (!picked) return null;
  return {
    ...picked,
    duration: Number(data.duration) > 0 ? Number(data.duration) : 0,
    title: data.title || "",
    channel: data.uploader || "",
    instance: baseUrl
  };
}

async function resolveFromInvidious(baseUrl, videoId, preferVideo) {
  const data = await fetchJson(`${baseUrl}/api/v1/videos/${encodeURIComponent(videoId)}`, 5000);
  const picked = pickInvidiousStream(data, preferVideo);
  if (!picked) return null;
  return {
    ...picked,
    duration: Number(data.lengthSeconds) > 0 ? Number(data.lengthSeconds) : 0,
    title: data.title || "",
    channel: data.author || "",
    instance: baseUrl
  };
}

export async function resolveDirectStream(videoId, preferVideo = false) {
  if (!VIDEO_ID_RE.test(videoId || "")) return null;
  const { custom, piped, invidious } = getInstanceOrder();

  if (custom) {
    try {
      const res = await resolveFromPiped(custom, videoId, preferVideo);
      if (res) return res;
    } catch { /* try invidious */ }
    try {
      const res = await resolveFromInvidious(custom, videoId, preferVideo);
      if (res) return res;
    } catch { /* continue */ }
  }

  for (const inst of piped) {
    try {
      const res = await resolveFromPiped(inst, videoId, preferVideo);
      if (res) {
        lastWorkingPiped = inst;
        return res;
      }
    } catch {
      // next
    }
  }

  for (const inst of invidious) {
    try {
      const res = await resolveFromInvidious(inst, videoId, preferVideo);
      if (res) {
        lastWorkingInvidious = inst;
        return res;
      }
    } catch {
      // next
    }
  }

  return null;
}
