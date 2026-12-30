# Brownout

Brownout is an independent pixel-art naming game for FLL, FTC, FRC and makers. Players start at a competition field title screen and pick today's match, a match from the last 30 days, or a practice round. Each match has five prompts. Answers score from 10 points (Kit Part) to 100 points (Blue Banner), and every point drives the team 10 meters toward Einstein. The daily schedule follows Pacific time.

## Features

- **Daily match:** five prompts per day, rotating automatically through a built-in bank of starter questions.
- **Programs:** play a mix of everything, or only FRC, FTC, or FLL questions.
- **Leaderboard:** post your daily score under a name, then see today's top 10 on the title screen.
- **Match archive:** replay any match from the last 30 days.
- **Replays:** after a match, **Replay this match** starts the same questions with a fresh score. Set `REPLAY_ENABLED` to `false` in `lib/game.ts` to turn it off.
- **Practice field:** a single-prompt sandbox.
- **Questions API:** `GET /api/questions` returns today's five prompts and categories as JSON (`{ day, count, questions: [{ slot, prompt, category }] }`). Answers are included only when the developer passcode is sent as `Authorization: Bearer <passcode>`. See [API.md](API.md) for every endpoint.
- **Developer desk** (`/developer`): a passcode-protected editor for writing and publishing questions.

## Requirements

- Node.js 22.18 or newer, and npm
- A Cloudflare account (the free plan includes Workers and D1)

## Quick start (run locally)

```sh
npm ci
cp .dev.vars.example .dev.vars      # then edit it and choose a developer passcode
npm run db:migrate:local             # creates the local database tables
npm run dev                          # hot reload, see the URL it prints
```

