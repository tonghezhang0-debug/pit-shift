import { activityReport, recordMatch, recordPlayer } from "./daily-players.ts";
import { allRejections, approvedFor, logRejection, playable, reviewApi } from "./reviews.ts";
import { practice } from "./practice.ts";
import { REPLAY_ENABLED, TIERS, CATEGORIES, MAX_ANSWERS, dayOf, validateBank } from "./game.ts";
import { matchAnswer } from "./match-answer.ts";
import { starter, seed } from "./seed.ts";
import { leagueDeck } from "./league-decks.ts";
import { isLeague, type League } from "./leagues.ts";
import { expandAnswers } from "./expanded-answers.ts";
import { authorized, checkPasscode, cookieValue, cookie, signIn, signOut } from "./developer.ts";
import { PitError, adminBoard, boardFor, claimName, clearDay, clearEverything, playerToken, profileOf, removeScore } from "./leaderboard.ts";
import type { PitEnv, Question, Result, RunRow } from "./types.ts";

// Rows and request bodies come from D1 and the browser as untyped JSON; each handler checks the fields it uses.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const json = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "cache-control": "no-store", ...extra } });
const fail = (message: string, status: number) => json({ error: message }, status);
const dateOK = (d: unknown): d is string =>
  typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d;
const dayDelta = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86400000;

// The developer desk schedules the mixed match. Program matches always use their own rotation.
async function deckFor(db: D1Database, day: string, league: League): Promise<Question[]> {
  const deck = leagueDeck(league, day);
  if (league !== "all") return deck;
  const { results } = await db.prepare("SELECT slot,published FROM questions WHERE day=? AND published IS NOT NULL").bind(day).all<Json>();
  for (const r of results) deck[r.slot] = JSON.parse(r.published);
  return deck;
}

// One saved match per day, device, and program. Mixed matches keep their original key.
const runKey = (day: string, token: string, league: League): string =>
  day + "|" + token + (league === "all" ? "" : "|" + league);

interface ScoredState {
  day: string;
  league: League;
  version: number;
  total: number;
  results: Array<Result & { answers?: Question["answers"] }>;
  count: number;
  current: { prompt: string; category: string } | null;
}

function state(row: RunRow, league: League): ScoredState {
  const deck: Question[] = JSON.parse(row.deck), results: Result[] = JSON.parse(row.results), q = deck[results.length];
  // The completed scorecard gets the exact banks captured in this run's deck.
  // Keep them private while any round remains playable.
  const visibleResults = q ? results : results.map((result, i) => ({
    ...result,
    answers: playable(deck[i])
  }));
  return {
    day: row.day,
    league,
    version: row.version,
    total: results.reduce((n, x) => n + x.points, 0),
    results: visibleResults,
    count: deck.length,
    current: q ? { prompt: q.prompt, category: q.category } : null
  };
}

async function existingRun(db: D1Database, key: string, day: string): Promise<RunRow | null> {
  let r = await db.prepare("SELECT * FROM runs WHERE id=?").bind(key).first<RunRow>();
  if (!r) return null;
  const deck: Question[] = JSON.parse(r.deck);
  if (deck.length === 3) {
    // Preserve played rounds and old scores when upgrading a pre-match-format run.
    const expanded = await deckFor(db, day, "all");
    const replacement = deck.map(q => q.prompt === "Name a type of drill bit." && q.answers.some(a => a.name === "Annular cutter") ? seed[0] : q);
    replacement.push(...expanded.slice(3, 5));
    const value = JSON.stringify(replacement);
    await db.prepare("UPDATE runs SET deck=? WHERE id=? AND deck=?").bind(value, key, r.deck).run();
    r = { ...r, deck: value };
  }
  return r;
}

async function liveRun(db: D1Database, row: RunRow | null, league: League): Promise<RunRow | null> {
  if (!row || league !== "all") return row;
  const deck: Question[] = JSON.parse(row.deck);
  if (row.version >= deck.length) return row;
  const { results } = await db.prepare("SELECT slot,published FROM questions WHERE day=? AND slot>=? AND published IS NOT NULL").bind(row.day, row.version).all<Json>();
  for (const { slot, published } of results) deck[slot] = JSON.parse(published);
  return { ...row, deck: JSON.stringify(deck) };
}

