import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { api } from "../lib/api.ts";
import { REPLAY_ENABLED, validateBank, dayOf, normalize } from "../lib/game.ts";
import {formatCountdown,nextPacificMidnight} from "../lib/daily-time.ts";
import { matchAnswer } from "../lib/match-answer.ts";
import { parseAnswerBoxes,formatAnswerBoxes } from "../lib/bulk-answers.ts";
import { seed,starter } from "../lib/seed.ts";
import { expandAnswers } from "../lib/expanded-answers.ts";
import { allQuestions, fllTopics, ftcTopics, leagueDeck, poolFor, topicOf } from "../lib/league-decks.ts";
import { programQuestions } from "../lib/program-questions.ts";
import { regionalQuestions } from "../lib/regional-questions.ts";
import type { Question } from "../lib/types.ts";
import { FINISH, locateRobot, venues } from "../lib/circuit.ts";

// Removing intermediate fields must preserve a continuous, forward-only journey.
assert.deepEqual(venues.map(venue => venue.id), ["fll", "ftc", "einstein"]);
for (const venue of venues) assert(fs.existsSync(`public/circuit/${venue.id}.webp`));
assert.deepEqual(locateRobot(-100), locateRobot(0));
assert.deepEqual(locateRobot(FINISH + 100), locateRobot(FINISH));
for (const [index, venue] of venues.entries()) {
  assert.equal(locateRobot(venue.start).index, index);
  if (index) {
    const before = locateRobot(venue.start - 0.001);
    const after = locateRobot(venue.start);
    assert.equal(before.index, index - 1);
    assert(Math.abs(after.x - before.x) < 0.001, "The camera must not jump between fields.");
  }
}
for (let meters = 1; meters <= FINISH; meters++) {
  assert(locateRobot(meters).x > locateRobot(meters - 1).x);
}

assert.equal(nextPacificMidnight(new Date("2026-03-08T08:00:00Z")),Date.parse("2026-03-09T07:00:00Z"));
assert.equal(nextPacificMidnight(new Date("2026-11-01T07:00:00Z")),Date.parse("2026-11-02T08:00:00Z"));
assert.equal(formatCountdown(3661000),"01:01:01");
for (const q of seed) validateBank(q);
assert(seed.length>=200);
assert.equal(new Set(seed.map(q=>q.prompt)).size,seed.length);
assert(seed.every(q=>q.answers.length>=10&&q.answers.length<=250));
const cycle=Array.from({length:seed.length},(_,n)=>starter(new Date(Date.parse("2026-11-21")+Math.floor(n/5)*86400000).toISOString().slice(0,10))[n%5].prompt);
assert.equal(new Set(cycle).size,seed.length,"A full rotation should visit each question once before repeating.");
// Program matches: valid banks, full rotations, and no match that asks one topic twice.
for (const { question } of [...programQuestions, ...regionalQuestions]) {
  validateBank(question);
  validateBank(expandAnswers(question));
}
assert.equal(new Set(allQuestions.map(q => q.prompt)).size, allQuestions.length, "Every prompt must be unique.");
const seedTopics = new Set(seed.map(topicOf));
for (const topic of [...ftcTopics, ...fllTopics]) assert(seedTopics.has(topic), "Unknown topic: " + topic);
const dayAfter = (n: number) => new Date(Date.parse("2026-11-21") + n * 86400000).toISOString().slice(0, 10);
for (const program of ["frc", "ftc", "fll"] as const) {
  const pool = poolFor(program), visited = new Set<string>();
  assert(pool.length >= 50, program + " needs at least ten days of questions.");
  for (let n = 0; n < pool.length; n++) {
    const deck = leagueDeck(program, dayAfter(n));
    assert.equal(new Set(deck.map(topicOf)).size, 5, program + " " + dayAfter(n));
    for (const q of deck) visited.add(q.prompt);
  }
  assert.equal(visited.size, pool.length, program + " should visit every question.");
  assert.equal(leagueDeck(program, "2026-01-01").length, 5, "Dates before the first match still work.");
}
for (const q of poolFor("ftc")) assert(!/\bFRC\b|FLL Challenge theme|LEGO League Challenge season/.test(q.prompt), q.prompt);
for (const q of poolFor("fll")) assert(!/\bFRC\b|\bFTC\b|Tech Challenge|Robotics Competition/.test(q.prompt), q.prompt);
for (const q of poolFor("frc")) assert(!/\bFTC\b|\bFLL\b|Tech Challenge/.test(q.prompt), q.prompt);
assert.deepEqual(leagueDeck("all", dayAfter(9)), starter(dayAfter(9)), "The mixed match keeps its original rotation.");

