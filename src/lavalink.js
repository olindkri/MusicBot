import { LavalinkManager } from "lavalink-client";
import { buildNowPlayingMessage } from "./components/nowPlayingCard.js";
import { getGuildState, peekGuildState, clearGuildState } from "./state.js";
import { errorEmbed } from "./util/embeds.js";
import { announce, clearDowntimeAnnouncements } from "./util/announce.js";
import { setOnline, setServerDown } from "./util/presence.js";
import { recordPlay } from "./history.js";

// How often the live progress bar re-renders (ms). Each tick re-uploads the
// card image and the client reloads it, so below ~1.5s the reload flicker and
// edit throttling outweigh the finer steps. Floor at 1000ms; default 2000ms.
const REFRESH_MS = Math.max(1000, Number(process.env.NOWPLAYING_REFRESH_MS) || 2000);

async function getTextChannel(client, channelId) {
  if (!channelId) return null;
  try {
    return await client.channels.fetch(channelId);
  } catch {
    return null;
  }
}

// Re-render the tracked card in place with the player's current position.
// Reuses the cached Message so a tick is one API call, not two.
async function editNowPlayingCard(client, player) {
  const state = getGuildState(player.guildId);
  if (state.npRendering || state.npBumping) return;
  const track = player.queue?.current;
  if (!track) return;

  let msg = state.npMessage;
  if (!msg) {
    if (!state.nowPlayingMessageId || !state.nowPlayingChannelId) return;
    const channel = await getTextChannel(client, state.nowPlayingChannelId);
    if (!channel?.isTextBased()) return;
    msg = await channel.messages.fetch(state.nowPlayingMessageId).catch(() => null);
    if (!msg) return;
    state.npMessage = msg;
  }

  state.npRendering = true;
  try {
    const payload = await buildNowPlayingMessage(track, player, {
      botName: client.user?.username,
    });
    await msg.edit(payload);
  } catch {
    // Message vanished or became uneditable; drop the handle so the next
    // trackStart reposts a fresh card. Only if it wasn't already replaced by a
    // move-to-bottom in the meantime.
    if (state.npMessage === msg) state.npMessage = null;
  } finally {
    state.npRendering = false;
  }
}

// Public: force an immediate repaint (used by the pause/resume button).
export function refreshNowPlayingCard(client, player) {
  return editNowPlayingCard(client, player);
}

function stopNowPlayingTicker(guildId) {
  const state = getGuildState(guildId);
  if (state.npTimer) {
    clearInterval(state.npTimer);
    state.npTimer = null;
  }
}

function startNowPlayingTicker(client, player) {
  const guildId = player.guildId;
  stopNowPlayingTicker(guildId);
  const state = getGuildState(guildId);
  state.npTimer = setInterval(() => {
    const p = client.lavalink.getPlayer(guildId);
    if (!p || !p.queue?.current) {
      stopNowPlayingTicker(guildId);
      return;
    }
    // Repaint every tick: the progress bar advances and the mascot face
    // rotates. This also runs while paused / on live streams so the face
    // keeps changing even when the bar is frozen.
    editNowPlayingCard(client, p).catch(() => {});
  }, REFRESH_MS);
  if (typeof state.npTimer.unref === "function") state.npTimer.unref();
}

async function postOrReplaceCard(client, player, track) {
  // Intro jingles are local files - never decorate them with a card.
  if (track?.info?.sourceName === "local") return;
  const state = getGuildState(player.guildId);
  const channel = await getTextChannel(client, player.textChannelId);
  if (!channel?.isTextBased()) return;

  // New track: drop cached artwork + requester avatar so the render fetches
  // this track's cover and whoever queued it.
  state.npArtUrl = undefined;
  state.npArt = undefined;
  state.npReqId = undefined;
  state.npReqAvatar = undefined;

  // Build a fresh payload for every request: discord.js appends the upload's
  // entry to the payload's `attachments` array, so reusing one after a failed
  // edit sends a dangling attachment (ATTACHMENT_NOT_FOUND).
  const build = () => buildNowPlayingMessage(track, player, { botName: client.user?.username });

  if (state.nowPlayingMessageId && state.nowPlayingChannelId === channel.id) {
    try {
      const existing = await channel.messages.fetch(state.nowPlayingMessageId);
      await existing.edit(await build());
      state.npMessage = existing;
      startNowPlayingTicker(client, player);
      return;
    } catch {
      // Message was deleted or the channel changed; fall through to repost.
    }
  }

  const msg = await channel.send(await build());
  state.nowPlayingMessageId = msg.id;
  state.nowPlayingChannelId = channel.id;
  state.npMessage = msg;
  state.npMsgsSince = 0;
  startNowPlayingTicker(client, player);
}

