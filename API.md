# Brownout API

The whole API is one handler: `api()` in `lib/api.ts`. The catch-all route `app/api/[...route]/route.ts` sends every `GET` and `POST` under `/api/*` to it. The handler reads the endpoint name from the path and uses the D1 database bound as `DB`.

## Basics

- **Format:** JSON in and out. A `POST` body must be a JSON object sent with `content-type: application/json`, at most 160 KB.
- **No caching:** every response has `cache-control: no-store`.
- **Errors:** `{ "error": "message" }` with a matching status: 400 bad input, 403 not allowed, 404 unknown endpoint, 409 conflict or wrong state, 422 answer not accepted, 429 rate limited, 503 database unavailable. The message is safe to show to players.
- **Origin check:** a `POST` whose `Origin` header is a different site is rejected with 403.
- **Days:** a day is a `YYYY-MM-DD` string in Pacific time (`dayOf()` in `lib/game.ts`).
- **Identity is a cookie, not a login:**
  - `pit_player` is a random UUID that `/api/start` sets the first time a device plays. It identifies the player's runs, name and scores.
  - `pit_developer` is set by `/api/developer/login` and unlocks the developer endpoints.

## Public endpoints

| Method | Path | Returns |
| --- | --- | --- |
| GET | `/api/today` | `{ day }`, today's date. Works without the database. |
| GET | `/api/questions` | Today's prompts (shown below). Answers are included only for a developer, see [Getting answers](#getting-answers). |
| GET | `/api/access` | `{ editor, day }`, where `editor` says whether this browser is signed in as a developer. |

```json
GET /api/questions
{ "day": "2026-12-12", "count": 5,
  "questions": [ { "slot": 0, "prompt": "Name a way to retain a component on a shaft.", "category": "Mechanisms" } ] }
```

### Getting answers

Send the developer passcode in the `Authorization` header:

```sh
curl -H "Authorization: Bearer $PIT_DEVELOPER_PASSCODE" https://<your-site>/api/questions
```

Each question then also has `answers: [{ name, tier, aliases }]`. This is the full list the game accepts, and `tier` is 0 (Kit Part) to 4 (Blue Banner). A browser signed in to the developer desk gets answers too, without sending the header.

- **Use the header, never the URL.** URLs are saved in server logs, browser history and `Referer` headers. A request with `?passcode=`, `?key=` or `?token=` is rejected with 400.
- **Only call it over HTTPS,** so the header is encrypted.
- A wrong passcode returns 403, and any `Authorization` scheme other than `Bearer` returns 400. The request never quietly falls back to prompts only.
- Attempts are limited the same way as the desk sign-in: 10 wrong tries per address per 10 minutes, then 429. A correct passcode resets the count.

## Rejected answers

| Method | Path | Returns |
| --- | --- | --- |
| GET | `/api/rejected-answers` | `{ count, answers }`, every guess the game has turned down. Developer only. |

```sh
curl -H "Authorization: Bearer $PIT_DEVELOPER_PASSCODE" https://<your-site>/api/rejected-answers
```