// Regional questions accept local events, cities, and teams from every part of the world.
{
  const bank = (text: string) => {
    const q = allQuestions.find(item => item.prompt.includes(text));
    assert(q, text);
    return (guess: string) => matchAnswer(expandAnswers(q).answers, guess, true).answer?.name;
  };
  const check = (text: string, accepted: [string, string][], rejected: string[]) => {
    const find = bank(text);
    for (const [guess, name] of accepted) assert.equal(find(guess), name, text + " → " + guess);
    for (const guess of rejected) assert.equal(find(guess), undefined, text + " → " + guess);
  };
  check("regional event, past or present", [["SVR","Silicon Valley Regional"],["Saint Louis","St. Louis Regional"],["10,000 Lakes","Minnesota 10,000 Lakes Regional"],["Haliç","Haliç Regional"],["regional monterrey","Monterrey Regional"]], ["Nanjing Regional","Paris Regional"]);
  check("regional held outside", [["ISTANBUL REGIONAL","Istanbul Regional"],["İstanbul","Istanbul Regional"],["Baskent","Başkent Regional"],["Southern Cross","Southern Cross Regional"],["Regional Laguna","Laguna Regional"],["Sao Paulo","São Paulo Regional"],["Shanghai Regional","Shanghai Regional"],["New Taipei City","New Taipei City Regional"],["Israel","Israel Regional"],["Montréal","Festival de Robotique Regional"],["Canadian Pacific","Canadian Pacific Regional"]], ["Hawaii","Silicon Valley"]);
  check("Name a city that has hosted", [["Houston Texas","Houston, TX"],["NYC","New York, NY"],["Torreon","Torreón, Mexico"],["Mississauga Ontario","Mississauga, ON"],["Ankara Turkey","Ankara, Türkiye"],["Hadera","Hadera, Israel"],["Sydney","Sydney, Australia"]], ["Atlantis"]);
  check("city outside the United States", [["Toronto","Toronto, ON"],["Brasilia","Brasília, Brazil"]], ["Houston"]);
  check("from Canada", [["1114","1114 Simbotics"],["Simbotics","1114 Simbotics"]], ["254","6989"]);
  check("from Latin America", [["1156","1156 Under Control"],["LamBot","3478 PrepaTec - LamBot"]], ["PrepaTec","1114"]);
  check("Asia-Pacific", [["FRC 3132","3132 Thunder Down Under"],["Barker Redbacks","4613 Barker Redbacks"]], ["6989"]);
  check("Europe, the Middle East or Africa", [["6989","6989 KAISER"],["Kaiser","6989 KAISER"],["frc6989","6989 KAISER"],["FRC Team #6989","6989 KAISER"],["Kaiser 6989","6989 KAISER"],["team kaiser","6989 KAISER"],["Orbit","1690 Orbit"]], ["254","1114","69"]);
  check("Name a country where", [["Türkiye","Turkey"],["Brasil","Brazil"],["Deutschland","Germany"],["Kosovo","Kosovo"],["Libya","Libya"]], ["Atlantis"]);
  check("Name a place represented by an FRC district", [["PNW","Pacific Northwest"],["Chesapeake","FIRST Chesapeake"],["FIM","FIRST in Michigan"]], ["Florida"]);
  // Saved matches hold each question, so they must not hold a whole team list.
  for (const { question } of regionalQuestions) assert(question.answers.length <= 15, question.prompt);
}
// Include every wording in the audit, including ones that only gained aliases
// because the valid answers are a fixed roster, not an open category.
let answerCount = 0, spellingCount = 0, largeBanks = 0;
for (const q of seed) {
  const expanded = expandAnswers(q);
  validateBank(expanded);
  assert.deepEqual(expandAnswers(expanded), expanded, q.prompt);
  assert.equal(expandAnswers({ ...q, answersExplicit: true }).answers, q.answers);
  const count = expanded.answers.reduce((n, a) => n + 1 + a.aliases.length, 0);
  assert(count > q.answers.reduce((n, a) => n + 1 + a.aliases.length, 0), q.prompt);
  for (const [i, a] of q.answers.entries()) {
    assert.equal(expanded.answers[i].name, a.name);
    assert.equal(expanded.answers[i].tier, a.tier);
  }
  answerCount += expanded.answers.length;
  spellingCount += count;
  if (expanded.answers.length >= 500) largeBanks++;
}
console.log("Brownout coverage", { prompts: seed.length, answerCount, spellingCount, largeBanks });
const accepts = (prompt: string, guess: string) => {
  const question = seed.find(q => q.prompt === prompt);
  assert(question, prompt);
  return matchAnswer(expandAnswers(question).answers, guess, true).answer;
};
for (const [prompt, guess] of [
  ["Name a drill bit or driver bit you could use in a robotics workshop.","T30 bit"], ["Name a type of bearing.","the 608ZZ"],
  ["Name a type of 3D printer filament.","PLA-CF"], ["Name a type of gear.","helical"], ["Name a common CAD sketch constraint.","tangent constraint"],
  ["Name a common part in a robot drivetrain.","swerve modules"], ["Name a type of robot wheel.","mechanum"], ["Name a kind of motor used in robotics.","Kraken X60"],
  ["Name a motor technology a team could choose for a mechanism.","REV NEO 550"], ["Name a pre-match robot check.","check the battery"], ["Name a quick inspection before an FRC match.","checking bumpers"],
  ["Name an FRC game from 2015 through 2026.","FIRST Steamworks"], ["Name a FIRST Tech Challenge game from 2015–16 through 2024–25.","FTC Rover Ruckus"], ["Name a FIRST LEGO League Challenge season title.","Food Factor"],
  ["Name a team number connected to a 2026 Championship FIRST Leadership Award recipient.","FRC Team 10553"], ["Name a team number on the 2026 Einstein winning or finalist alliances, or the Impact Award slate.","Robo Vikes"], ["Name a fastener a robot team might stock.","M4x20 bolt"],
  ["Name a tool a pit crew might keep in its toolbox.","10mm socket"], ["Name an item a pit crew should pack for competition.","spare motor controllers"], ["Name a place represented by an FRC district in 2026.","Oregon"],
  ["Name something a team might tune on a shooter.","feedforward"], ["Name a process for joining two pieces of metal.","using TIG"], ["Name a hand tool used to assemble a robot.","an Allen wrench"],
]) assert(accepts(prompt, guess), guess);
for (const [prompt, guess] of [
  ["Name a FIRST Tech Challenge game from 2015–16 through 2024–25.","Decode"], ["Name a FIRST LEGO League Challenge season from 2015–16 through 2024–25.","Unequaled"], ["Name an FRC game from 2015 through 2026.","Aerial Assist"], ["Name an FTC game from 2015 through 2026.","Submerged"],
  ["Name an FRC game from 2015 through 2026.","2024 Reefscape"], ["Name a team number on the 2026 Einstein winning or finalist alliances, or the Impact Award slate.","Team 254"], ["Name a team number connected to a 2026 Championship FIRST Leadership Award recipient.","Team 10554"],
  ["Name an official 2026 FRC district or district region.","FIRST New York"], ["Name a type of bearing.","bearing"], ["Name a type of bearing.","banana bearing"],
  ["Name a part in a robot electrical system.","pizza"], ["Name a type of gear.","not a gear"], ["Name something a team might tune on a shooter.","washer"], ["Name something a team might crimp onto a wire.","HDMI"]
]) assert.equal(accepts(prompt, guess), undefined, guess);
assert.equal(accepts("Name a type of bearing.", "ball bearings")?.tier, 0);
assert.equal(accepts("Name a type of bearing.", "a jewel bearing")?.tier, 4);

