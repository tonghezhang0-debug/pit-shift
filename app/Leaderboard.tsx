"use client";
import React, {useEffect, useState} from "react";
import {Icon, request} from "./ui";
import {track} from "../lib/analytics.ts";

type Row = {rank: number; name: string; score: number; you: boolean};
type Board = {scope: "today"; day: string; rows: Row[]; me: {rank: number; name: string; score: number} | null};
type Profile = {name: string | null; nextNameChangeAt: number | null};

const NAME_KEY = "pit-name";
const readSavedName = (): string => {
  try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; }
};
const saveName = (name: string) => {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* private mode: the server still remembers the name */ }
};

// Home-screen board: today's top 10, with the player's own row highlighted.
export function Leaderboard() {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    request<Board>("leaderboard")
      .then(result => { if (live) { setBoard(result); setError(""); } })
      .catch(e => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, []);

  return <section className="leaderboard" aria-labelledby="leaderboardTitle">
    <h2 id="leaderboardTitle"><Icon name="trophy" size={18}/> Leaderboard</h2>
    <p className="boardNote">Top scores for today’s match.</p>
    {error && <p className="error" role="alert">{error}</p>}
    {!board && !error && <p className="boardNote">Loading…</p>}
    {board && board.rows.length === 0 && <p className="boardNote">No scores yet. Finish a match and post your score.</p>}
    {board && board.rows.length > 0 && <ol className="boardRows">
      {board.rows.map(row => (
        <li key={row.rank} className={row.you ? "boardYou" : ""}>
          <span className="boardRank">{row.rank}</span>
          <span className="boardName">{row.name}{row.you && <small> (you)</small>}</span>
          <span className="boardScore">{row.score.toLocaleString("en-US")}</span>
        </li>
      ))}
    </ol>}
    {board?.me && !board.rows.some(row => row.you) && <p className="boardMe">You: #{board.me.rank} · {board.me.name} · {board.me.score.toLocaleString("en-US")} pts</p>}
  </section>;
}

// Results-screen form: posts this match's score under the device's name. Asks for a name the first time only.
export function ScorePost({day}: {day: string}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [posted, setPosted] = useState<Board | null>(null);
  const [now] = useState(() => Date.now());
  useEffect(() => {
    let live = true;
    request<Profile>("me")
      .then(p => { if (live) { setProfile(p); setName(p.name ?? readSavedName()); } })
      .catch(() => { if (live) setProfile({name: null, nextNameChangeAt: null}); });
    return () => { live = false; };
  }, []);

  async function post() {
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      // A player with no name sends the name with the score; the server claims it in the same request.
      const result = await request<{board: Board}>("score/submit", profile?.name ? {day} : {day, name});
      setPosted(result.board);
      track("score_posted");
      setProfile(p => ({name: p?.name ?? name.trim(), nextNameChangeAt: p?.nextNameChangeAt ?? null}));
      saveName(name.trim());
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveNewName() {
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      const next = await request<Profile>("name", {name});
      setProfile(next);
      setEditing(false);
      setName(next.name ?? name);
      saveName(next.name ?? name);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!profile) return <p className="postNote" role="status">Checking your name…</p>;
  if (posted?.me) return <div className="postDone" role="status">
    <Icon name="check" size={18}/> Posted as <b>{posted.me.name}</b>. You’re #{posted.me.rank} today with {posted.me.score.toLocaleString("en-US")} pts.
  </div>;

  const needsName = !profile.name || editing;
  const locked = profile.nextNameChangeAt !== null && profile.nextNameChangeAt > now;
  return <div className="postBox">
    {needsName ? <>
      <label className="inputLabel" htmlFor="postName">{profile.name ? "New name" : "Your name"}</label>
      <div className="guessBox">
        <input id="postName" value={name} maxLength={16} autoComplete="nickname" disabled={busy} placeholder="3 to 16 characters" onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (profile.name) saveNewName(); else post(); } }}/>
      </div>
      <div className="actions">
        <button type="button" className="primary" disabled={busy} onClick={profile.name ? saveNewName : post}>
          <Icon name="bolt"/>{busy ? "Saving…" : profile.name ? "Save name" : "Post score"}
        </button>
        {profile.name && <button type="button" className="textBtn" disabled={busy} onClick={() => { setEditing(false); setMessage(""); }}>Cancel</button>}
      </div>
    </> : <>
      <p className="postNote">Posting as <b>{profile.name}</b></p>
      <div className="actions">
        <button type="button" className="primary" disabled={busy} onClick={post}><Icon name="bolt"/>{busy ? "Posting…" : "Post score"}</button>
        <button type="button" className="textBtn" disabled={busy || locked} onClick={() => { setEditing(true); setName(profile.name ?? ""); setMessage(""); }}>
          {locked ? "Name change available later" : "Change name"}
        </button>
      </div>
    </>}
    {message && <p className="error" role="alert">{message}</p>}
  </div>;
}

// Developer desk: browse one match day's scores, remove single entries, clear a day, or wipe everything.
// Each destructive step needs a typed confirmation here, and the server checks the same text again.
const NUKE_PHRASE = "NUKE EVERYTHING";
type AdminEntry = {rank: number; name: string; nameKey: string; score: number};
type AdminBoard = {day: string; entries: AdminEntry[]; totalScores: number; totalPlayers: number};
const loadAdminBoard = (day: string) => request<AdminBoard>("leaderboard/admin?day=" + encodeURIComponent(day));

