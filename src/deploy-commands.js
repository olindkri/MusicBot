import "dotenv/config";
import { REST, Routes } from "discord.js";
import { readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
if (!TOKEN || !CLIENT_ID) {
  console.error("DISCORD_TOKEN and DISCORD_CLIENT_ID must be set in .env");
  process.exit(1);
}

const commandsDir = join(__dirname, "commands");
const files = readdirSync(commandsDir).filter((f) => f.endsWith(".js"));

const payload = [];
for (const file of files) {
  const mod = (await import(pathToFileURL(join(commandsDir, file)).href)).default;
  payload.push(mod.data.toJSON());
}

const rest = new REST({ version: "10" }).setToken(TOKEN);

// Register per server: server commands show up instantly, whereas global ones
// can take up to an hour and Discord clients cache them. New servers get their
// commands automatically via the guildCreate event.
const guilds = await rest.get(Routes.userGuilds());
for (const g of guilds) {
  const res = await rest.put(Routes.applicationGuildCommands(CLIENT_ID, g.id), { body: payload });
  console.log(`[deploy] ${g.name}: ${res.length} commands registered`);
}

// Drop the global copies so each command appears only once.
await rest.put(Routes.applicationCommands(CLIENT_ID), { body: [] });
console.log("[deploy] Cleared global commands (per-server commands are used instead).");