// Compare both directions across all current scrimmage prompts, including an
// outreach bank where the full phrase belongs to an alias of another name.
const activityPrompts = seed.filter(q => expandAnswers(q).answers.some(a =>
  [a.name, ...a.aliases].some(s => /^(hosting a )?scrimmage$/i.test(s))));
assert(activityPrompts.length >= 6);
for (const q of activityPrompts) {
  const expected = accepts(q.prompt, "hosting a scrimmage");
  assert(expected, q.prompt);
  for (const guess of ["scrimmage","a scrimmage","host a scrimmage","organising the scrimmage","running scrimmages","I'd say a scrimmage"]) {
    assert.deepEqual(accepts(q.prompt, guess), expected, q.prompt + " " + guess);
  }
}
const activities = [
  { name: "Mentoring an FLL team", tier: 2, aliases: [] },
  { name: "Starting an FLL team", tier: 3, aliases: [] },
  { name: "Wear a face shield", tier: 1, aliases: [] },
  { name: "Inspect damaged tools", tier: 1, aliases: [] },
  { name: "Tournament", tier: 0, aliases: [] },
];
for (const [index, guess] of ["mentor an FLL team","founding an FLL team","face shield","damaged tools","host a tournament"].entries()) {
  assert.equal(matchAnswer(activities,guess,true).answer,activities[index],guess);
}
assert.deepEqual(matchAnswer(activities,"FLL team",true).suggestions, activities.slice(0,2).map(a=>a.name));
assert.equal(matchAnswer([...activities,{name:"FLL team", tier:4, aliases:[]}],"FLL team",true).answer?.tier,4);
for (const guess of ["team", "tools", "not wearing a face shield", "hosting a face shield", "a tournament winner"]) {
  assert(!matchAnswer(activities,guess,true).answer,guess);
}
assert.equal(accepts("Name a type of bearing.","hosting a jewel bearing"),undefined);
const broad=seed.slice(5,10);
for(const q of broad){
  const expanded=expandAnswers(q);
  assert(new Set(expanded.answers.flatMap(a=>[a.name,...a.aliases]).map(s=>s.toLowerCase().replace(/[^a-z0-9]/g,""))).size>=100,q.prompt);
  assert.deepEqual(expandAnswers(expanded),expanded,"Supplemental answers must not multiply when a round reloads.");
}
const customBroad={...broad[2],answers:[{name:"Signal light",aliases:["custom lamp"],tier:4}]};
assert.equal(matchAnswer(expandAnswers(customBroad).answers,"custom lamp").answer!.tier,4);
assert.equal(matchAnswer(expandAnswers(customBroad).answers,"LED").answer!.name,"LED");
const matchCases: [Question,string,string][]=[
  [broad[0],"acme lead screw","Acme screw"],
  [broad[1],"toe hold down clamp","Toe clamp"],
  [broad[2],"robot signal light","Signal light"],
  [broad[3],"deep groove ball bearing","Ball bearing"],
  [broad[4],"depth gage","Depth gauge"],
];
for(const [question,guess,expected] of matchCases){
 const result=matchAnswer(expandAnswers(question).answers,guess);
 assert.equal(result.answer?.name??result.suggestions?.[0],expected);
}
const rawBits="phillipsbit,phillips,star,starbit,impact,impactbit";
const pasted=parseAnswerBoxes([rawBits,"","", "",""]);
assert.deepEqual(pasted.map(a=>a.name),rawBits.split(","));
for(const name of rawBits.split(","))assert.equal(matchAnswer(pasted,name).answer!.tier,0);
for(const q of seed){
  const rebuilt=validateBank({...q,answers:parseAnswerBoxes(formatAnswerBoxes(q.answers))});
  assert.deepEqual(rebuilt,validateBank(q));
}
const special=[{name:"Part, one",aliases:["size|A","tool\\part"],tier:0}];
assert.deepEqual(parseAnswerBoxes(formatAnswerBoxes(special)),special);
assert.equal(parseAnswerBoxes(["Torx bit | star bit | star,STARBIT,torxbit\nimpact,impact","","","",""] ).length,2);
assert.throws(()=>validateBank({...seed[0],answers:parseAnswerBoxes(["starbit","star bit","","",""])}),/rarity/);
const typoBank=[{name:"Phillips bit",aliases:["crosshead driver"],tier:1},{name:"Torx bit",aliases:[],tier:3},{name:"PH2",aliases:[],tier:0}];
for(const guess of ["phillps bit","phillpis bit","phllps bit","phxllyps bix","bit phillips","crosshed driver"])
  assert.deepEqual(matchAnswer(typoBank,guess),{suggestions:["Phillips bit"]},guess);
