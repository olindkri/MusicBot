// In-memory per-guild state. Resets on bot restart (by design for v1).
//
// Shape per guild:
//   {
//     nowPlayingMessageId: string | null,   // id of the now-playing card message
//     nowPlayingChannelId: string | null,   // text channel the card lives in
//     leaveTimer: NodeJS.Timeout | null,    // auto-disconnect timer when voice channel empty
//     npTimer: NodeJS.Timeout | null,       // interval that re-renders the live progress bar
//     npMessage: Message | null,            // cached card Message, to edit without refetching
//     npArt: Image | null | undefined,      // decoded artwork for the current track (cached)
//     npArtUrl: string | null | undefined,  // artwork URL the cache belongs to
//     npReqAvatar: Image | null | undefined,// decoded requester avatar (cached)
//     npReqId: string | null | undefined,   // requester user id the avatar cache belongs to
//     npRendering: boolean,                 // guards against overlapping re-renders
//     npFaceIdx: number | null,             // mascot face currently shown (never repeated back-to-back)
//     npMsgsSince: number,                  // chat messages posted below the card since it was (re)posted
//     npBumpTimer: NodeJS.Timeout | null,   // debounce before moving the card back to the bottom
//     npBumping: boolean,                   // a move-to-bottom is in progress
//   }
const guildState = new Map();

export function getGuildState(guildId) {
  if (!guildState.has(guildId)) {
    guildState.set(guildId, {
      nowPlayingMessageId: null,
      nowPlayingChannelId: null,
      leaveTimer: null,
      npTimer: null,
      npMessage: null,
      npArt: undefined,
      npArtUrl: undefined,
      npReqAvatar: undefined,
      npReqId: undefined,
      npRendering: false,
      npFaceIdx: null,
      npMsgsSince: 0,
      npBumpTimer: null,
      npBumping: false,
    });
  }
  return guildState.get(guildId);
}

// Read-only lookup that doesn't create state (for hot paths like every chat message).
export function peekGuildState(guildId) {
  return guildState.get(guildId) ?? null;
}

export function clearGuildState(guildId) {
  const s = guildState.get(guildId);
  if (s?.leaveTimer) clearTimeout(s.leaveTimer);
  if (s?.npTimer) clearInterval(s.npTimer);
  if (s?.npBumpTimer) clearTimeout(s.npBumpTimer);
  guildState.delete(guildId);
}
