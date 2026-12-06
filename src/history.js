import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Per-guild play history, persisted to <project>/data/history.json so it
// survives restarts (docker-compose mounts ./data into the container).
// Shape: { [guildId]: Entry[] }, newest first.
const DATA_DIR = process.env.DATA_DIR || fileURLToPath(new URL("../data/", import.meta.url));
const FILE = join(DATA_DIR, "history.json");
export const HISTORY_MAX = 200;

let data = null;
function load() {
  if (data) return data;
  try {
    data = JSON.parse(readFileSync(FILE, "utf8"));
  } catch {
    data = {};
  }
  return data;
}

function save() {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, FILE); // atomic swap, so a crash never leaves a half-written file
  } catch (err) {
    console.error("[history] save failed:", err.message);
  }
}

function requesterName(user) {
  return user?.globalName || user?.displayName || user?.username || null;
}

// Called when a track starts. Intro jingles are skipped. The same track playing
// again right away (e.g. /loop track) bumps a play counter instead of adding
// a duplicate row.
export function recordPlay(guildId, track) {
  const info = track?.info;
  if (!guildId || !info || info.sourceName === "local") return;

  const all = load();
  const list = (all[guildId] ??= []);
  const identifier = info.identifier || info.uri || `${info.title}|${info.author}`;
  const now = Date.now();

  const last = list[0];
  if (last && last.identifier === identifier) {
    last.plays = (last.plays || 1) + 1;
    last.playedAt = now;
    last.encoded ??= track.encoded || null;
  } else {
    list.unshift({
      identifier,
      encoded: track.encoded || null, // lets /history replay this exact track
      title: info.title || "Unknown title",
      author: info.author || "Unknown artist",
      uri: info.uri || null,
      duration: Number(info.duration) || 0,
      isStream: Boolean(info.isStream),
      sourceName: info.sourceName || null,
      requesterId: track.requester?.id || null,
      requesterName: requesterName(track.requester),
      playedAt: now,
      plays: 1,
    });
    if (list.length > HISTORY_MAX) list.length = HISTORY_MAX;
  }
  save();
}

// Newest first, at most `limit` entries.
export function getHistory(guildId, limit = HISTORY_MAX) {
  return (load()[guildId] ?? []).slice(0, limit);
}