assert.equal(matchAnswer(typoBank,"PHILLIPSBIT").answer!.name,"Phillips bit");
assert.deepEqual(matchAnswer(typoBank,"PH1"),{});
assert.deepEqual(matchAnswer(typoBank,"wrench"),{});
assert.deepEqual(matchAnswer([{name:"gear",aliases:[],tier:0},{name:"rear",aliases:[],tier:0}],"bear").suggestions,["gear","rear"]);
const lightBank=[{name:"Signal light",aliases:[],tier:2},{name:"Light",aliases:[],tier:0}];
assert.deepEqual(matchAnswer(lightBank,"robot signal light"),{suggestions:["Signal light"]});
assert.deepEqual(matchAnswer(lightBank,"the robot signal light"),{suggestions:["Signal light"]});
assert.deepEqual(matchAnswer(lightBank,"robot signl light"),{suggestions:["Signal light"]});
assert.deepEqual(matchAnswer(lightBank,"signal light robot"),{suggestions:["Signal light"]});
assert.deepEqual(matchAnswer(lightBank,"robot warning light"),{});
assert.deepEqual(matchAnswer(lightBank,"robot light"),{});
assert.deepEqual(matchAnswer([{name:"Ball bearing",aliases:[],tier:1}],"robot ball bearing"),{suggestions:["Ball bearing"]});
// Place and team names must match with or without their local letters.
for(const [typed,plain] of [["Şanlıurfa","Sanliurfa"],["ıstanbul","Istanbul"],["İSTANBUL","istanbul"],["Łódź","Lodz"],["Tromsø","Tromso"],["São Paulo","Sao Paulo"],["Gießen","Giessen"]]){
  assert.equal(normalize(typed),normalize(plain),typed);
  assert.equal(matchAnswer([{name:plain,aliases:[],tier:2}],typed).answer?.name,plain,typed);
}
// Scores posted before programs existed must stay on the mixed leaderboard.
const migrated: any=new DatabaseSync(":memory:");
for(const f of fs.readdirSync("drizzle").filter(x=>x.endsWith(".sql")).sort()){
  if(f.startsWith("0006"))migrated.exec("INSERT INTO scores(player_id,day,score,created_at) VALUES('old','2026-12-28',135,7),('older','2026-12-27',60,3)");
  migrated.exec(fs.readFileSync("drizzle/"+f,"utf8"));
}
assert.deepEqual(migrated.prepare("SELECT player_id,day,league,score,created_at FROM scores ORDER BY day DESC").all().map((r: any)=>Object.values(r)),
  [["old","2026-12-28","all",135,7],["older","2026-12-27","all",60,3]]);
const sqlite: any=new DatabaseSync(":memory:");
for(const f of fs.readdirSync("drizzle").filter(x=>x.endsWith(".sql")).sort())sqlite.exec(fs.readFileSync("drizzle/"+f,"utf8"));
const DB={prepare(sql: string){const s=sqlite.prepare(sql);const bind=(...p: any[])=>({first:async()=>s.get(...p),all:async()=>({results:s.all(...p)}),run:async()=>({meta:{changes:s.run(...p).changes}})});return {bind,...bind()}},async batch(statements: any[]){return Promise.all(statements.map((s: any)=>s.run()))}};
const env={DB: DB as any,PIT_DEVELOPER_PASSCODE:crypto.randomUUID()};
const jar=new Map<string,string>();
async function call(p: string,body?: any,other: Map<string,string>=jar): Promise<[number,any]>{const headers={"content-type":"application/json",cookie:[...other].map(([k,v])=>k+"="+v).join("; ")};const r=await api(new Request("https://example.invalid/api/"+p,{method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined}),env);const pair=r.headers.get("set-cookie")?.split(";")[0];if(pair){const split=pair.indexOf("=");other.set(pair.slice(0,split),pair.slice(split+1))}return [r.status,await r.json()]}
const today=dayOf(),tomorrow=new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
const draft={prompt:"Name a test robot.",category:"Pit crew",answers:[{name:"Rover",aliases:["rover bot"],tier:2},{name:"Scout",aliases:[],tier:1}]};
await call("today");assert.equal(sqlite.prepare("select count(*) n from runs").get().n,0);
assert.equal((await call("editor?day="+today))[0],403);
assert.equal((await call("editor/save",{day:today,slot:0,revision:0,publish:true,draft}))[0],403);
assert.equal((await call("developer/login",{passcode:"wrong"}))[0],403);
assert.equal((await call("developer/login",{passcode:env.PIT_DEVELOPER_PASSCODE}))[0],200);
// Count actual play separately from the puzzle date, without exposing device IDs.
const playerReport="editor/players";
const firstBrowser=new Map<string,string>(), secondBrowser=new Map<string,string>();
const reportYesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
assert.equal((await call(playerReport,undefined,firstBrowser))[0],403);
assert.equal((await call(playerReport+"?days=120"))[0],400);
assert.equal((await call(playerReport+"?end="+tomorrow))[0],400);
assert.equal((await call(playerReport))[1].rows[0].players,0);
await call("practice",{start:true},firstBrowser);
await call("practice",{answer:"wrench"},firstBrowser);
await call("start",{day:reportYesterday},firstBrowser);
await call("start",{day:reportYesterday},firstBrowser);
for(let v=0;v<5;v++)await call("answer",{day:reportYesterday,version:v,pass:true},firstBrowser);
assert.equal((await call("start",{day:reportYesterday,replayId:crypto.randomUUID()},firstBrowser))[0],200);
await call("start",{day:today},secondBrowser);
const activity=(await call(playerReport))[1];
assert.equal(activity.rows.length,7);
assert.deepEqual(activity.rows[0],{day:today,players:2,puzzlePlayers:1,puzzleFinished:0,puzzleRate:0,started:2,finished:1,converted:1,rate:50});
assert.deepEqual(activity.rows[1],{day:reportYesterday,players:null,puzzlePlayers:1,puzzleFinished:1,puzzleRate:100,started:null,finished:null,converted:null,rate:null});
assert.equal(activity.rows[2].puzzleRate,null);
assert.equal(sqlite.prepare("SELECT count(*) n FROM match_activity").get().n,3,"Practice and reopens must not create starts.");
await call("practice",{start:true},new Map());
const practiceOnly=(await call(playerReport))[1].rows[0];
assert.equal(practiceOnly.players,3);
assert.equal(practiceOnly.started,2);
assert.equal(practiceOnly.rate,50);
assert(!JSON.stringify(activity).includes(firstBrowser.get("pit_player")!));
assert.equal(sqlite.prepare("SELECT count(*) n FROM daily_players").get().n,3);
assert.equal((await call(playerReport+"?days=30&end="+reportYesterday))[1].rows.length,30);
const priorDay=new Date(Date.parse(today)-2*86400000).toISOString().slice(0,10);
const {recordPlayer}=await import("../lib/daily-players.ts");
await recordPlayer(env.DB,priorDay,firstBrowser.get("pit_player")!);
const priorActivity=(await call(playerReport))[1];
assert.equal(priorActivity.rows[2].players,1);
assert.equal(priorActivity.rows[1].players,0);
assert.equal(priorActivity.rows[0].players,3);
assert.equal(sqlite.prepare("SELECT count(distinct player) n FROM daily_players").get().n,4);
const {recordMatch}=await import("../lib/daily-players.ts");
await recordMatch(env.DB,priorDay,"overnight","overnight-match","start");
await recordMatch(env.DB,reportYesterday,"overnight","overnight-match","finish");
await recordMatch(env.DB,today,"overnight","overnight-match","finish");
await recordMatch(env.DB,priorDay,"other","unfinished","start");
await recordMatch(env.DB,priorDay,"third","another-unfinished","start");
const crossing=(await call(playerReport))[1].rows;
assert.equal(crossing[2].rate,33.3);
assert.equal(crossing[2].finished,0);
assert.equal(crossing[1].finished,1);
assert.equal(crossing[1].started,0);
assert.equal(crossing[1].rate,null);
assert.equal(crossing[0].finished,1);
console.log("Verified historical puzzle finishes, distinct starters, overnight completions and zero denominators.");
console.log("Verified developer-only daily counts, browser deduplication, practice, archives and replays.");

