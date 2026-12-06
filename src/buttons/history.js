import { buildHistoryView } from "../components/historyView.js";

// Page buttons on the /history message. customId: "hist|<count>|<page>".
export default {
  customId: "hist",
  async execute(interaction) {
    const [, count, page] = interaction.customId.split("|");
    const player = interaction.client.lavalink.getPlayer(interaction.guildId);
    await interaction.update(buildHistoryView(interaction.guildId, Number(count), Number(page), player));
  },
};
