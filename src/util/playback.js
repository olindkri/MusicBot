import { randomIntroQuery } from "./intros.js";

// Shared by /play and the /history "play again" menu: when the bot has just
// joined voice, a random intro jingle plays before the requested track.
export async function prependIntro(player, requester) {
  try {
    const result = await player.search({ query: randomIntroQuery() }, requester);
    const intro = result?.tracks?.[0];
    if (intro) player.queue.tracks.unshift(intro);
  } catch (err) {
    console.warn("[playback] could not load intro:", err.message);
  }
}
