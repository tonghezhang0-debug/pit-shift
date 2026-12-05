# Brownout analytics worker

A separate Cloudflare Worker with its own D1 database (`brownout-analytics`). It keeps one counter per event name and nothing else: no country, no IP, no player data.

- Endpoint: `POST https://analytics.playbrownout.com` with JSON body `{"name": "game_started"}`
- Only `https://playbrownout.com` and `https://www.playbrownout.com` may call it (checked on the `Origin` header). Other origins get 403.
- Only event names in the `EVENTS` set in `src/index.ts` are counted. Anything else gets 400.
- Each valid POST adds 1 to `events.count` and returns 204.

The game sends events from `lib/analytics.ts` (in the game repo). It only sends them when the page is served from playbrownout.com, so local development never writes data.

## First-time setup

Run from this folder. These steps touch your Cloudflare account.

```sh
npm install
npx wrangler d1 create brownout-analytics      # copy the printed database_id into wrangler.jsonc
npm run db:migrate:remote
npm run deploy                                  # publishes the Worker and attaches analytics.playbrownout.com
```

`analytics.playbrownout.com` must be on a zone in your Cloudflare account. The custom domain is created by the deploy.

## Local test

```sh
npm run db:migrate:local
npm run dev                                     # serves on http://localhost:8787
curl -i -X POST http://localhost:8787 -H "Origin: https://playbrownout.com" -H "content-type: text/plain" --data '{"name":"visit"}'
```

Expect `204`. A missing or other `Origin` gets `403`, an unknown name gets `400`, and a GET gets `405`.

## Reading the numbers

```sh
npm run db:counts:remote
```

Or run the query in the Cloudflare dashboard (D1 > brownout-analytics > Console):

```sql
SELECT name, count FROM events ORDER BY count DESC;
```

## Adding an event

1. Add the name to `EVENTS` in `src/index.ts`.
2. Add the same name to `EVENTS` in `lib/analytics.ts` in the game repo (it is not checked automatically).
3. Deploy this worker, then the game.
