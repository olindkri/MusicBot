import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  escapeMarkdown,
} from "discord.js";
import { COLORS } from "../util/embeds.js";
import { formatDuration } from "../util/formatDuration.js";
import { getHistory } from "../history.js";

export const HISTORY_PAGE_SIZE = 25;
const DESC_LIMIT = 4000; // Discord caps embed descriptions at 4096

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

// Formatting gets more compact if a page would be too long. Titles are plain
// text (no links) - replaying is done through the dropdown below the list.
const LEVELS = [
  { title: 70, author: 40, requester: true },
  { title: 40, author: 24, requester: false },
];

function formatLine(entry, n, level, isNowPlaying) {
  const name = `**${clip(escapeMarkdown(entry.title), level.title)}**`;
  const author = clip(escapeMarkdown(entry.author), level.author);
  const dur = entry.isStream ? "LIVE" : formatDuration(entry.duration);
  const when = isNowPlaying ? "**now playing**" : `<t:${Math.floor(entry.playedAt / 1000)}:R>`;

  let line = `\`${String(n).padStart(2, " ")}.\` ${isNowPlaying ? "▶ " : ""}${name} — ${author} · \`${dur}\` · ${when}`;
  if ((entry.plays || 1) > 1) line += ` · ×${entry.plays}`;
  if (level.requester && entry.requesterName) line += ` · by ${escapeMarkdown(entry.requesterName)}`;
  return line;
}

// Builds the ephemeral /history message for one page.
// customIds encode state as "hist|<count>|<page>" so the buttons are stateless.
export function buildHistoryView(guildId, count, page, player) {
  const entries = getHistory(guildId, count);
  const embed = new EmbedBuilder().setColor(COLORS.brand);

  if (!entries.length) {
    embed.setTitle("Recently played").setDescription("Nothing has been played yet.");
    return { embeds: [embed], components: [] };
  }

  const pages = Math.max(1, Math.ceil(entries.length / HISTORY_PAGE_SIZE));
  page = Math.min(Math.max(0, page || 0), pages - 1);
  const start = page * HISTORY_PAGE_SIZE;
  const slice = entries.slice(start, start + HISTORY_PAGE_SIZE);

  // The newest entry is "now playing" if it's what the player is on right now.
  const cur = player?.queue?.current?.info;
  const curId = cur ? cur.identifier || cur.uri || `${cur.title}|${cur.author}` : null;

  let description = "";
  for (const level of LEVELS) {
    description = slice
      .map((e, i) => formatLine(e, start + i + 1, level, start + i === 0 && curId === e.identifier))
      .join("\n");
    if (description.length <= DESC_LIMIT) break;
  }

  embed
    .setTitle(`Recently played — last ${entries.length}`)
    .setDescription(description)
    .setFooter({ text: pages > 1 ? `Page ${page + 1}/${pages} · only you can see this` : "Only you can see this" });

  // "Play again" dropdown for the songs on this page (a menu holds max 25,
  // which is exactly one page). Values are "<index>|<identifier>" - the index
  // keeps them unique if the same song appears twice on a page.
  const components = [
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`histplay|${count}|${page}`)
        .setPlaceholder("▶ Play a song from this page…")
        .addOptions(
          slice.map((e, i) => ({
            label: clip(`${start + i + 1}. ${e.title}`, 100),
            description: clip(`${e.author} · ${e.isStream ? "LIVE" : formatDuration(e.duration)}`, 100),
            value: `${start + i}|${e.identifier}`.slice(0, 100),
          })),
        ),
    ),
  ];
  if (pages > 1) {
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`hist|${count}|${page - 1}`)
          .setLabel("◀")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(page === 0),
        new ButtonBuilder()
          .setCustomId(`hist|${count}|${page}|label`)
          .setLabel(`${page + 1} / ${pages}`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId(`hist|${count}|${page + 1}`)
          .setLabel("▶")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(page >= pages - 1),
      ),
    );
  }
  return { embeds: [embed], components };
}