// ---- Keep the card at the bottom of the chat ----
// After this many chat messages land below the card, it's moved back down.
const BUMP_AFTER_MESSAGES = 3;
// Wait briefly so a burst (e.g. several images at once) causes a single move.
const BUMP_DEBOUNCE_MS = 1500;

// Re-post the card at the bottom of its channel: send the new one first, then
// delete the old one, so there's never a moment without a card.
export async function bumpNowPlayingCard(client, player) {
  const state = getGuildState(player.guildId);
  const track = player.queue?.current;
  if (!track || track.info?.sourceName === "local") return;
  if (!state.nowPlayingMessageId || !state.nowPlayingChannelId || state.npBumping) return;

  state.npBumping = true;
  try {
    const channel = await getTextChannel(client, state.nowPlayingChannelId);
    if (!channel?.isTextBased()) return;
    const oldId = state.nowPlayingMessageId;
    const payload = await buildNowPlayingMessage(track, player, {
      botName: client.user?.username,
    });
    const msg = await channel.send(payload);
    state.nowPlayingMessageId = msg.id;
    state.npMessage = msg;
    state.npMsgsSince = 0;
    await channel.messages.delete(oldId).catch(() => {});
  } catch (err) {
    console.error("[lavalink] bumpNowPlayingCard:", err.message);
  } finally {
    state.npBumping = false;
  }
}

// After /play adds tracks: if something was already playing, move the card to
// the bottom so it isn't buried; if the player was idle, the new track's own
// card is about to be posted (trackStart), so just refresh.
export function syncCardAfterQueue(client, player, wasIdle) {
  return wasIdle ? editNowPlayingCard(client, player) : bumpNowPlayingCard(client, player);
}

// Called for every guild message (not the bot's own). Counts messages posted
// below the card and moves it back down once enough have piled up.
export function noteChannelMessage(client, message) {
  const state = peekGuildState(message.guildId);
  if (!state?.nowPlayingMessageId || message.channelId !== state.nowPlayingChannelId) return;
  state.npMsgsSince = (state.npMsgsSince || 0) + 1;
  if (state.npMsgsSince < BUMP_AFTER_MESSAGES || state.npBumpTimer) return;

  const guildId = message.guildId;
  state.npBumpTimer = setTimeout(() => {
    const s = peekGuildState(guildId);
    if (!s) return;
    s.npBumpTimer = null;
    if ((s.npMsgsSince || 0) < BUMP_AFTER_MESSAGES) return; // already moved meanwhile
    const player = client.lavalink.getPlayer(guildId);
    if (player?.queue?.current) bumpNowPlayingCard(client, player).catch(() => {});
  }, BUMP_DEBOUNCE_MS);
}

async function deleteNowPlayingCard(client, guildId) {
  stopNowPlayingTicker(guildId);
  const state = getGuildState(guildId);
  state.npMsgsSince = 0;
  if (state.npBumpTimer) {
    clearTimeout(state.npBumpTimer);
    state.npBumpTimer = null;
  }
  if (!state.nowPlayingMessageId || !state.nowPlayingChannelId) return;
  const channelId = state.nowPlayingChannelId;
  const messageId = state.nowPlayingMessageId;
  state.nowPlayingMessageId = null;
  state.nowPlayingChannelId = null;
  state.npMessage = null;
  try {
    const channel = await getTextChannel(client, channelId);
    if (!channel?.isTextBased()) return;
    await channel.messages.delete(messageId);
  } catch {
    // Already gone.
  }
}

// Queueing more tracks mid-song can reveal Shuffle and change "next up".
// Repaint the whole card so both update immediately (not just the buttons),
// regardless of whether tracks were added as a batch or one at a time.
export async function refreshNowPlayingRow(client, player) {
  return editNowPlayingCard(client, player);
}

// Public: (re)start the live ticker for an externally posted card (e.g. the
// /nowplaying command reposting the card at the bottom of the channel).
export function armNowPlayingTicker(client, player) {
  startNowPlayingTicker(client, player);
}

