import { MessageFlags } from "discord.js";
import { ensureInVoice, ensureSameVoice, userVoiceChannelId } from "../util/permissions.js";
import { errorEmbed, infoEmbed } from "../util/embeds.js";
import { formatDuration } from "../util/formatDuration.js";
import { replyError } from "../util/replies.js";
import { prependIntro } from "../util/playback.js";
import { syncCardAfterQueue } from "../lavalink.js";
import { getHistory } from "../history.js";
import { buildHistoryView } from "../components/historyView.js";

const QUEUED_TTL_MS = 8_000;

// Loads the exact track from its stored encoding; older history entries (or a
// failed decode) fall back to the saved link, then to "title artist".
async function resolveTrack(player, entry, user) {
  if (entry.encoded) {
    try {
      const t = await player.node.decode.singleTrack(entry.encoded, user);
      if (t?.info) return t;
    } catch { /* fall through to a search */ }
  }
  for (const query of [entry.uri, `${entry.title} ${entry.author}`]) {
    if (!query) continue;
    const r = await player.search({ query }, user).catch(() => null);
    if (r?.tracks?.[0]) return r.tracks[0];
  }
  return null;
}

// "▶ Play a song from this page…" menu on the /history message.
// customId: "histplay|<count>|<page>", value: "<index>|<identifier>".
export default {
  customId: "histplay",
  async execute(interaction) {
    const [, count, page] = interaction.customId.split("|");
    const value = interaction.values[0];
    const ident = value.split("|").slice(1).join("|");
    // Exact match first. Only if the value hit Discord's 100-char limit (so the
    // identifier got cut off) fall back to a prefix match.
    const list = getHistory(interaction.guildId);
    const entry = !ident
      ? null
      : list.find((e) => e.identifier === ident) ??
        (value.length >= 100 ? list.find((e) => e.identifier.startsWith(ident)) : null);
    if (!entry) return replyError(interaction, "That song isn't in the history anymore.");

    // Same voice rules as /play (these reply with an error and stop if not met).
    if (!(await ensureInVoice(interaction))) return;
    const manager = interaction.client.lavalink;
    let player = manager.getPlayer(interaction.guildId);
    if (player && !(await ensureSameVoice(interaction, player))) return;

    // Acknowledge without touching the history message yet.
    await interaction.deferUpdate();

    const justJoining = !player || !player.connected;
    if (!player) {
      player = manager.createPlayer({
        guildId: interaction.guildId,
        voiceChannelId: userVoiceChannelId(interaction),
        textChannelId: interaction.channelId,
        selfDeaf: true,
        volume: 80,
      });
    }

    const track = await resolveTrack(player, entry, interaction.user);
    if (!track) {
      await interaction.followUp({
        embeds: [errorEmbed(`Couldn't load **${entry.title}** anymore.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!player.connected) await player.connect();
    await player.queue.add(track);
    if (justJoining) await prependIntro(player, interaction.user);

    const wasIdle = !player.playing && !player.paused;
    if (wasIdle) {
      if (justJoining) await new Promise((r) => setTimeout(r, 1000));
      await player.play();
    } else {
      // Like /play: a short public "Queued" note (posted before the card moves
      // down, so the card ends up below it).
      const t = track.info;
      const note = await interaction.followUp({
        embeds: [infoEmbed(`Queued **${t.title}** (${t.isStream ? "LIVE" : formatDuration(t.duration)}) from history`)],
      });
      setTimeout(() => note.delete().catch(() => {}), QUEUED_TTL_MS);
    }
    await syncCardAfterQueue(interaction.client, player, wasIdle);

    // Reset the dropdown on the (private) history message.
    await interaction
      .editReply(buildHistoryView(interaction.guildId, Number(count), Number(page), player))
      .catch(() => {});
  },
};
