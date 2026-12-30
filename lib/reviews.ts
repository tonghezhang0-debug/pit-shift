import { normalize, TIERS } from "./game.ts";
import { expandAnswers } from "./expanded-answers.ts";
import { matchAnswer } from "./match-answer.ts";
import { allQuestions } from "./league-decks.ts";
import { practice } from "./practice.ts";
import type { Answer, Question, ReviewRow, ReviewedAnswer } from "./types.ts";

export async function logRejection(db: D1Database, q: Question, guess: unknown, day: string, slot: number) {
  if (typeof guess !== "string" || guess.length > 120 || !guess.trim()) return;
  try {
    await db.prepare(`INSERT INTO answer_reviews(prompt,category,guess,last_seen,day,slot)
      VALUES (?,?,?,?,?,?) ON CONFLICT(prompt,guess) DO UPDATE SET
      attempts=attempts+1,last_seen=excluded.last_seen,day=excluded.day,slot=excluded.slot`)
      .bind(q.prompt, q.category, guess.trim(), Date.now(), day, slot).run();
  } catch {
    // A logging failure must never consume a round or prevent a retry.
    console.error("Could not record a rejected answer");
  }
}

// Every logged guess in every status, most attempted first.
export async function allRejections(db: D1Database) {
  return (await db.prepare(`SELECT id,prompt,category,guess,attempts,last_seen AS lastSeen,day,slot,status,canonical,tier
    FROM answer_reviews ORDER BY attempts DESC,last_seen DESC,id DESC`).all<Omit<ReviewRow,"last_seen"> & {lastSeen:number}>()).results;
}

export async function approvedFor(db: D1Database, prompt: string) {
  return (await db.prepare(`SELECT guess,canonical,tier FROM answer_reviews
    WHERE prompt=? AND status='approved' ORDER BY id`).bind(prompt).all<ReviewedAnswer>()).results;
}

// Published answers have priority. Store only the additions in completed rounds,
// so past scorecards survive moderation and replays can load current approvals.
export function playable(q: Question, reviews = q.reviewed ?? []): Answer[] {
  const base = expandAnswers(q).answers;
  if (!reviews.length) return base;
  const answers = base.map(a => ({...a, aliases: [...a.aliases]}));
  const names = new Map(answers.map(a => [normalize(a.name), a]));
  const taken = new Set(answers.flatMap(a => [a.name,...a.aliases].map(normalize)));
  for (const r of reviews) {
    const key = normalize(r.guess);
    if (r.canonical || taken.has(key)) continue;
    const answer = {name:r.guess, tier:r.tier, aliases:[]};
    answers.push(answer);
    names.set(key, answer);
    taken.add(key);
  }
  for (const r of reviews) {
    const key = normalize(r.guess);
    if (!r.canonical || taken.has(key)) continue;
    const target = names.get(normalize(r.canonical));
    if (target) { target.aliases.push(r.guess); taken.add(key); }
  }
  return answers;
}

const reply = (data: unknown, status=200) => Response.json(data,{status,headers:{"cache-control":"no-store"}});
const fail = (error:string, status=400) => reply({error},status);

async function sourceBank(db:D1Database, row:ReviewRow) {
  if (row.slot === -1) return practice;
  const saved = await db.prepare("SELECT published FROM questions WHERE day=? AND slot=?")
    .bind(row.day,row.slot).first<{published:string|null}>();
  if (saved?.published) {
    const q:Question = JSON.parse(saved.published);
    if (q.prompt === row.prompt) return q;
  }
  return allQuestions.find(q=>q.prompt === row.prompt);
}

export async function reviewApi(db:D1Database, method:string, url:URL, body:Record<string,unknown>) {
  const params = url.searchParams;
  if (method === "GET" && !params.has("id")) {
    const status = params.get("status") ?? "pending";
    if (!["pending","approved","dismissed"].includes(status)) return fail("Unknown queue.");
    const query = (params.get("q") ?? "").trim().slice(0,240);
    const page = Number(params.get("page") ?? "0");
    if (!Number.isSafeInteger(page) || page<0 || page>10000000) return fail("Invalid page.");
    const where = " WHERE status=? AND (?='' OR instr(lower(prompt||' '||guess||' '||category),lower(?))>0)";
    const order = params.get("sort")==="recent" ? "last_seen DESC,id DESC" : "attempts DESC,last_seen DESC,id DESC";
    const values = [status,query,query];
    const count = await db.prepare("SELECT count(*) AS n FROM answer_reviews"+where).bind(...values).first<{n:number}>();
    const total = count?.n ?? 0;
    const current = Math.min(page, Math.max(0,Math.ceil(total/20)-1));
    const rows = await db.prepare("SELECT id,category,prompt,guess,day,slot,attempts,last_seen,status,canonical,tier FROM answer_reviews"+where+" ORDER BY "+order+" LIMIT 20 OFFSET ?")
      .bind(...values,current*20).all<ReviewRow>();
    return reply({rows:rows.results,total,page:current});
  }
  const id = method==="GET" ? Number(params.get("id")) : body.id;
  if (typeof id!=="number" || !Number.isSafeInteger(id)) return fail("Invalid review.");
  const row = await db.prepare("SELECT * FROM answer_reviews WHERE id=?").bind(id).first<ReviewRow>();
  if (!row) return fail("Guess not found.",404);
  if (method==="GET") {
    const q = await sourceBank(db,row);
    return reply({answers:q ? playable(q,await approvedFor(db,row.prompt)).map(a=>a.name) : []});
  }
  if (method!=="POST") return fail("Unknown action.",405);
  const {action,canonical,tier} = body;
  if (typeof action!=="string" || !["approve","dismiss","restore"].includes(action)) return fail("Invalid action.");
  const conflict = () => fail("This guess has already been reviewed. Refresh the list.",409);
  if (body.status!==row.status || (action==="restore") === (row.status==="pending")) return conflict();
  let name:string|null=null, scoreTier:number|null=null, key:string|null=null;
  if (action==="approve") {
    const q = await sourceBank(db,row);
    if (!q) return fail("The original prompt is no longer active. Restore it in the editor first.",409);
    const answers = playable(q,await approvedFor(db,row.prompt));
    key = normalize(row.guess);
    if (!key) return fail("An answer must contain letters or numbers.");
    if (matchAnswer(answers,row.guess,true).answer) return fail("This guess is already accepted. You can dismiss it.",409);
    if (canonical != null) {
      const target = answers.find(a=>a.name===canonical);
      if (!target) return fail("Choose a current answer from this prompt.");
      name = target.name;
      scoreTier = target.tier;
    } else {
      if (typeof tier!=="number" || !Number.isInteger(tier) || !TIERS[tier]) return fail("Choose a score.");
      scoreTier = tier;
    }
  }
  if (row.status==="approved" && !row.canonical) {
    const linked = await db.prepare("SELECT id FROM answer_reviews WHERE prompt=? AND canonical=? AND status='approved' LIMIT 1")
      .bind(row.prompt,row.guess).first();
    if (linked) return fail("Restore the aliases linked to this answer first.",409);
  }
  const status = action==="approve" ? "approved" : action==="dismiss" ? "dismissed" : "pending";
  const update = await db.prepare(`UPDATE OR IGNORE answer_reviews SET status=?,canonical=?,tier=?,approved_key=?
    WHERE id=? AND status=?`).bind(status,name,scoreTier,key,id,row.status).run();
  return update.meta.changes ? reply({ok:true}) : conflict();
}