To run the built app through Wrangler instead, use `npm start` (http://127.0.0.1:8787). Run `npm run db:migrate:local` first.

## Publish on Cloudflare

**1. Set up the database (once)**

```sh
npm ci
npm run setup:cloudflare
```

This signs you in to Cloudflare, creates the D1 database `pit-shift`, saves its ID to `wrangler.jsonc`, and applies the migrations in `drizzle/`. It is safe to run again. Commit the updated `wrangler.jsonc` so the deployed site uses this database. The ID is not a secret.

**2. Deploy**

Either deploy from your terminal:

```sh
npm run deploy
```

…or connect the repository in the Cloudflare dashboard: **Workers & Pages → Create → Import a repository**, choose this repo and branch, then set:

- **Build command:** `npm run build`
- **Deploy command:** `npx wrangler deploy --config dist/server/wrangler.json`

**3. Set the developer passcode (once, after the first deploy)**

```sh
npx wrangler secret put PIT_DEVELOPER_PASSCODE
```

Or set it in the dashboard under your Worker's **Settings → Variables and Secrets**. Then open `/developer` on your site and sign in.

**Updating later:** push your changes and deploy again (`npm run deploy`, or the dashboard build). If you add a migration in `drizzle/`, also run `npm run db:migrate:remote`.

**Backing up the database:** questions, match runs, scores, and player names live in D1, not in the repository. Export before resetting:

```sh
npx wrangler d1 export pit-shift --remote --output backup.sql
```

## Programs

Players choose **All**, **FRC**, **FTC**, or **FLL** on the title screen. The choice is remembered on the device.

- Each program has its own daily match, archive, replays, scorecard, and leaderboard. **All** is the original mixed match.
- `lib/league-decks.ts` decides which starter prompts suit each program and builds the rotations. A match never uses two versions of the same question.
- `lib/regional-questions.ts` asks FRC players for regional events, host cities, and teams around the world. The lists are in `lib/regional-data.ts`, based on event and team records from [The Blue Alliance](https://www.thebluealliance.com). Add new events, cities, and teams there each season.
- `lib/program-questions.ts` holds the other questions written for a program. Neither file is part of the **All** rotation, because adding prompts there would change every past and future daily match.

## Leaderboard

- After a daily match, the results screen lets the player post their score. The first post asks for a name: 3–16 letters, numbers, spaces, `-` or `_`. Names are unique, ignoring case and punctuation. A basic profanity and impersonation filter applies; its lists are in `lib/names.ts`.
- A player is identified by a cookie on their device. No account or login is needed. Clearing cookies starts a new player.
- A name can be changed once every 24 hours. Scores stay with the player.
- The title screen shows the top 10 for today's match in the chosen program. A player can post one score per program each day.
- Scores are computed on the server from the saved match. The browser never sends a score.

## Developer desk

Open `/developer` and enter the passcode. Pick **Today**, **Tomorrow**, or a calendar date, then choose one of the five question slots.

- **Start blank** clears the editor for a new question.
- Enter a prompt and a category.
- Paste answers into the five rarity boxes, separated by commas or new lines. Each answer scores at its box's rarity.
- To give an answer synonyms, write them as a group: `Torx bit | star bit | star`. The first name is shown on the scorecard.
- **Save draft** keeps your edits. **Publish question** makes the round live on the selected date.
- Days without a published question use the rotating starter prompts.
- The desk schedules the **All** match. FRC, FTC, and FLL matches always use their own rotation. Rejected answers from every program appear in the review list.
- The **Question bank** lists every starter prompt for all programs, with their answers and aliases. **Load into Qxx draft** copies one into the selected slot.

Locking the desk, or waiting four hours, ends the session.

### Leaderboard settings

The desk also shows **Leaderboard settings** for any match date, with the scores posted for it. Each action needs a typed confirmation, and the server checks it too:

- **Remove** deletes one player’s score for that date and program.
- **Clear** deletes every score for one date, in all programs. Type the date to enable it.
- **Nuke everything** deletes all scores on every date and all player names, so the names become free. Type `NUKE EVERYTHING`, tick the checkbox, then confirm in the browser prompt. Match questions and past runs are kept.

### How answers are matched

Matching ignores case, spacing, punctuation, and accents, so `Şanlıurfa` and `Sanliurfa` are the same answer. Close spellings, letter swaps, and reordered words produce a "Did you mean…?" suggestion. Confirming a suggestion scores it like a normal answer. Matches use the latest published answer bank on the player's next guess. If a visible prompt is replaced, the player is asked to answer the new question. Completed rounds keep the scores they earned.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Run the app locally with hot reload |
| `npm run build` | Build the app into `dist/` |
| `npm start` | Build, then run the built app locally with Wrangler |
| `npm run deploy` | Build and deploy to Cloudflare |
| `npm run setup:cloudflare` | One-time D1 setup and remote migrations |
| `npm run db:migrate:local` | Apply migrations to the local database |
| `npm run db:migrate:remote` | Apply migrations to the deployed database |
| `npm run db:generate` | Generate a migration in `drizzle/` after changing `db/schema.ts` |
| `npm test` | Run the smoke test (`scripts/check-game.ts`) |
| `npm run expand-answers` | Local only: ask Gemini for extra accepted answers and write `lib/generated-answers.ts`. Asks for your API key (hidden) or reads `GEMINI_API_KEY`. Flags: `--dry-run`, `--limit N`, `--only "text"`, `--per N`, `--model name` |
| `npm run generate-questions` | Local only: ask Gemini for new questions with answers and write `lib/generated-questions.ts` (appended to the bank). Flags: `--count N`, `--batch N`, `--answers N`, `--category "Name"`, `--dry-run`, `--model name` |
| `npm run typecheck` | Type-check the project |
| `npm run lint` | Lint the project |

## Project layout

```
app/          Pages and UI (Next/vinext app router, TypeScript and React)
lib/          Game rules, answer matching, schedule, leaderboard, name rules, API handlers
worker/       Cloudflare Worker entry point
db/           Drizzle schema
drizzle/      SQL migrations, applied in order
public/       Pixel art, fonts, and the venue paintings
scripts/      Setup script, build helper, and the smoke test
wrangler.jsonc  Worker and D1 configuration
```

## Credits and trademarks

Brownout is an independent fan game. FIRST, FLL, FTC, FRC, and related names are trademarks of their owners, and this project is not affiliated with or endorsed by them.
