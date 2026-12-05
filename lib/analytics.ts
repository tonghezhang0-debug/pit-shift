// Anonymous event counter. Each call sends one event name to the analytics worker (../analytics-worker).
// Only runs on the production site, so local development and previews never write data.
// Keep EVENTS in sync with analytics-worker/src/index.ts.
export const EVENTS = [
  "visit",
  "game_started",
  "replay_started",
  "practice_started",
  "archive_started",
  "round_answered",
  "round_passed",
  "answer_tier_0",
  "answer_tier_1",
  "answer_tier_2",
  "answer_tier_3",
  "answer_tier_4",
  "suggestion_shown",
  "answer_rejected",
  "game_completed",
  "practice_completed",
  "scorecard_copied",
  "guide_opened",
  "archive_opened",
  "sound_on",
  "sound_off",
  "score_posted",
] as const;

export type EventName = (typeof EVENTS)[number];

const TIER_EVENTS = ["answer_tier_0", "answer_tier_1", "answer_tier_2", "answer_tier_3", "answer_tier_4"] as const;
// Event for an answer's rarity tier (0 = most common, 4 = rarest). Null for passes or unknown tiers.
export const tierEvent = (tier: number): EventName | null => TIER_EVENTS[tier] ?? null;

const ENDPOINT = "https://analytics.playbrownout.com/";
const LIVE_HOSTS = new Set(["playbrownout.com", "www.playbrownout.com"]);

// Fire and forget. Never throws and never delays the game.
export function track(name: EventName): void {
  if (typeof window === "undefined" || !LIVE_HOSTS.has(location.hostname)) return;
  try {
    // no-cors with a text/plain body keeps this a "simple" request: no preflight, and no response to read.
    void fetch(ENDPOINT, {
      method: "POST",
      mode: "no-cors",
      keepalive: true,
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ name }),
    }).catch(() => {});
  } catch {
    // Analytics must never break the game.
  }
}