assert.equal((await call("editor?day="+tomorrow))[1].slots.length,5);
const broadDay=Array.from({length:50},(_,n)=>new Date(Date.parse(today)+(n+1)*86400000).toISOString().slice(0,10)).find(day=>starter(day).some(q=>q.prompt===seed[5].prompt));
const broadSlot=(await call("editor?day="+broadDay))[1].slots.find((s: any)=>s.draft.prompt===seed[5].prompt);
assert(broadSlot.draft.answers.reduce((n: number,a: any)=>n+1+a.aliases.length,0)>=100,"The desk should show effective answers on starter rounds.");
const scheduled={day:tomorrow,slot:4,draft,revision:0,publish:false};
assert.equal((await call("editor/save",scheduled))[0],200);
assert.equal((await call("editor/save",{...scheduled,revision:1,publish:true}))[0],200);
assert.equal((await call("editor/save",{...scheduled,revision:1}))[0],409);
assert.equal((await call("start",{day:tomorrow}))[0],400);
assert.equal((await call("editor/save",{day:today,slot:0,draft:seed[0],revision:0,publish:true}))[0],200);
{
  // Public callers get prompts only; answers need the passcode in the Authorization header or a desk session.
  const questions=async(query="",headers: Record<string,string>={}): Promise<[number,any]>=>{const r=await api(new Request("https://example.invalid/api/questions"+query,{headers}),env);return [r.status,await r.json()];};
  const [status,body]=await questions();assert.equal(status,200);assert.equal(body.day,today);assert.equal(body.count,5);assert.equal(body.questions.length,5);assert.equal(body.questions[0].prompt,seed[0].prompt);assert.deepEqual(Object.keys(body.questions[0]).sort(),["category","prompt","slot"]);const text=JSON.stringify(body);assert(!text.includes("answers")&&!text.includes("aliases")&&!text.includes("Phillips"));
  const [okStatus,full]=await questions("",{authorization:"Bearer "+env.PIT_DEVELOPER_PASSCODE});assert.equal(okStatus,200);assert.equal(full.questions.length,5);assert(full.questions.every((q: any)=>Array.isArray(q.answers)&&q.answers.length>0));assert(full.questions[0].answers.some((a: any)=>a.name.includes("Phillips")));
  assert.equal((await questions("",{authorization:"Bearer wrong"}))[0],403);
  assert.equal((await questions("",{authorization:"Basic "+env.PIT_DEVELOPER_PASSCODE}))[0],400);
  assert.equal((await questions("?passcode="+env.PIT_DEVELOPER_PASSCODE))[0],400);
  const [,session]=await call("questions");assert(session.questions.every((q: any)=>Array.isArray(q.answers)),"A signed-in desk session also sees answers.");
}
const [,start]=await call("start",{day:today});assert.equal(start.count,5);assert(!JSON.stringify(start).includes("Phillips"));
assert.equal((await call("answer",{day:today,version:0,answer:"banana"}))[0],422);

