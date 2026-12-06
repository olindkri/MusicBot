import { ActivityType } from "discord.js";

// The bot's presence doubles as a health indicator:
//   healthy  -> green dot + "🟢 Online"
//   audio down -> red (dnd) dot + "🔴 Server Down"
// (A fully offline bot already shows grey in Discord on its own.)
export function setPresence(client, online) {
  if (!client?.user) return;
  try {
    client.user.setPresence({
      status: online ? "online" : "dnd",
      activities: [{
        name: online ? "🟢 Online" : "🔴 Server Down",
        type: ActivityType.Custom,
        state: online ? "🟢 Online" : "🔴 Server Down",
      }],
    });
  } catch (err) {
    console.error("[presence] failed to set presence:", err.message);
  }
}

export const setOnline = (client) => setPresence(client, true);
export const setServerDown = (client) => setPresence(client, false);
