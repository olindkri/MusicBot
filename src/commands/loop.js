import { SlashCommandBuilder, MessageFlags } from "discord.js";
import { ensureSameVoice } from "../util/permissions.js";
import { refreshNowPlayingCard } from "../lavalink.js";
import { infoEmbed } from "../util/embeds.js";
import { replyError, scheduleDelete } from "../util/replies.js";

// Cycle order when no explicit mode is given.
const NEXT_MODE = { off: "queue", queue: "track", track: "off" };
const DESCRIBE = {
  off: "Looping is now **off**.",
  queue: "Now looping **the whole queue** 🔁",
  track: "Now looping **this track** 🔂",
};

export default {
  data: new SlashCommandBuilder()
    .setName("loop")
    .setDescription("Set repeat mode. Omit the option to cycle Off → Queue → Track.")
    .addStringOption((opt) =>
      opt
        .setName("mode")
        .setDescription("What to repeat")
        .addChoices(
          { name: "Off", value: "off" },
          { name: "Queue (all upcoming tracks)", value: "queue" },
          { name: "Track (the current song)", value: "track" },
        ),
    ),

  async execute(interaction) {
    const player = interaction.client.lavalink.getPlayer(interaction.guildId);
    if (!player?.queue?.current) return replyError(interaction, "Nothing is playing.");
    if (!(await ensureSameVoice(interaction, player))) return;

    const chosen = interaction.options.getString("mode");
    const mode = chosen ?? (NEXT_MODE[player.repeatMode] ?? "queue");
    await player.setRepeatMode(mode);

    await interaction.reply({
      embeds: [infoEmbed(DESCRIBE[mode])],
      flags: MessageFlags.Ephemeral,
    });
    scheduleDelete(interaction);

    // Repaint the card so its LOOP tag updates immediately.
    await refreshNowPlayingCard(interaction.client, player).catch(() => {});
  },
};