// A rejected spelling belongs only to the server's active prompt. Multiple
// attempts are grouped, and approvals must work without restarting the match.
const reviewPath="editor/reviews";
const anonymousReview=new Map<string,string>();
assert.equal((await call(reviewPath,undefined,anonymousReview))[0],403);
assert.equal((await call(reviewPath,{action:"approve",id:1},anonymousReview))[0],403);
const reviewJar=new Map<string,string>();
await call("start",{day:today},reviewJar);
for(let i=0;i<2;i++)assert.equal((await call("answer",{day:today,version:0,answer:"  banana "},reviewJar))[0],422);
const found=(await call(reviewPath+"?q=banana"))[1];
assert.equal(found.total,1);
const review=found.rows[0];
assert.equal(review.prompt,seed[0].prompt);
assert.equal(review.guess,"banana");
assert.equal(review.attempts,3);
assert(!JSON.stringify(found).includes(reviewJar.get("pit_player")!));
const approval={id:review.id,status:"pending",action:"approve",tier:3};
assert.equal((await call(reviewPath,{...approval,tier:6}))[0],400);
assert.equal((await call(reviewPath,{...approval,canonical:"invented name"}))[0],400);
assert.equal((await call(reviewPath,approval))[0],200);
assert.equal((await call(reviewPath,approval))[0],409);
assert.equal((await call(reviewPath+"?q=banana"))[1].total,0);
assert.equal((await call(reviewPath+"?status=approved"))[1].total,1);
const reviewScore=(await call("answer",{day:today,version:0,answer:"banana"},reviewJar))[1].state;
assert.equal(reviewScore.total,75);
assert.equal(reviewScore.results[0].answers,undefined);
assert.equal((await call("answer",{day:today,version:1,answer:"banana"},reviewJar))[0],422);
assert.equal((await call(reviewPath,{id:review.id,status:"approved",action:"restore"}))[0],200);
for(let version=1;version<5;version++)await call("answer",{day:today,version,pass:true},reviewJar);
const frozen=(await call("start",{day:today},reviewJar))[1];
assert(frozen.results[0].answers.some((a:{name:string;tier:number})=>a.name==="banana"&&a.tier===3));
assert.equal((await call("answer",{day:today,version:0,answer:"banana"}))[0],422);
assert.equal((await call(reviewPath,{id:review.id,status:"pending",action:"dismiss"}))[0],200);
assert.equal((await call(reviewPath+"?status=dismissed"))[1].total,1);
assert.equal((await call(reviewPath,{id:review.id,status:"dismissed",action:"restore"}))[0],200);
assert.equal((await call("answer",{day:today,version:0,answer:"special cross tool"}))[0],422);
const aliasReview=(await call(reviewPath+"?q=special%20cross"))[1].rows[0];
assert((await call(reviewPath+"?id="+aliasReview.id))[1].answers.includes("Phillips bit"));
assert.equal((await call(reviewPath,{id:aliasReview.id,status:"pending",action:"approve",canonical:"Phillips bit"}))[0],200);
const aliasJar=new Map<string,string>();
await call("start",{day:today},aliasJar);
const aliasScore=(await call("answer",{day:today,version:0,answer:"special cross tool"},aliasJar))[1].state;
assert.equal(aliasScore.results[0].name,"Phillips bit");
assert.equal(aliasScore.total,10);
await call("practice",{answer:"robot banana"});
const practiceReview=(await call(reviewPath+"?q=robot%20banana"))[1].rows[0];
assert.equal(practiceReview.slot,-1);
assert.equal((await call(reviewPath,{...approval,id:practiceReview.id}))[0],200);
assert.equal((await call("practice",{answer:"robot banana"}))[1].answer.tier,3);
const beforeSkip=(await call(reviewPath))[1].total;
await call("practice",{pass:true,answer:"skip this"});
await call("practice",{answer:" "});
await call("answer",{day:today,version:0,answer:"phillps bit"});
assert.equal((await call(reviewPath))[1].total,beforeSkip);
{
  // The read-only list has every status in one reply, with the same passcode rules as the questions API.
  const rejected=async(query="",headers: Record<string,string>={},method="GET"): Promise<[number,any]>=>{const r=await api(new Request("https://example.invalid/api/rejected-answers"+query,{method,headers,body:method==="POST"?"{}":undefined}),env);return [r.status,await r.json()];};
  const bearer={authorization:"Bearer "+env.PIT_DEVELOPER_PASSCODE};
  const [denied,nothing]=await rejected();assert.equal(denied,403);assert.deepEqual(Object.keys(nothing),["error"]);
  assert.equal((await rejected("",{authorization:"Bearer wrong"}))[0],403);
  assert.equal((await rejected("",{authorization:"Basic "+env.PIT_DEVELOPER_PASSCODE}))[0],400);
  assert.equal((await rejected("?passcode="+env.PIT_DEVELOPER_PASSCODE,bearer))[0],400);
  assert.equal((await rejected("",{...bearer,"content-type":"application/json"},"POST"))[0],404);
  const insert=sqlite.prepare("INSERT INTO answer_reviews(prompt,category,guess,last_seen,day,slot,status) VALUES('List test','Pit crew',?,1,?,0,?)");
  for(let i=0;i<25;i++)insert.run("list guess "+i,today,i?"pending":"dismissed");
  const [ok,list]=await rejected("",bearer);
  assert.equal(ok,200);
  assert.equal(list.count,sqlite.prepare("SELECT count(*) n FROM answer_reviews").get().n);
  assert.equal(list.answers.length,list.count);assert(list.count>20,"The list is not paged.");
  assert.deepEqual([...new Set(list.answers.map((a: any)=>a.status))].sort(),["approved","dismissed","pending"]);
  assert.deepEqual(Object.keys(list.answers[0]).sort(),["attempts","canonical","category","day","guess","id","lastSeen","prompt","slot","status","tier"]);
  assert(list.answers.every((a: any,i: number)=>!i||list.answers[i-1].attempts>=a.attempts));
  assert.equal(list.answers.find((a: any)=>a.guess==="special cross tool").canonical,"Phillips bit");
  assert.deepEqual((await call("rejected-answers"))[1],list,"A signed-in desk session gets the same list.");
  sqlite.prepare("DELETE FROM answer_reviews WHERE prompt='List test'").run();
}
console.log("Verified the read-only rejected answers list and its passcode rules.");
console.log("Verified rejection review permissions, grouping, prompt isolation, aliases, live approval, restoration, practice and frozen scores.");
// A bank edit reaches a previously opened round, including attempts made before this deployment.
const testingJar=new Map<string,string>();
const initial=(await call("start",{day:today},testingJar))[1];
const live={...seed[0],answers:[...seed[0].answers,{name:"Impact bit",aliases:["impact"],tier:3}]};
const bankSave={day:today,slot:0,revision:1,draft:live};
assert.equal((await call("editor/save",{...bankSave,publish:false}))[0],200);
assert.equal((await call("answer",{day:today,version:0,answer:"impact"},testingJar))[0],422);
assert.equal((await call("editor/save",{...bankSave,revision:2,publish:true}))[0],200);
const active={day:today,version:0,prompt:initial.current.prompt};
const typo=(await call("answer",{...active,answer:"impcat bit"},testingJar))[1];
assert.deepEqual(typo,{suggestions:["Impact bit"]});
assert.equal((await call("start",{day:today},testingJar))[1].version,0);
const confirmed=(await call("answer",{...active,answer:typo.suggestions[0]},testingJar))[1].state;
assert.equal(confirmed.total,75);assert.equal(confirmed.version,1);
assert.equal(confirmed.results[0].answers,undefined,"Do not reveal answer banks before the scorecard.");
assert.deepEqual((await call("answer",{...active,answer:"Impact bit"},testingJar))[1].state,confirmed);
const otherRound=starter(today)[1];
assert.equal((await call("editor/save",{day:today,slot:1,revision:0,publish:true,draft}))[0],200);
const refreshed=(await call("answer",{day:today,version:1,prompt:otherRound.prompt,answer:"scout"},testingJar))[1];
assert.equal(refreshed.promptChanged,true);assert.equal(refreshed.state.version,1);
assert.equal(refreshed.state.current.prompt,draft.prompt);assert.equal(refreshed.state.total,75);
assert.equal((await call("answer",{day:today,version:1,prompt:draft.prompt,answer:"rover bot"},testingJar))[1].state.total,125);
const result=(await call("answer",{day:today,version:0,answer:"phillips bit"}))[1].state;assert.equal(result.results[0].name,"Phillips bit");assert.equal(result.total,10);
assert.equal((await call("answer",{day:today,version:0,answer:"Torx bit"}))[1].state.version,1);
for(let version=1;version<5;version++)assert.equal((await call("answer",{day:today,version,pass:true}))[0],200);
assert.equal((await call("start",{day:today}))[1].current,null);
const official=(await call("start",{day:today}))[1];
assert.equal(official.results.length,official.count);
assert(official.results.every((r: any)=>Array.isArray(r.answers)&&r.answers.length>0));
assert(official.results[0].answers.some((a: any)=>a.name==="Phillips bit"&&a.aliases.includes("phillips")));
const replay={day:today,replayId:crypto.randomUUID()};
if(REPLAY_ENABLED){
  const otherPlayer=new Map<string,string>();
  await call("start",{day:today},otherPlayer);
  assert.equal((await call("start",replay,otherPlayer))[0],409);
  assert.equal((await call("start",{day:today,replayId:"bad"}))[0],400);
  // A new replay uses published replacements and an active replay uses newly added answers.
  assert.equal((await call("editor/save",{day:today,slot:0,draft,revision:3,publish:true}))[0],200);
  const fresh=(await call("start",replay))[1];
  assert.equal(fresh.current.prompt,draft.prompt);assert.equal(fresh.version,0);
  const extra={...draft,answers:[...draft.answers,{name:"Mantis",aliases:["mantis bot"],tier:4}]};
  await call("editor/save",{day:today,slot:0,draft:extra,revision:4,publish:true});
  const replayed=(await call("answer",{...replay,answer:"MANTIS BOT",version:0}))[1].state;
  assert.equal(replayed.results[0].name,"Mantis");assert.equal(replayed.total,100);
  assert.deepEqual((await call("start",replay))[1],replayed);
  assert.deepEqual((await call("answer",{...replay,version:0,pass:true}))[1].state,replayed);
  assert.equal((await call("answer",{...replay,version:1,pass:true},otherPlayer))[0],409);
  for(let version=1;version<5;version++){
    const next=(await call("answer",{...replay,version,pass:true}))[1].state;
    assert.equal(next.results[version].prompt,official.results[version].prompt);
  }
  assert.equal((await call("start",replay))[1].current,null);
  assert.deepEqual((await call("start",{day:today,replayId:crypto.randomUUID()}))[1],fresh);
  assert.deepEqual((await call("start",{day:today}))[1],official);
}else{
  assert.equal((await call("start",replay))[0],403);
  assert.equal((await call("answer",{...replay,version:0,pass:true}))[0],403);
}
const old=crypto.randomUUID();const legacy=starter(today).slice(0,3);legacy[0]={...seed[0],prompt:"Name a type of drill bit.",answers:seed[0].answers.filter(a=>a.name!=="Phillips bit")};sqlite.prepare("INSERT INTO runs VALUES (?,?,?,'[]',0)").run(today+"|"+old,today,JSON.stringify(legacy));const oldJar=new Map([["pit_player",old]]);assert.equal((await call("start",{day:today},oldJar))[1].count,5);const legacyPrompt=(await call("start",{day:today},oldJar))[1].current.prompt;
assert.equal((await call("answer",{day:today,version:0,prompt:legacyPrompt,answer:REPLAY_ENABLED?"mantis":"PHILLIPS HEAD BIT"},oldJar))[1].state.version,1);
// A published edit to the displayed bank must be respected, including removals.
const exact={...expandAnswers(seed[5]),answers:expandAnswers(seed[5]).answers.filter(a=>a.name!=="Hart inversor")};
assert.equal((await call("editor/save",{day:today,slot:4,revision:0,publish:true,draft:exact}))[0],200);
const visible=(await call("editor?day="+today))[1].slots[4].draft;
assert.equal(visible.answersExplicit,true);
assert(!visible.answers.some((a: any)=>a.name==="Hart inversor"));
const exactJar=new Map<string,string>();
await call("start",{day:today},exactJar);
for(let version=0;version<4;version++)assert.equal((await call("answer",{day:today,version,pass:true},exactJar))[0],200);
assert.equal((await call("answer",{day:today,version:4,answer:"Hart inversor"},exactJar))[0],422);
assert.equal((await call("answer",{day:today,version:4,answer:"ball screw"},exactJar))[1].state.results[4].name,"Ball screw");
assert.equal((await call("developer/logout",{}))[0],200);
assert.equal((await call("editor"))[0],403);
console.log("Passed five-round gameplay, Phillips aliases, legacy decks, duplicate submissions, isolated replays, bulk input, live bank updates, confirmed spelling suggestions, dated drafts and publication, access control and sign-out.");

