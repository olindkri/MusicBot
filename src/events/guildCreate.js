import { Events } from "discord.js";

// Slash commands are registered per server (see deploy-commands.js), so give a
// newly joined server the full command set right away.
export default {
  name: Events.GuildCreate,
  async execute(guild) {
    try {
      const body = guild.client.commands.map((c) => c.data.toJSON());
      await guild.client.application.commands.set(body, guild.id);
      console.log(`[commands] registered ${body.length} commands in new server "${guild.name}"`);
    } catch (err) {
      console.error(`[commands] failed to register commands in "${guild.name}":`, err.message);
    }
  },
};