export function createLavalink(client) {
  const manager = new LavalinkManager({
    nodes: [{
      id: "main",
      host: process.env.LAVALINK_HOST || "lavalink",
      port: Number(process.env.LAVALINK_PORT || 2333),
      authorization: process.env.LAVALINK_PASSWORD || "changeme",
      secure: false,
      retryAmount: 30,
      retryDelay: 10_000,
    }],
    sendToShard: (guildId, payload) =>
      client.guilds.cache.get(guildId)?.shard?.send(payload),
    client: {
      id: process.env.DISCORD_CLIENT_ID,
      username: "MusicBot",
    },
    autoSkip: true,
    playerOptions: {
      defaultSearchPlatform: "ytsearch",
      onDisconnect: { autoReconnect: false, destroyPlayer: true },
      onEmptyQueue: { destroyAfterMs: 30_000 },
    },
  });

  // A Lavalink restart drops the node for a second or two. Only tell the
  // server once an outage looks real, and only say we're back if we said
  // we were down.
  const OUTAGE_GRACE_MS = 15_000;
  let outageTimer = null;
  let outageAnnounced = false;

  function onNodeDown() {
    if (outageTimer || outageAnnounced) return;
    outageTimer = setTimeout(() => {
      outageTimer = null;
      outageAnnounced = true;
      setServerDown(client);
      announce(client, "audioDown").catch((err) =>
        console.error("[lavalink] audioDown announce failed:", err)
      );
    }, OUTAGE_GRACE_MS);
  }

  manager.nodeManager.on("connect", (node) => {
    console.log(`[lavalink] Node "${node.id}" connected`);
    if (outageTimer) {
      clearTimeout(outageTimer);
      outageTimer = null;
    }
    setOnline(client);
    if (outageAnnounced) {
      outageAnnounced = false;
      // Remove the "sound system down" message, then post a short-lived
      // "we're back" that cleans itself up.
      clearDowntimeAnnouncements(client).catch((err) =>
        console.error("[lavalink] clearDowntime (reconnect) failed:", err)
      );
      announce(client, "back", { autoDeleteMs: 30_000 }).catch((err) =>
        console.error("[lavalink] back announce failed:", err)
      );
    }
  });
  manager.nodeManager.on("error", (node, err) => {
    console.error(`[lavalink] Node "${node.id}" error:`, err.message);
    onNodeDown();
  });
  manager.nodeManager.on("disconnect", (node, reason) => {
    console.warn(`[lavalink] Node "${node.id}" disconnected:`, reason);
    onNodeDown();
  });

  manager.on("trackStart", (player, track) => {
    try {
      recordPlay(player.guildId, track);
    } catch (err) {
      console.error("[lavalink] recordPlay:", err);
    }
    postOrReplaceCard(client, player, track).catch((err) =>
      console.error("[lavalink] postOrReplaceCard:", err)
    );
  });

  async function announceTrackFailure(player, track, detail) {
    const title = track?.info?.title ?? "Unknown track";
    console.error(`[lavalink] track failed: ${title} - ${detail}`);
    const channel = await getTextChannel(client, player.textChannelId);
    if (channel?.isTextBased()) {
      await channel
        .send({ embeds: [errorEmbed(`Couldn't play **${title}**. Skipping.`)] })
        .then((msg) => setTimeout(() => msg.delete().catch(() => {}), 8000))
        .catch(() => {});
    }
    // The track never started, so nothing advances the queue on its own.
    if (player.queue.tracks.length) await player.skip().catch(() => {});
  }

  manager.on("trackError", (player, track, payload) => {
    announceTrackFailure(player, track, payload?.exception?.message ?? "unknown error").catch(
      (err) => console.error("[lavalink] trackError handler:", err)
    );
  });

  manager.on("trackStuck", (player, track) => {
    announceTrackFailure(player, track, "stuck (no audio received)").catch((err) =>
      console.error("[lavalink] trackStuck handler:", err)
    );
  });

  manager.on("queueEnd", (player) => {
    deleteNowPlayingCard(client, player.guildId).catch((err) =>
      console.error("[lavalink] deleteNowPlayingCard (queueEnd):", err)
    );
  });

  manager.on("playerDestroy", async (player) => {
    await deleteNowPlayingCard(client, player.guildId).catch(() => {});
    clearGuildState(player.guildId);
  });

  client.on("raw", (d) => manager.sendRawData(d));
  client.once("ready", () =>
    manager.init({ id: client.user.id, username: client.user.username })
  );

  return manager;
}