// Leaderboard settings: developer-only, typed confirmations, and per-entry, per-date, and full removal.
const anonymous=new Map<string,string>();
assert.equal((await call("leaderboard/admin?day="+today,undefined,anonymous))[0],403);
assert.equal((await call("leaderboard/admin/nuke",{confirm:"NUKE EVERYTHING"},anonymous))[0],403);
const addPlayer=sqlite.prepare("INSERT INTO players(id,name,name_key,created_at,renamed_at) VALUES(?,?,?,1,NULL)");
const addScore=sqlite.prepare("INSERT INTO scores(player_id,day,score,created_at) VALUES(?,?,?,1)");
addPlayer.run("p-ada","Ada","ada");addPlayer.run("p-bolt","Bolt","bolt");
addScore.run("p-ada",today,90);addScore.run("p-bolt",today,70);addScore.run("p-ada",tomorrow,40);
assert.equal((await call("developer/login",{passcode:env.PIT_DEVELOPER_PASSCODE}))[0],200);
const shown=(await call("leaderboard/admin?day="+today))[1];
assert.deepEqual(shown.entries.map((e: any)=>e.name),["Ada","Bolt"]);
assert.equal(shown.totalScores,3);assert.equal(shown.totalPlayers,2);
assert.equal((await call("leaderboard/admin/clear-day",{day:today,confirm:tomorrow}))[0],400,"Clearing a date needs that exact date typed.");
assert.equal((await call("leaderboard/admin/nuke",{confirm:"nuke everything"}))[0],400,"Nuking needs the exact phrase.");
assert.equal((await call("leaderboard/admin/remove",{day:today,nameKey:"bolt"}))[1].entries.length,1);
assert.equal((await call("leaderboard/admin/remove",{day:today,nameKey:"bolt"}))[0],404);
assert.equal((await call("leaderboard/admin/clear-day",{day:today,confirm:today}))[1].removed,1);
assert.equal(sqlite.prepare("select count(*) n from scores where day=?").get(tomorrow).n,1,"Other dates survive a single-day clear.");
const nuked=(await call("leaderboard/admin/nuke",{confirm:"NUKE EVERYTHING"}))[1];
assert.deepEqual([nuked.scores,nuked.players],[1,2]);
assert.equal(sqlite.prepare("select count(*) n from scores").get().n,0);
assert.equal(sqlite.prepare("select count(*) n from players").get().n,0);

