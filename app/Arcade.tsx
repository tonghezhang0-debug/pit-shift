"use client";
import React,{useEffect,useRef,useState,type CSSProperties} from "react";
import {flushSync} from "react-dom";
import {REPLAY_ENABLED,TIERS,dayOf} from "../lib/game.ts";
import {matchAnswer,type MatchResult} from "../lib/match-answer.ts";
import type {Question} from "../lib/types.ts";
import {Icon,request,pad} from "./ui";

import {CircuitTitle, CircuitRun, TitleMark} from "./Circuit";
import {NextGameCountdown,ScorecardRounds,type ScoreRow} from "./Scorecard";
import {Leaderboard,ScorePost} from "./Leaderboard";
import {SiteFooter} from "./SiteFooter";
import {playCue,startDrive,stopDrive,type AudioState} from "./sound";
import {locateRobot,METERS_PER_POINT,venues} from "../lib/circuit.ts";
import {track,tierEvent} from "../lib/analytics.ts";
type AnswerResponse = {
  suggestions?: string[];
  state: Game;
  promptChanged?: boolean;
};
type Game = {
  day: string;
  count: number;
  version: number;
  total: number;
  results: ScoreRow[];
  current: { prompt: string; category: string } | null;
};
const practiceBank: [string, number, ...string[]][] = [["Wrench",0,"spanner","open end wrench","open ended wrench"],["Socket wrench",1,"socket","ratchet","ratchet wrench"],["Adjustable wrench",1,"crescent wrench","adjustable spanner"],["Nut driver",2,"nutdriver"],["Box-end wrench",2,"ring spanner","box wrench","combination wrench"],["Torque wrench",3,"torque spanner"],["Crowfoot wrench",4,"crows foot wrench","crowfoot"],["Impact wrench",2,"impact gun"],["Pliers",0,"locking pliers","adjustable pliers"]];
const practice: Question = {prompt:"Name a tool that can turn a hex nut.",category:"Pit crew",answers:practiceBank.map(([name,tier,...aliases])=>({name,tier,aliases}))};
const displayDate=(day: string)=>new Date(day+"T12:00:00Z").toLocaleDateString("en-US",{month:"long",day:"numeric",timeZone:"UTC"});
const moveDay=(day: string, n: number)=>new Date(Date.parse(day+"T12:00:00Z")+n*86400000).toISOString().slice(0,10);
const matchNumber=(day: string)=>Math.max(1,Math.round((Date.parse(day)-Date.parse("2026-10-21"))/86400000)+1);
const instructions=[["Choose your answer","Name a tool, mechanism, team, or game that fits the prompt."],["Lock it in","Submit one accepted answer per round. An answer outside the bank can be retried, or you can pass."],["Drive to Einstein","Every point drives your team another 10 meters. Rarer answers cover more ground. After five rounds, share your scorecard."]];
export default function Arcade(){
 const [day,setDay]=useState(dayOf),[screen,screenTo]=useState("home"),[source,setSource]=useState("daily"),[game,setGame]=useState<Game|null>(null),[reveal,setReveal]=useState<ScoreRow|null>(null),[guess,setGuess]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false),[menu,setMenu]=useState(false),[sound,setSound]=useState(true),[archiveDate,setArchiveDate]=useState(""),[pass,setPass]=useState(false),[shareMsg,setShareMsg]=useState("");
 const [replayId,setReplayId]=useState<string|undefined>(undefined);
 const [runId,setRunId]=useState(0);
 const [driving,setDriving]=useState(false);
 const courseTop=useRef<HTMLDivElement>(null);
 const [suggestions,setSuggestions]=useState<string[]>([]),[selectedSuggestion,setSelectedSuggestion]=useState(0);
 const entry=useRef<HTMLInputElement>(null),audio=useRef<AudioState|null>(null),menuButton=useRef<HTMLButtonElement>(null);
 const driveWasActive=useRef(false);
 // Read the saved sound preference after mount; reading localStorage during render would mismatch server HTML.
 // eslint-disable-next-line react-hooks/set-state-in-effect
 useEffect(()=>{track("visit");request<{day: string}>("today").then(v=>setDay(v.day)).catch(()=>{});if(location.hash==="#workshop")location.replace("/developer");try{setSound(localStorage.getItem("pit-sound")!=="0")}catch{}},[]);
 useEffect(()=>{const interval=setInterval(()=>setDay(dayOf()),30000);return()=>clearInterval(interval)},[]);
 useEffect(()=>{const close=(e: KeyboardEvent)=>{if(e.key==="Escape"&&menu){setMenu(false);menuButton.current?.focus()}};window.addEventListener("keydown",close);return()=>window.removeEventListener("keydown",close)},[menu]);
 useEffect(()=>{
   if(driving){driveWasActive.current=true;startDrive(audio,sound)}
   else{stopDrive(audio);if(driveWasActive.current&&screen==="reveal")playCue(audio,sound,"arrival",reveal?.tier);driveWasActive.current=false}
 },[driving,sound,screen,reveal?.tier]);
 useEffect(()=>()=>{stopDrive(audio);const ctx=audio.current?.ctx;audio.current=null;ctx?.close().catch(()=>{})},[]);
 function go(s: string){setSuggestions([]);screenTo(s);setMenu(false);setError("");setPass(false);setShareMsg("");if(s==="guide")track("guide_opened");if(s==="archive"){track("archive_opened");setArchiveDate(moveDay(day,-1))}}
 function advanceRound(){setReveal(null);go(game?.current?"round":"results");if(game?.current)focusAnswer()}
 useEffect(()=>{
   if(screen!=="reveal"||!reveal)return;
   const next=(e: KeyboardEvent)=>{
     if(e.key!=="Enter"||e.repeat||e.altKey||e.ctrlKey||e.metaKey||menu||(e.target as HTMLElement | null)?.closest?.("button, a, input, textarea, select"))return;
     e.preventDefault();advanceRound();
   };
   window.addEventListener("keydown",next);return()=>window.removeEventListener("keydown",next);
 // advanceRound only reads state already listed here, so it is intentionally left out.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[screen,reveal,menu,game]);
 function focusAnswer(select=false){
   if(window.matchMedia("(pointer: coarse)").matches)return;
   setTimeout(()=>{entry.current?.focus({preventScroll:true});if(select)entry.current?.select()},20);
 }
 async function start(d: string=day,kind: string="daily"){
   if(busy)return;setBusy(true);setError("");
   playCue(audio,sound,"open");
   try{
     const attempt=kind==="replay"?crypto.randomUUID():undefined;
     const g: Game=kind==="practice"?{day,count:1,version:0,total:0,results:[],current:{category:practice.category,prompt:practice.prompt}}:await request<Game>("start",{day:d,replayId:attempt});
     setDriving(false);
     track(kind==="practice"?"practice_started":kind==="replay"?"replay_started":kind==="archive"?"archive_started":"game_started");
     const enterGame=()=>{
       setRunId(n=>n+1);setReplayId(attempt);
       setGame(g);setSource(kind);setReveal(null);setGuess("");
       go(g.current?"round":"results");
     };
     // One cross-fade of the whole page. Nothing is morphed or resized, so the artwork keeps its pixels.
     if(document.startViewTransition&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
       const transition=document.startViewTransition(()=>flushSync(enterGame));
       await transition.finished.catch(()=>{});
     }else{
       enterGame();
     }
     focusAnswer()
   }catch(e){setError((e as Error).message);playCue(audio,sound,"error")}finally{setBusy(false)}
 }
 async function submit(passing: boolean=false,answerText: string=guess){
   if(busy||!game?.current)return;
   if(!passing&&!answerText.trim()){setError("Enter an answer first.");focusAnswer();return}
   setBusy(true);setError("");setPass(false);setSuggestions([]);
   playCue(audio,sound,"lock");
   try{
     let next: Game;
     if(source==="practice"){
       const {answer,suggestions:matches}: MatchResult=passing?{}:matchAnswer(practice.answers,answerText);
       if(matches){track("suggestion_shown");setSelectedSuggestion(0);setSuggestions(matches);focusAnswer();playCue(audio,sound,"hint");return}
       if(!answer&&!passing)throw Error("Try another tool, or pass to see an example.");
       const tier=answer?.tier??-1;
       const row={...game.current,name:answer?.name??"Passed",tier,points:tier<0?0:TIERS[tier].points,answers:practice.answers};
       next={...game,results:[row],version:1,current:null,total:row.points};
     }else{
       const response=await request<AnswerResponse>("answer",{day:game.day,replayId,version:game.version,prompt:game.current.prompt,answer:answerText,pass:passing});
       if(response.suggestions){track("suggestion_shown");setSelectedSuggestion(0);setSuggestions(response.suggestions);focusAnswer();playCue(audio,sound,"hint");return}
       next=response.state;
       if(response.promptChanged){
         setGame(next);setGuess("");setError("This prompt was updated. Try an answer to the new question.");focusAnswer();playCue(audio,sound,"error");return
       }
     }
     const roundTier=next.results.at(-1)?.tier??-1;
     track(passing?"round_passed":"round_answered");
     const roundTierEvent=tierEvent(roundTier);if(roundTierEvent)track(roundTierEvent);
     if(!next.current)track(source==="practice"?"practice_completed":"game_completed");
     setGame(next);setReveal(next.results.at(-1) ?? null);setGuess("");go("reveal");if(courseTop.current&&courseTop.current.getBoundingClientRect().top < -40)courseTop.current.scrollIntoView({block:"start",behavior:"instant"});playCue(audio,sound,passing?"pass":"reveal",next.results.at(-1)?.tier)
   }catch(e){setError((e as Error).message);playCue(audio,sound,"error");if(!passing){track("answer_rejected");focusAnswer(true)}}finally{setBusy(false)}
 }
 async function share(){if(!game)return;track("scorecard_copied");const s=(source==="replay"?"Brownout replay · ":"Brownout · ")+game.day+"\n"+game.results.map(r=>r.tier<0?"⬛":["⬜","🟩","🟦","🟪","🟨"][r.tier]).join("")+"  "+game.total+"/"+game.count*100+" pts · "+(game.total*METERS_PER_POINT).toLocaleString("en-US")+" m";try{await navigator.clipboard.writeText(s);setShareMsg("Scorecard copied")}catch{setShareMsg(s)}}
 const playing=["round","reveal","results"].includes(screen)&&!!game,matchDay=playing?game.day:day,id=pad(matchNumber(matchDay)),index=game?Math.min(game.version+(screen==="round"?1:0),game.count):0;
 return <><main className={"venue "+(playing?"playingVenue":screen==="home"?"homeVenue":"")}><section className="cabinet" aria-label="Brownout robotics arcade"><header className="scoreboard">
 <button ref={menuButton} className="menuKey" aria-label="Game menu" aria-expanded={menu} onClick={()=>setMenu(!menu)}><span className="menuGlyph" aria-hidden="true"><i/><i/><i/></span></button><div className="scoreBrand"><TitleMark compact/></div><div className="matchDate"><span>{playing&&source==="practice"?"Practice field":playing&&source==="replay"?"Replay #"+id:"Match day #"+id}</span><b>{displayDate(matchDay)}</b></div><div className="dashLights" aria-label={playing?game.version+" prompts completed":"Five prompts"}>{[0,1,2,3,4].map(i=><i key={i} className={playing&&i<game.version?"lit":""}/>)}</div>{playing&&<div className="matchScore"><small>Score</small><strong>{game.total}</strong></div>}<button className="headerArchive" onClick={()=>go("archive")}><Icon name="calendar" size={15}/><span>Match archive</span></button><button className="audioKey" title={sound?"Mute sound":"Enable sound"} aria-label={sound?"Mute sound":"Enable sound"} aria-pressed={sound} onClick={()=>{const v=!sound;track(v?"sound_on":"sound_off");setSound(v);try{localStorage.setItem("pit-sound",v?"1":"0")}catch{}playCue(audio,v,"toggle")}}><Icon name={sound?"volume":"mute"} size={21}/></button>
 {menu&&<div className="cabMenu">{[["home","Title screen"],["guide","How to play"],["archive","Match archive"]].map(([s,n])=><button key={s} onClick={()=>go(s)}>{n}</button>)}<a href="/developer">Developer desk</a></div>}</header>
 <div ref={courseTop} className={"fieldScreen "+(screen==="home"?"homeCircuit":playing?"activeCircuit":"innerScreen")}>
 {screen==="home"?<><CircuitTitle busy={busy} error={error} play={()=>start()} practice={()=>start(day,"practice")} guide={()=>go("guide")}/><Leaderboard/></>:
 screen==="guide"?<section className="sheet"><div className="sectionTag"><Icon name="book" size={14}/>Guide</div><h2>How to play</h2><ol>{instructions.map(([a,b])=><li key={a}><b>{a}</b><p>{b}</p></li>)}</ol><div className="tierKey">{TIERS.map(t=><span key={t.name} style={{background:t.color}}><Icon name={t.icon} size={13}/>{t.name} · {t.points}</span>)}</div><div className="actions"><button className="primary" onClick={()=>start()} disabled={busy}>Play today’s game</button><button className="secondary" onClick={()=>start(day,"practice")}>Try practice</button></div>{error&&<p role="alert">{error}</p>}</section>:
 screen==="archive"?<section className="sheet"><div className="sectionTag"><Icon name="calendar" size={14}/>Match records</div><h2>Match archive</h2><p>Pick a previous match from the last 30 days. Each date keeps its own scorecard.</p><label className="datePicker">Match date<input type="date" value={archiveDate} min={moveDay(day,-30)} max={moveDay(day,-1)} onChange={e=>setArchiveDate(e.target.value)}/></label><div className="actions"><button className="primary" disabled={busy||!archiveDate||archiveDate>=day||archiveDate<moveDay(day,-30)} onClick={()=>start(archiveDate,"archive")}>Play selected match</button><button className="secondary" onClick={()=>go("home")}>Title screen</button></div>{error&&<p className="error" role="alert">{error}</p>}</section>:
 playing?<><CircuitRun key={runId} meters={game.total*METERS_PER_POINT} points={game.total} onMovementChange={setDriving}/>
 {screen==="results"?<section className="sheet resultSheet" aria-label="Scorecard">
  <div className="scorecardSummary" data-score={game.total}>
   <div className="scoreIssue">{source==="practice"?"Brownout · practice":source==="replay"?"Brownout · replay #"+id:"Brownout #"+id+" · "+new Date(matchDay+"T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"})}</div>
   <div className="finalScore"><strong>{game.total}</strong><small>/ {game.count*100}</small></div>
   <p className="scoreDestination">{(game.total*METERS_PER_POINT).toLocaleString("en-US")} m · {venues[locateRobot(game.total*METERS_PER_POINT).index].name}</p>
   <div className="scoreMedals" aria-label="Points by round">{game.results.map((row,i)=><div className={"scoreMedal"+(row.points<=10?" scoreMedalLow":"")} key={i} style={{"--answer-tier":TIERS[row.tier]?.color||"#e7dfc8"} as CSSProperties}><Icon name={row.points<=10?"book":"trophy"} size={24}/><span>{row.points}</span></div>)}</div>
   {source==="daily"&&game.day===day&&<ScorePost day={game.day}/>}
   <div className="actions scoreActions">
    {source==="practice"?<button className="primary" disabled={busy} onClick={()=>start()}>Play today’s game</button>:<button className="secondary" disabled={busy} onClick={share}>Copy scorecard</button>}
    {REPLAY_ENABLED&&<button className="secondary" disabled={busy} onClick={()=>start(game.day,source==="practice"?"practice":"replay")}>{busy?"Opening…":source==="practice"?"Replay practice":"Replay this match"}</button>}
   </div>
   {source!=="practice"&&game.day===day&&<NextGameCountdown onDayChange={setDay}/>}
  </div>
  <ScorecardRounds results={game.results}/>
  <button className="scoreHome" type="button" onClick={()=>go("home")}>Title screen</button>
  {error&&<p className="error" role="alert">{error}</p>}<p role="status">{shareMsg}</p></section>:
 <section className={"answerDock "+(screen==="reveal"?"revealing":"answering")} aria-live="polite">{screen==="reveal"&&reveal?<><div className="questionCard"><div className="promptTop"><span>{source==="practice"?"Practice":"Prompt "+index+" of "+game.count}</span><span><Icon name="toolbox" size={14}/> {screen==="reveal"?reveal?.category:game.current?.category}</span></div><div className="answerReward"><span className="tierChip" style={{"--answer-tier":TIERS[reveal.tier]?.color} as CSSProperties}><Icon name={TIERS[reveal.tier]?.icon||"terminal"} size={24}/>{TIERS[reveal.tier]?.name||"Pass"}</span><b>+{(reveal.points*METERS_PER_POINT).toLocaleString("en-US")} m <small>+{reveal.points} pts</small></b></div><h2>{reveal.name}</h2><p className="revealPrompt">{reveal.prompt}</p></div><div className="bottomAction"><button className="primary" onClick={advanceRound}>{game.current?"Next prompt":"On to awards"}</button></div></>:
 <><div className="questionCard"><div className="promptTop"><span>{source==="practice"?"Practice":"Prompt "+index+" of "+game.count}</span><span><Icon name="toolbox" size={14}/> {screen==="reveal"?reveal?.category:game.current?.category}</span></div><h2>{game.current?.prompt}</h2><p className="answerHint">Rarer answers drive your team farther.</p></div><form onSubmit={e=>{e.preventDefault();if(suggestions.length)submit(false,suggestions[selectedSuggestion]);else submit()}}><label className="inputLabel" htmlFor="guess">Your answer</label><div className="guessBox"><input ref={entry} id="guess" value={guess} autoComplete="off" disabled={busy} maxLength={120} placeholder="Type an answer…" onKeyDown={e=>{if(suggestions.length&&(e.key==="ArrowDown"||e.key==="ArrowUp")){e.preventDefault();setSelectedSuggestion(i=>(i+(e.key==="ArrowDown"?1:-1)+suggestions.length)%suggestions.length)}}} onChange={e=>{setGuess(e.target.value);setSuggestions([]);setSelectedSuggestion(0);setError("")}}/></div>{error&&<p className="error" role="alert">{error}</p>}{!suggestions.length&&<div className="actions"><button type="submit" className="primary" disabled={busy} aria-busy={busy}><Icon name="bolt"/>{busy?"Checking…":"Lock in answer"}</button><button type="button" className="textBtn" disabled={busy} onClick={()=>setPass(!pass)}>Pass round</button></div>}{suggestions.length>0&&<div className="spellingBox">
 <p>{suggestions.length===1?"Did you mean “"+suggestions[0]+"”? Press Enter to use it.":"Did you mean one of these? Use ↑/↓ and Enter."}</p>
 <div className="actions">{suggestions.map((name,i)=><button type="button" className={"primary"+(i===selectedSuggestion?" suggestionSelected":"")} aria-current={i===selectedSuggestion?"true":undefined} disabled={busy} key={name} onClick={()=>submit(false,name)}>Use {name}</button>)}<button type="button" className="textBtn" disabled={busy} onClick={()=>{setSuggestions([]);focusAnswer()}}>Edit my answer</button></div>
 </div>}</form>{pass&&<div className="confirm">Pass for 0 points? <button onClick={()=>submit(true)}>Confirm pass</button><button onClick={()=>setPass(false)}>Cancel</button></div>}</>}</section>}</>:null}
 </div></section>
 <SiteFooter/></main></>
}