export function LeaderboardAdmin({today}: {today: string}) {
  const [date, setDate] = useState(today);
  const [board, setBoard] = useState<AdminBoard | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [removing, setRemoving] = useState("");
  const [dayConfirm, setDayConfirm] = useState("");
  const [nukeOpen, setNukeOpen] = useState(false);
  const [nukePhrase, setNukePhrase] = useState("");
  const [nukeUnderstood, setNukeUnderstood] = useState(false);

  useEffect(() => {
    let live = true;
    loadAdminBoard(date)
      .then(result => { if (live) { setBoard(result); setError(""); } })
      .catch(e => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [date]);

  // Runs one change, then reloads the shown day. Returns whether it succeeded.
  async function act(change: () => Promise<unknown>, done: string): Promise<boolean> {
    setBusy(true); setError(""); setMsg("");
    try {
      await change();
      setBoard(await loadAdminBoard(date));
      setMsg(done);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function changeDate(next: string) {
    if (!next || next === date) return;
    setBusy(true); setError(""); setMsg(""); setRemoving(""); setDayConfirm("");
    setDate(next);
  }
  async function removeEntry(entry: AdminEntry) {
    setRemoving("");
    await act(() => request("leaderboard/admin/remove", {day: date, nameKey: entry.nameKey}), `Removed ${entry.name} from ${date}.`);
  }
  async function clearDay() {
    if (dayConfirm !== date) return;
    if (!window.confirm(`Delete every score posted for ${date}? Players keep their names. This cannot be undone.`)) return;
    const ok = await act(() => request("leaderboard/admin/clear-day", {day: date, confirm: dayConfirm}), `Cleared the ${date} leaderboard.`);
    if (ok) setDayConfirm("");
  }
  async function nuke() {
    if (nukePhrase !== NUKE_PHRASE || !nukeUnderstood || !board) return;
    if (!window.confirm(`Last check: delete ${board.totalScores} scores on every date and ${board.totalPlayers} player names? This cannot be undone.`)) return;
    const ok = await act(() => request("leaderboard/admin/nuke", {confirm: nukePhrase}), "Every leaderboard and player name was deleted.");
    if (ok) { setNukeOpen(false); setNukePhrase(""); setNukeUnderstood(false); }
  }

  return <section className="panel leaderboardAdmin" aria-labelledby="leaderboardAdminTitle">
    <div className="panelhead"><span className="sectionTag">Leaderboard settings</span><span className="tag">{board ? `${board.totalScores} scores · ${board.totalPlayers} players` : "Loading"}</span></div>
    <div className="adminBody">
      <h2 id="leaderboardAdminTitle">Scores by match date</h2>
      <label>Match date · Pacific<input type="date" value={date} disabled={busy} onChange={e => changeDate(e.target.value)}/></label>

      {board && board.entries.length === 0 && <p className="boardNote">No scores posted for {date}.</p>}
      {board && board.entries.length > 0 && <ol className="adminRows">
        {board.entries.map(entry => (
          <li key={entry.nameKey}>
            <span className="boardRank">{entry.rank}</span>
            <span className="boardName">{entry.name}</span>
            <span className="boardScore">{entry.score.toLocaleString("en-US")}</span>
            {removing === entry.nameKey ? <span className="adminConfirm">
              <span>Remove {entry.name}?</span>
              <button type="button" className="dangerBtn" disabled={busy} onClick={() => removeEntry(entry)}>Yes, remove</button>
              <button type="button" className="textBtn" disabled={busy} onClick={() => setRemoving("")}>Cancel</button>
            </span> : <button type="button" className="textBtn" disabled={busy} onClick={() => setRemoving(entry.nameKey)}>Remove</button>}
          </li>
        ))}
      </ol>}

      {board && board.entries.length > 0 && <div className="adminDanger">
        <h3>Clear {date}</h3>
        <p className="boardNote">Deletes all {board.entries.length} score{board.entries.length === 1 ? "" : "s"} for this date. Other dates and player names are kept.</p>
        <label>Type {date} to confirm<input value={dayConfirm} disabled={busy} placeholder={date} autoComplete="off" onChange={e => setDayConfirm(e.target.value)}/></label>
        <button type="button" className="dangerBtn" disabled={busy || dayConfirm !== date} onClick={clearDay}>Clear {date} leaderboard</button>
      </div>}

      <div className="adminDanger">
        <h3>Nuke everything</h3>
        <p className="boardNote">Deletes every score on every date and every player name, so all names become free again. Match questions and past runs are kept.</p>
        {!nukeOpen
          ? <button type="button" className="dangerBtn" disabled={busy} onClick={() => setNukeOpen(true)}>Show nuke options</button>
          : <>
            <label>Type {NUKE_PHRASE} to confirm<input value={nukePhrase} disabled={busy} autoComplete="off" onChange={e => setNukePhrase(e.target.value)}/></label>
            <label className="adminCheck"><input type="checkbox" checked={nukeUnderstood} disabled={busy} onChange={e => setNukeUnderstood(e.target.checked)}/>I understand this cannot be undone.</label>
            <div className="actions">
              <button type="button" className="dangerBtn" disabled={busy || nukePhrase !== NUKE_PHRASE || !nukeUnderstood} onClick={nuke}>Delete all leaderboards</button>
              <button type="button" className="textBtn" disabled={busy} onClick={() => { setNukeOpen(false); setNukePhrase(""); setNukeUnderstood(false); }}>Cancel</button>
            </div>
          </>}
      </div>
    </div>
    {msg && <p className="success" role="status">{msg}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