// Leaderboard routes. The player is the device's pit_player cookie; scores are read from the server's own run records.
async function leaderboardApi(req: Request, db: D1Database, endpoint: string, body: Json, url: URL, today: string): Promise<Response | null> {
  const token = playerToken(cookieValue(req, "pit_player")), now = Date.now();
  const addr = req.headers.get("cf-connecting-ip") || "local";
  if (endpoint === "me" && req.method === "GET") return json(await profileOf(db, token, now));
  if (endpoint === "leaderboard" && req.method === "GET") {
    const league = url.searchParams.get("league") ?? "all";
    if (!isLeague(league)) return fail("Choose a valid program.", 400);
    return json(await boardFor(db, token, today, league));
  }
  if (endpoint === "name" && req.method === "POST") {
    if (!token) return fail("Start a match first, then choose a name.", 409);
    await claimName(db, token, body.name, addr, now);
    return json(await profileOf(db, token, Date.now()));
  }
  if (endpoint === "score/submit" && req.method === "POST") {
    if (!token) return fail("Start today’s match before posting a score.", 409);
    if (body.day !== undefined && body.day !== today) return fail("Only today’s match can be posted to the leaderboard.", 400);
    const league = body.league ?? "all";
    if (!isLeague(league)) return fail("Choose a valid program.", 400);
    const run = await existingRun(db, runKey(today, token, league), today);
    if (!run || state(run, league).current) return fail("Finish today’s match before posting your score.", 409);
    if (!(await profileOf(db, token, now)).name) await claimName(db, token, body.name, addr, now);
    // One official score per player, day, and program. A second post is ignored, so the first score stands.
    await db.prepare("INSERT OR IGNORE INTO scores(player_id,day,league,score,created_at) VALUES(?,?,?,?,?)").bind(token, today, league, state(run, league).total, now).run();
    return json({ board: await boardFor(db, token, today, league) });
  }
  return null;
}

// Developer-only leaderboard maintenance. Every destructive action needs a typed confirmation the server checks too.
const NUKE_PHRASE = "NUKE EVERYTHING";
async function leaderboardAdminApi(req: Request, db: D1Database, endpoint: string, body: Json, url: URL, today: string): Promise<Response | null> {
  if (endpoint === "leaderboard/admin" && req.method === "GET") {
    const day = url.searchParams.get("day") || today;
    if (!dateOK(day)) return fail("Choose a valid date.", 400);
    return json(await adminBoard(db, day));
  }
  if (endpoint === "leaderboard/admin/remove" && req.method === "POST") {
    const league = body.league ?? "all";
    if (!dateOK(body.day) || !isLeague(league) || typeof body.nameKey !== "string") return fail("Choose a valid entry.", 400);
    if (!await removeScore(db, body.day, league, body.nameKey)) return fail("That entry is already gone.", 404);
    return json(await adminBoard(db, body.day));
  }
  if (endpoint === "leaderboard/admin/clear-day" && req.method === "POST") {
    if (!dateOK(body.day) || body.confirm !== body.day) return fail("Type the date exactly to confirm.", 400);
    const removed = await clearDay(db, body.day);
    return json({ removed, ...await adminBoard(db, body.day) });
  }
  if (endpoint === "leaderboard/admin/nuke" && req.method === "POST") {
    if (body.confirm !== NUKE_PHRASE) return fail("Type " + NUKE_PHRASE + " exactly to confirm.", 400);
    return json({ ...await clearEverything(db), ...await adminBoard(db, today) });
  }
  return null;
}

async function bodyOf(req: Request): Promise<Json> {
  if (!req.headers.get("content-type")?.includes("application/json")) throw Error("Send JSON.");
  const raw = await req.text();
  if (raw.length > 160000) throw Error("This form is too large.");
  const body = JSON.parse(raw);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw Error("Invalid form.");
  return body;
}

