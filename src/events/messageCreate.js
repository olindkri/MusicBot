import { Events } from "discord.js";
import { noteChannelMessage } from "../lavalink.js";

// Only counts that a message arrived in the now-playing channel (no content is
// read), so the card can be moved back to the bottom once chat buries it.
export default {
  name: Events.MessageCreate,
  execute(message) {
    if (!message.guildId || message.author?.id === message.client.user?.id) return;
    noteChannelMessage(message.client, message);
  },
};
