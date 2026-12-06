import { ensureSameVoice } from "../util/permissions.js";
import { refreshNowPlayingCard } from "../lavalink.js";
import { replyError } from "../util/replies.js";

export default {
  customId: "np:playpause",
  async execute(interaction) {
    const player = interaction.client.lavalink.getPlayer(interaction.guildId);
    if (!player) return replyError(interaction, "Nothing is playing.");
    if (!(await ensureSameVoice(interaction, player))) return;

    if (player.paused) await player.resume();
    else await player.pause();

    // Acknowledge the click, then repaint the card so the PAUSED tag, frozen
    // bar and button label update immediately (the ticker handles the rest).
    await interaction.deferUpdate();
    await refreshNowPlayingCard(interaction.client, player);
  },
};
