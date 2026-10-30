/**
 * Google Analytics events - who is actually playing, not just who opened the page.
 *
 * The gtag snippet in index.html only records page views. These events say
 * whether a visitor started a game, finished it, walked away part-way, or came
 * back to one:
 *
 *   game_start    - a new game from the seat screen
 *   game_resumed  - a saved game brought back from the resume card
 *   game_end      - the end screen was reached
 *   game_left     - the tab closed or navigated away with a game still running
 *   game_error    - the driver force-ended the game (a bot threw, or found no sweep)
 *
 * GAME_LEFT, NOT GAME_ABANDONED (Firefly Festival's name). This game saves at
 * every turn boundary, so closing the tab is not the end of it: the resume card
 * brings it back. game_left plus a later game_resumed is the true picture.
 *
 * SAME GA PROPERTY AS FIREFLY FESTIVAL (G-FNNQF917JJ). Parameter names are the
 * ones already registered for Firefly and must stay exactly as they are, or the
 * two games split into separate columns. `game: 'fancy_that'` tells them apart.
 *
 * Nothing personal is sent: no player names, no colours, no free text (the
 * `error` text is the code's own message).
 *
 * Every call is a no-op when gtag is missing (an ad blocker, cookies refused,
 * the tools/ scripts, the probes and sims), and a failure here must never reach
 * the game - analytics is the one thing allowed to fail silently.
 */

import { isTastingMenuInPlay } from '../engine/game.js';

let session = null; // { startedAt, ended, base } for the game in this page session

const BOT_RANK = ['basic', 'mcts-1', 'mcts-2', 'mcts-3', 'mcts-4'];

function track(name, params) {
  try {
    if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
    window.gtag('event', name, params);
  } catch {
    // Deliberately silent - see the note above.
  }
}

function baseParams(gameState, resumed) {
  const players = gameState.players || [];
  const humans = players.filter(p => p.isHuman).length;
  // The HARDEST bot at the table. An unknown level ranks below 'basic' rather
  // than above 'mcts-4', so a stray value cannot pose as the top level.
  const hardest = players
    .filter(p => !p.isHuman)
    .map(p => p.aiDifficulty)
    .sort((a, b) => BOT_RANK.indexOf(b) - BOT_RANK.indexOf(a))[0];
  return {
    game: 'fancy_that',
    player_count: players.length,
    human_players: humans,
    bot_players: players.length - humans,
    // From the state, not startGame's option: a resume never receives that.
    tasting_menu: isTastingMenuInPlay(gameState) ? 'on' : 'off',
    bot_level: hardest || 'none',
    resumed: resumed ? 'yes' : 'no',
  };
}

/**
 * Call straight after createGame() (new game) or after a resume has rebuilt the
 * state ({ resumed: true }). Duration is measured from here, so a resumed game's
 * duration only covers play since the resume - filter on `resumed` for that.
 */
export function trackGameStart(gameState, { resumed = false } = {}) {
  try {
    const base = baseParams(gameState, resumed);
    session = { startedAt: Date.now(), ended: false, base };
    track(resumed ? 'game_resumed' : 'game_start', base);
  } catch {
    // Deliberately silent.
  }
}

// ONE TERMINAL EVENT PER GAME. onGameEnd is reachable from both confirmTurn and
// autoPlayGame, and pagehide can fire after either; the first one wins.
function finish(name, gameState, extra = {}) {
  if (!session || session.ended) return;
  session.ended = true;
  track(name, {
    ...session.base,
    turns: gameState.stats?.turnsPlayed ?? null,
    duration_minutes: Math.round((Date.now() - session.startedAt) / 60000),
    ...extra,
  });
}

/** Call from onGameEnd. `winners` is getWinningPlayers(gameState) - never re-sort scores here. */
export function trackGameEnd(gameState, winners) {
  try {
    const top = (winners && winners[0]) || null;
    finish('game_end', gameState, {
      end_reason: gameState.endGameReason || 'unknown',
      winning_score: top ? top.score : null,
      winner: !top ? 'none' : winners.length > 1 ? 'shared' : top.isHuman ? 'human' : 'bot',
    });
  } catch {
    // Deliberately silent.
  }
}

/** Call where the driver force-ends a game without reaching onGameEnd. */
export function trackGameError(gameState, error) {
  try {
    finish('game_error', gameState, {
      error: String(error?.message || error).slice(0, 100),
    });
  } catch {
    // Deliberately silent.
  }
}

/**
 * Report a game left unfinished when the page is closed or navigated away.
 * `getState` is read at the moment the page goes, not when this is installed.
 * pagehide (not beforeunload) because it also fires on mobile and in the
 * back/forward cache; the beacon transport lets the hit survive the unload.
 *
 * REPORTS ONLY. This listener never saves - see the note above lastSavedTurn in
 * main.js on why the game deliberately has no pagehide save.
 */
export function installLeaveTracking(getState) {
  try {
    window.addEventListener('pagehide', () => {
      try {
        const gameState = getState();
        if (!gameState || gameState.gameOver) return;
        finish('game_left', gameState, { transport_type: 'beacon' });
      } catch {
        // Deliberately silent.
      }
    });
  } catch {
    // Deliberately silent.
  }
}