// Developer check for endpoints that scripts can call: "Authorization: Bearer <passcode>" or a signed-in desk session.
// Never accept the passcode in the URL. A bad header is an error, never a quiet fall back to public access.
async function developerAccess(req: Request, env: PitEnv, url: URL): Promise<{ developer: boolean; denied?: Response }> {
  if (["passcode", "key", "token"].some(k => url.searchParams.has(k))) return { developer: false, denied: fail("Send the passcode in the Authorization header, not the URL.", 400) };
  const auth = req.headers.get("authorization");
  if (!auth) return { developer: await authorized(req, env.DB!) };
  const bearer = /^Bearer (.+)$/.exec(auth);
  if (!bearer) return { developer: false, denied: fail("Use Authorization: Bearer <passcode>.", 400) };
  const check = await checkPasscode(req, env, bearer[1]);
  return check.error ? { developer: false, denied: fail(check.error, check.status) } : { developer: true };
}

export async function api(req: Request, env: PitEnv): Promise<Response> {
  const url = new URL(req.url), endpoint = url.pathname.replace(/^\/api\//, ""), db = env.DB, today = dayOf();
  if (req.method === "POST" && req.headers.has("origin") && req.headers.get("origin") !== url.origin) return fail("Invalid request origin.", 403);
  if (endpoint === "today" && req.method === "GET") return json({ day: today });
  if (!db) return fail("The game database is temporarily unavailable.", 503);
  // Public: today's prompts and categories. Answer banks are added only for a developer.
  if (endpoint === "questions" && req.method === "GET") {
    const { developer: withAnswers, denied } = await developerAccess(req, env, url);
    if (denied) return denied;
    const deck = await deckFor(db, today, "all");
    return json({
      day: today,
      count: deck.length,
      questions: deck.map((q, slot) => ({
        slot, prompt: q.prompt, category: q.category,
        ...(withAnswers ? { answers: q.answersExplicit ? q.answers : expandAnswers(q).answers } : {})
      }))
    });
  }
  // Developer only and read-only. Reviewing a guess stays at the desk, in editor/reviews.
  if (endpoint === "rejected-answers" && req.method === "GET") {
    const { developer, denied } = await developerAccess(req, env, url);
    if (denied) return denied;
    if (!developer) return fail("Send the developer passcode to get rejected answers.", 403);
    const answers = await allRejections(db);
    return json({ count: answers.length, answers });
  }
  let body: Json = {};
  if (req.method === "POST") {
    try { body = await bodyOf(req); } catch { return fail("Check the submitted form.", 400); }
  }
  if (endpoint === "developer/login" && req.method === "POST") {
    const result = await signIn(req, env, body.passcode);
    return result.error ? fail(result.error, result.status) : json({ ok: true }, 200, { "set-cookie": result.cookie! });
  }
  if (endpoint === "developer/logout" && req.method === "POST") return json({ ok: true }, 200, { "set-cookie": await signOut(req, db) });
  if (endpoint === "access" && req.method === "GET") return json({ editor: await authorized(req, db), day: today });
  if (endpoint === "editor/reviews") {
    if (!await authorized(req, db)) return fail("Unlock the developer desk to review answers.", 403);
    return reviewApi(db, req.method, url, body);
  }
  if (endpoint === "editor/players" && req.method === "GET") {
    if (!await authorized(req,db)) return fail("Unlock the developer desk to view daily players.",403);
    const end = url.searchParams.get("end") || today;
    const days = Number(url.searchParams.get("days") ?? 7);
    if (!dateOK(end) || end < "2000-01-01" || end > today || ![7,30].includes(days)) {
      return fail("Choose a valid date and a 7 or 30 day range.",400);
    }
    return json(await activityReport(db,today,end,days));
  }
  const cookieToken = cookieValue(req, "pit_player"), token = /^[a-f0-9-]{36}$/.test(cookieToken) ? cookieToken : crypto.randomUUID();
  if (endpoint === "practice" && req.method === "POST") {
    const headers = {"set-cookie":cookie(req,"pit_player",token,31536000)};
    if (body.start===true || body.pass===true || (typeof body.answer==="string" && body.answer.trim() && body.answer.length<=120)) {
      await recordPlayer(db,today,token);
    }
    if (body.start===true) return json({ok:true},200,headers);
    const answers = playable(practice,await approvedFor(db,practice.prompt));
    if (body.pass === true) return json({answers},200,headers);
    const result = matchAnswer(answers,body.answer);
    if (!result.answer && !result.suggestions) await logRejection(db,practice,body.answer,today,-1);
    return json(result.answer ? {...result,answers} : result,200,headers);
  }
  if (endpoint === "editor" || endpoint === "editor/save") {
    if (!await authorized(req, db)) return fail("Enter the developer passcode to open the question desk.", 403);
    if (req.method === "GET" && endpoint === "editor") {
      const day = url.searchParams.get("day") || today;
      if (!dateOK(day)) return fail("Choose a valid date.", 400);
      const { results } = await db.prepare("SELECT * FROM questions WHERE day=? ORDER BY slot").bind(day).all<Json>();
      const slots = starter(day).map((base, slot) => {
        const r = results.find((x: Json) => x.slot === slot), draft: Question = r ? JSON.parse(r.draft) : base;
        return { slot, revision: r?.revision || 0, source: r?.published ? "Published" : "Starter", draft: draft.answersExplicit ? draft : expandAnswers(draft), hasDraft: !!r && r.draft !== r.published };
      });
      return json({ day, slots });
    }
    if (req.method === "POST" && endpoint === "editor/save") {
      const { day, slot, revision, publish } = body;
      if (!dateOK(day) || !Number.isInteger(slot) || slot < 0 || slot >= 5 || !Number.isInteger(revision) || revision < 0 || typeof publish !== "boolean") return fail("Invalid date, round or revision.", 400);
      if (publish && day < today) return fail("Choose today or a future date to publish.", 400);
      let draft: Question & { answersExplicit?: boolean };
      try {
        if (publish) draft = { ...validateBank(body.draft), answersExplicit: true };
        else {
          const q = body.draft;
          if (!q || typeof q.prompt !== "string" || q.prompt.length > 240 || !CATEGORIES.includes(q.category) || !Array.isArray(q.answers) || q.answers.length > MAX_ANSWERS || q.answers.some((a: Json) => !a || typeof a.name !== "string" || a.name.length > 100 || !Array.isArray(a.aliases) || a.aliases.some((s: unknown) => typeof s !== "string" || s.length > 100) || a.aliases.length > 30 || !Number.isInteger(a.tier) || a.tier < 0 || a.tier > 4)) throw Error("Check the answer names, aliases, and tiers.");
          draft = { prompt: q.prompt, category: q.category, answers: q.answers, answersExplicit: true };
        }
      } catch (e) { return fail((e as Error).message, 400); }
      const key = day + "|" + slot, value = JSON.stringify(draft);
      const update = revision === 0
        ? db.prepare("INSERT OR IGNORE INTO questions(key,day,slot,draft,published,revision) VALUES(?,?,?,?,?,1)").bind(key, day, slot, value, publish ? value : null)
        : db.prepare("UPDATE questions SET draft=?,published=CASE WHEN ?=1 THEN ? ELSE published END,revision=revision+1 WHERE key=? AND revision=?").bind(value, publish ? 1 : 0, value, key, revision);
      const result = await update.run();
      if (!result.meta.changes) return fail("Another tab changed this round. Reload the date before saving.", 409);
      return json({ revision: revision + 1, published: publish });
    }
    return fail("Unknown form action.", 405);
  }
  if (endpoint.startsWith("leaderboard/admin")) {
    if (!await authorized(req, db)) return fail("Enter the developer passcode to manage the leaderboards.", 403);
    return await leaderboardAdminApi(req, db, endpoint, body, url, today) ?? fail("Unknown leaderboard action.", 404);
  }
  try {
    const leaderboard = await leaderboardApi(req, db, endpoint, body, url, today);
    if (leaderboard) return leaderboard;
  } catch (error) {
    if (error instanceof PitError) return fail(error.message, error.status);
    throw error;
  }
  if (req.method !== "POST" || !["start", "answer"].includes(endpoint)) return fail("Unknown game action.", 404);
  const day = body.day ?? today;
  if (!dateOK(day) || day > today || dayDelta(today, day) > 30) return fail("Select a match from the last 30 days.", 400);
  const league = body.league ?? "all";
  if (!isLeague(league)) return fail("Choose a valid program.", 400);
  const officialKey = runKey(day, token, league);
  const replayId = body.replayId;
  if (replayId !== undefined) {
    if (!REPLAY_ENABLED) return fail("Replays are closed.", 403);
    if (typeof replayId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(replayId)) return fail("Invalid replay.", 400);
  }
  const key = replayId ? officialKey + "|replay|" + replayId : officialKey;
  const stored = await existingRun(db, key, day);
  let row: RunRow | null = stored;
  if (endpoint === "start") {
    if (!row) {
      let deck: string;
      if (replayId) {
        const official = await existingRun(db, officialKey, day);
        if (!official || state(official, league).current) return fail("Finish this match before replaying it.", 409);
        deck = official.deck;
      } else {
        deck = JSON.stringify(await deckFor(db, day, league));
      }
      const created = await db.prepare("INSERT OR IGNORE INTO runs(id,day,deck,results,version) VALUES(?,?,?,'[]',0)").bind(key, day, deck).run();
      if (created.meta.changes) await recordMatch(db,today,token,key,"start");
      row = await db.prepare("SELECT * FROM runs WHERE id=?").bind(key).first<RunRow>();
    }
    const current = await liveRun(db, row, league) as RunRow;
    if (current.deck !== row!.deck) {
      await db.prepare("UPDATE runs SET deck=? WHERE id=? AND version=? AND deck=?").bind(current.deck, key, row!.version, row!.deck).run();
    }
    const view = state(current, league);
    if (view.current) await recordPlayer(db,today,token);
    return json(view, 200, { "set-cookie": cookie(req, "pit_player", token, 31536000) });
  }
  if (!row) return fail("Open this match from the title screen.", 409);
  row = await liveRun(db, row, league) as RunRow;
  if (row.version !== body.version || !state(row, league).current) return json({ state: state(row, league), resumed: true });
  const deck: Question[] = JSON.parse(row.deck), results: Result[] = JSON.parse(row.results), q = deck[results.length];
  // If the prompt itself changed while on screen, show it before using the player's guess.
  const displayed = body.prompt ?? JSON.parse(stored!.deck)[results.length]?.prompt;
  if (displayed !== q.prompt) {
    if (typeof body.prompt !== "string") return fail("This question changed. Reopen the match to see the updated prompt.", 409);
    return json({ state: state(row, league), promptChanged: true });
  }
  const [reviews] = await Promise.all([approvedFor(db,q.prompt),recordPlayer(db,today,token)]);
  const { answer, suggestions } = body.pass === true ? {} : matchAnswer(playable(q,reviews), body.answer, true);
  if (suggestions) return json({ suggestions });
  if (!answer && body.pass !== true) {
    await logRejection(db,q,body.answer,day,results.length);
    return fail("That answer isn’t in this question’s bank. Try another answer or pass.", 422);
  }
  q.reviewed = reviews;
  row.deck = JSON.stringify(deck);
  results.push({ prompt: q.prompt, category: q.category, name: answer?.name ?? "Passed", tier: answer?.tier ?? -1, points: answer ? TIERS[answer.tier].points : 0 });
  const saved = await db.prepare("UPDATE runs SET deck=?,results=?,version=version+1 WHERE id=? AND version=?").bind(row.deck, JSON.stringify(results), key, row.version).run();
  if (saved.meta.changes && results.length === deck.length) await recordMatch(db,today,token,key,"finish");
  const next = await db.prepare("SELECT * FROM runs WHERE id=?").bind(key).first<RunRow>();
  return json({ state: state(next!, league) });
}
