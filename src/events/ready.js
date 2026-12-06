import { Events } from "discord.js";
import { setOnline } from "../util/presence.js";
import { clearDowntimeAnnouncements } from "../util/announce.js";

export default {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    console.log(`[discord] Logged in as ${client.user.tag} (id: ${client.user.id})`);
    console.log(`[discord] Serving ${client.guilds.cache.size} guild(s)`);

    // Bot is up: show the green "Online" presence...
    setOnline(client);
    // ...and clear the downtime message the previous process left behind.
    await clearDowntimeAnnouncements(client).catch((err) =>
      console.error("[ready] clearDowntimeAnnouncements failed:", err)
    );
  },
};