Authentication follows the same rules as [Getting answers](#getting-answers): send the passcode in the `Authorization` header, or use a browser signed in to the developer desk. Without either, the reply is 403.

```json
{ "count": 1,
  "answers": [ { "id": 12, "prompt": "Name a way to retain a component on a shaft.", "category": "Mechanisms",
    "guess": "zip tie", "attempts": 4, "lastSeen": 1797120000000, "day": "2026-12-12", "slot": 0,
    "status": "pending", "canonical": null, "tier": null } ] }
```

- The reply is the whole list in one go, with no paging or filters. It covers daily matches in every program, replays and practice, with the most attempted guesses first.
- `attempts` counts how many times that exact guess was made on that prompt. `lastSeen` is the time of the latest one in Unix milliseconds. `day` and `slot` are the match day and question slot it was made in, and `slot` is -1 for practice.
- `status` is `pending`, `approved` or `dismissed`. Approved guesses are now accepted by the game, so filter on `status` if you only want the ones that still aren't.
- `tier` is the score tier of an approved guess, 0 to 4. `canonical` is the existing answer it was approved as an alias of, or `null` if it was approved as a new answer. Both are `null` for the other statuses.
- Passes and guesses that got `suggestions` are not recorded.
- This endpoint is read-only. Approve or dismiss guesses at the developer desk.

## Playing a match

A match is five questions (a "deck"). It is stored on the server as a run keyed by `day|player`, so the browser never decides a score.

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| POST | `/api/start` | `{ day?, replayId? }` | The match state (below). Creates the run if needed and sets `pit_player`. |
| POST | `/api/answer` | `{ day?, version, prompt, answer }` or `{ …, pass: true }` | `{ state }`, `{ suggestions }`, or 422 if the answer isn't accepted. |

- `day` defaults to today. It can be any day from the last 30. Future days are rejected.
- `replayId` is a UUID v4. It replays a finished match with a fresh score. It only works while `REPLAY_ENABLED` is on in `lib/game.ts`.
- `version` is the number of rounds already answered. If it's stale, for example because another tab answered, the reply is `{ state, resumed: true }` and the guess isn't scored.
- `prompt` is the question the player saw. If a developer replaced that question since, the reply is `{ state, promptChanged: true }`.
- A close misspelling returns `{ suggestions }`. The client then sends the chosen answer as a new guess.

Match state:

```json
{ "day": "2026-12-12", "version": 1, "total": 50, "count": 5,
  "current": { "prompt": "…", "category": "…" },
  "results": [ { "prompt": "…", "category": "…", "name": "Circlip", "tier": 2, "points": 50 } ] }
```

`current` is `null` once the match is finished. Only then do `results` include each question's full `answers` list.

## Leaderboard

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/api/me` | none | `{ name, nextNameChangeAt }` |
| GET | `/api/leaderboard` | none | `{ scope, day, rows: [{ rank, name, score, you }], me }`, today's top 10. |
| POST | `/api/name` | `{ name }` | The updated profile. A name can be changed once per 24 hours. |
| POST | `/api/score/submit` | `{ name?, day? }` | `{ board }`. Posts today's finished match. Only the first post of the day counts. |

The score comes from the player's run saved on the server, never from the request.

## Developer endpoints

These need the `pit_developer` cookie, otherwise they return 403. The passcode is the `PIT_DEVELOPER_PASSCODE` secret.

| Method | Path | Body or query | Purpose |
| --- | --- | --- | --- |
| POST | `/api/developer/login` | `{ passcode }` | Sign in and set the cookie. |
| POST | `/api/developer/logout` | `{}` | End the session. |
| GET | `/api/editor` | `?day=` | The five question slots for a day, with drafts and full answer banks. |
| POST | `/api/editor/save` | `{ day, slot, revision, publish, draft }` | Save or publish a question. `revision` stops two tabs from overwriting each other (409 if one already saved). |
| GET | `/api/leaderboard/admin` | `?day=` | Every score for a day, plus totals. |
| POST | `/api/leaderboard/admin/remove` | `{ day, nameKey }` | Delete one player's score for that day. |
| POST | `/api/leaderboard/admin/clear-day` | `{ day, confirm: day }` | Delete every score for that day. |
| POST | `/api/leaderboard/admin/nuke` | `{ confirm: "NUKE EVERYTHING" }` | Delete all scores and all player names. |

## Where today's questions come from

`deckFor()` in `lib/api.ts` starts from the built-in rotation (`starter(day)` in `lib/seed.ts`). It then swaps in any slot a developer has published for that day. A started run keeps its own copy of the deck, but rounds the player hasn't answered yet still pick up newly published questions.

## Testing

`npm test` runs `scripts/check-game.ts`. It calls `api()` directly against an in-memory SQLite database. No server is needed.
