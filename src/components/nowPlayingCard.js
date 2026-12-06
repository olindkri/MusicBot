import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
} from "discord.js";
import { loadImage } from "@napi-rs/canvas";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { renderNowPlayingCard, fetchImage } from "./renderNowPlayingCard.js";
import { getGuildState } from "../state.js";

// Mascot sprites (pre-cropped silly faces). Decoded once, then reused.
const FACE_DIR = fileURLToPath(new URL("../assets/faces/", import.meta.url));
let facesPromise = null;
function loadFaces() {
  facesPromise ??= (async () => {
    let files = [];
    try {
      files = readdirSync(FACE_DIR).filter((f) => f.endsWith(".png")).sort();
    } catch {
      return [];
    }
    const faces = [];
    for (const f of files) {
      try {
        faces.push(await loadImage(readFileSync(join(FACE_DIR, f))));
      } catch { /* skip unreadable sprite */ }
    }
    return faces;
  })();
  return facesPromise;
}

// Pick a random face for this render - never the one currently showing.
async function nextFace(player) {
  const faces = await loadFaces();
  const n = faces.length;
  if (!n) return null;
  const state = getGuildState(player.guildId);
  const cur = state.npFaceIdx;
  const idx = n === 1 || cur == null || cur >= n
    ? Math.floor(Math.random() * n)
    : (cur + 1 + Math.floor(Math.random() * (n - 1))) % n; // uniform over the other n-1
  state.npFaceIdx = idx;
  return faces[idx];
}

// Fetch + decode artwork once per track and cache it on guild state, so the
// per-tick live re-renders never hit the network. postOrReplaceCard clears
// this cache on each new track.
async function getArtwork(player, info) {
  const state = getGuildState(player.guildId);
  const url = info?.artworkUrl || null;
  if (state.npArtUrl === url && state.npArt !== undefined) return state.npArt;
  const img = await fetchImage(url);
  state.npArtUrl = url;
  state.npArt = img;
  return img;
}

function requesterName(user) {
  if (!user) return null;
  return user.globalName || user.displayName || user.username || user.tag || null;
}

function avatarUrl(user) {
  if (!user) return null;
  if (typeof user.displayAvatarURL === "function") {
    try {
      return user.displayAvatarURL({ extension: "png", size: 64, forceStatic: true });
    } catch { /* fall through */ }
  }
  if (user.id && user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64`;
  }
  return null;
}

// Cache the current requester's decoded avatar (only one is shown at a time).
async function getAvatar(player, user) {
  const state = getGuildState(player.guildId);
  const id = user?.id || null;
  if (state.npReqId === id && state.npReqAvatar !== undefined) return state.npReqAvatar;
  const img = await fetchImage(avatarUrl(user));
  state.npReqId = id;
  state.npReqAvatar = img;
  return img;
}

export function buildNowPlayingComponents(player) {
  const paused = player?.paused === true;
  // Shuffle needs at least two upcoming tracks to do anything - hide it below
  // that. This is rebuilt on every card refresh (queue add + the live ticker),
  // so it appears/disappears live no matter how tracks were queued.
  const canShuffle = (player?.queue?.tracks?.length ?? 0) >= 2;

  // Row 1: core playback controls (always present, max 5 buttons/row).
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("np:playpause")
      .setLabel(paused ? "Resume" : "Pause")
      .setStyle(paused ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("np:skip").setLabel("Skip").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("np:stop").setLabel("Stop").setStyle(ButtonStyle.Danger),
  );

  // Row 2: contextual controls; only included if it has any buttons.
  const row2 = [];
  if (canShuffle) {
    row2.push(
      new ButtonBuilder().setCustomId("np:shuffle").setLabel("Shuffle").setStyle(ButtonStyle.Primary),
    );
  }

  const rows = [row1];
  if (row2.length) rows.push(new ActionRowBuilder().addComponents(...row2));
  return rows;
}

// Renders the live card as a WebP attachment. `attachments: []` clears the
// previous image on edit so ticks replace rather than accumulate it. Build a
// new payload per request - discord.js mutates `attachments` when sending.
export async function buildNowPlayingMessage(track, player, { botName } = {}) {
  const info = track.info;
  const art = await getArtwork(player, info);
  const requester = track.requester;
  const reqName = requesterName(requester);
  const reqAvatar = await getAvatar(player, requester);

  const upcoming = player?.queue?.tracks ?? [];
  const nextTitle = upcoming[0]?.info?.title || null;
  const mascot = await nextFace(player);

  const buffer = await renderNowPlayingCard(info, {
    positionMs: player?.position ?? 0,
    paused: player?.paused === true,
    art,
    botName,
    requesterName: reqName,
    requesterAvatar: reqAvatar,
    nextTitle,
    queueCount: upcoming.length,
    repeatMode: player?.repeatMode || "off",
    mascot,
  });
  const file = new AttachmentBuilder(buffer, { name: "nowplaying.webp" });
  return {
    content: "",
    embeds: [],
    files: [file],
    attachments: [],
    components: buildNowPlayingComponents(player),
  };
}
