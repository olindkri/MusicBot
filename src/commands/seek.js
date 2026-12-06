import { SlashCommandBuilder, MessageFlags } from "discord.js";
import { ensureSameVoice } from "../util/permissions.js";
import { formatDuration } from "../util/formatDuration.js";
import { refreshNowPlayingCard } from "../lavalink.js";
import { infoEmbed } from "../util/embeds.js";
import { replyError, scheduleDelete } from "../util/replies.js";

// Accepts "1:30", "1:23:45", "90" (seconds), or a relative "+15" / "-10".
// Returns { ms, relative } or null if it can't be parsed.
function parseSeek(raw) {
  let s = String(raw).trim();
  let sign = 1;
  let relative = false;
  if (s.startsWith("+")) { relative = true; s = s.slice(1).trim(); }
  else if (s.startsWith("-")) { relative = true; sign = -1; s = s.slice(1).trim(); }
  if (!s) return null;

  let seconds;
  if (s.includes(":")) {
    const parts = s.split(":").map((p) => p.trim());
    if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
    const n = parts.map(Number);
    seconds = parts.length === 2 ? n[0] * 60 + n[1] : n[0] * 3600 + n[1] * 60 + n[2];
  } else {
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    seconds = parseFloat(s);
  }
  return { ms: sign * Math.round(seconds * 1000), relative };
}

export default {
  data: new SlashCommandBuilder()
    .setName("seek")
    .setDescription("Jump to a position in the current track.")
    .addStringOption((opt) =>
      opt
        .setName("position")
        .setDescription("mm:ss or seconds (e.g. 1:30, 90), or relative (+15, -10)")
        .setRequired(true),
    ),

  async execute(interaction) {
    const player = interaction.client.lavalink.getPlayer(interaction.guildId);
    const current = player?.queue?.current;
    if (!player?.playing || !current) return replyError(interaction, "Nothing is playing.");
    if (!(await ensureSameVoice(interaction, player))) return;

    const info = current.info;
    if (info.isStream || !info.duration) {
      return replyError(interaction, "You can't seek in a live stream.");
    }

    const parsed = parseSeek(interaction.options.getString("position", true));
    if (!parsed) {
      return replyError(interaction, "Couldn't read that time. Try `1:30`, `90`, `+15`, or `-10`.");
    }

    let target = parsed.relative ? player.position + parsed.ms : parsed.ms;
    // Clamp inside the track; keep ~1s off the end so it doesn't instantly skip.
    target = Math.max(0, Math.min(target, Math.max(0, info.duration - 1000)));

    await player.seek(target);

    await interaction.reply({
      embeds: [infoEmbed(`Seeked to **${formatDuration(target)}** / ${formatDuration(info.duration)}.`)],
      flags: MessageFlags.Ephemeral,
    });
    scheduleDelete(interaction);

    // Repaint the card so the progress bar jumps immediately.
    await refreshNowPlayingCard(interaction.client, player).catch(() => {});
  },
};
