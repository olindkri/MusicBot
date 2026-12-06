import { SlashCommandBuilder, MessageFlags } from "discord.js";
import { buildHistoryView } from "../components/historyView.js";
import { HISTORY_MAX } from "../history.js";

export default {
  data: new SlashCommandBuilder()
    .setName("history")
    .setDescription("Show recently played songs (only you can see it).")
    .addIntegerOption((opt) =>
      opt
        .setName("count")
        .setDescription(`How many recent songs to show (default 25, max ${HISTORY_MAX})`)
        .setMinValue(1)
        .setMaxValue(HISTORY_MAX),
    ),

  async execute(interaction) {
    const count = interaction.options.getInteger("count") ?? 25;
    const player = interaction.client.lavalink.getPlayer(interaction.guildId);
    await interaction.reply({
      ...buildHistoryView(interaction.guildId, count, 0, player),
      flags: MessageFlags.Ephemeral,
    });
  },
};