// Programs: separate matches, archives, replays, and leaderboards for one player.
const fan=new Map<string,string>();
assert.equal((await call("start",{day:today,league:"vex"},fan))[0],400);
assert.equal((await call("leaderboard?league=vex",undefined,fan))[0],400);
for(const league of ["frc","ftc","fll"] as const){
  const opened=(await call("start",{day:today,league},fan))[1];
  const deck=leagueDeck(league,today);
  assert.equal(opened.league,league);
  assert.equal(opened.version,0,"Each program starts its own match.");
  assert.equal(opened.current.prompt,deck[0].prompt);
  assert.equal((await call("score/submit",{day:today,league,name:"Fan "+league},fan))[0],409,"An unfinished match cannot be posted.");
  const rare=deck[0].answers.find(a=>a.tier===4)!;
  const scored=(await call("answer",{day:today,league,version:0,prompt:deck[0].prompt,answer:rare.name},fan))[1].state;
  assert.equal(scored.results[0].name,rare.name);
  for(let version=1;version<5;version++)assert.equal((await call("answer",{day:today,league,version,pass:true},fan))[0],200);
  const finished=(await call("start",{day:today,league},fan))[1];
  assert.equal(finished.current,null);
  assert.equal(finished.total,100);
  const board=(await call("score/submit",{day:today,league,name:"Super Fan"},fan))[1].board;
  assert.equal(board.league,league);
  assert.deepEqual(board.me,{rank:1,name:"Super Fan",score:100});
  if(REPLAY_ENABLED){
    const again={day:today,league,replayId:crypto.randomUUID()};
    assert.equal((await call("start",again,fan))[1].current.prompt,deck[0].prompt);
    assert.equal((await call("start",{...again,league:"all"},fan))[0],409,"A replay belongs to its own program.");
  }
}
assert.equal((await call("score/submit",{day:today,league:"vex"},fan))[0],400);
// The mixed match is still unplayed, and questions scheduled at the desk stay in it.
const mixed=(await call("start",{day:today},fan))[1];
assert.equal(mixed.league,"all");assert.equal(mixed.version,0);
assert.deepEqual((await call("start",{day:today,league:"all"},fan))[1],mixed);
assert.equal((await call("leaderboard",undefined,fan))[1].me,null);
assert.equal((await call("leaderboard?league=ftc",undefined,fan))[1].rows.length,1);
assert.equal((await call("start",{day:reportYesterday,league:"fll"},fan))[1].current.prompt,leagueDeck("fll",reportYesterday)[0].prompt);
// A rejected guess on a program question can be approved at the desk.
const bank=programQuestions.find(p=>p.programs.join()==="fll")!.question;
sqlite.prepare("INSERT INTO answer_reviews(prompt,category,guess,last_seen,day,slot) VALUES(?,?,?,1,?,0)").run(bank.prompt,bank.category,"zebra phrase",today);
const leagueReview=(await call(reviewPath+"?q=zebra"))[1].rows[0];
assert((await call(reviewPath+"?id="+leagueReview.id))[1].answers.includes(bank.answers[0].name));
assert.equal((await call(reviewPath,{id:leagueReview.id,status:"pending",action:"approve",tier:2}))[0],200);
// One browser that played four programs is still one player of the day's puzzle.
const beforeFan=(await call(playerReport))[1].rows[0];
assert.equal(beforeFan.puzzlePlayers,sqlite.prepare("SELECT count(DISTINCT substr(id,12,36)) n FROM runs WHERE id LIKE ? AND id NOT LIKE '%|replay|%'").get(today+"|%").n);
assert(beforeFan.puzzleFinished<=beforeFan.puzzlePlayers);
// The desk lists every program and removes a score from one board only.
const boards=(await call("leaderboard/admin?day="+today))[1];
assert.deepEqual(boards.entries.map((e: any)=>[e.league,e.rank]),[["frc",1],["ftc",1],["fll",1]]);
assert.equal((await call("leaderboard/admin/remove",{day:today,league:"ftc",nameKey:"superfan"}))[1].entries.length,2);
assert.equal((await call("leaderboard/admin/remove",{day:today,league:"ftc",nameKey:"superfan"}))[0],404);
assert.equal((await call("leaderboard/admin/clear-day",{day:today,confirm:today}))[1].removed,2);
console.log("Verified separate FRC, FTC and FLL matches, replays, leaderboards, reviews and migrated scores.");
