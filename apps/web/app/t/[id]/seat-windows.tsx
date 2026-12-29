"use client";

import { useEffect, useState } from "react";
import { browserClient } from "@/lib/supabase/browser";
import { useClosing, useEscape } from "@/components/use-escape";
import { AI_NAME, AiLogo } from "@/components/ai-logo";
import { Mark } from "@/components/mark";
import { Time } from "@/components/time";
import { ModelPick, AUTOMATIC_CLAUDE, effortName, prettyModel } from "./model-pick";
import type { Command, Connection, Member } from "./types";
import room from "./room.module.css";
import s from "./panels.module.css";
import { firstName } from "@/lib/names";
import { EFFORT_LEVELS } from "@/lib/slash.mjs";
import { Select } from "@/components/select";

// One repository written as https, ssh or with .git, shown the same way: github.com/team/app.
const repoKey = (u?: string | null) => u ? u.trim().replace(/^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\//i, "$1/").replace(/^git@([^:]+):/i, "$1/")
  .replace(/^https?:\/\/(?:[^@/]+@)?/i, "").replace(/\/+$/, "").replace(/\.git$/i, "").toLowerCase() : null;

const prettyPlan = (plan?: string | null) => (plan ? `${plan.charAt(0).toUpperCase()}${plan.slice(1)}`.replace(/_/g, " ") : null);

// A switch with what it does said underneath, so nobody has to guess.
export function Switch({ on, disabled, onChange, title, about, testid }: { on: boolean; disabled?: boolean; onChange: (next: boolean) => void; title: string; about: string; testid?: string }) {
  return (
    <label className={`${s.switchRow} ${disabled ? s.switchOff : ""}`}>
      <span className={s.switchText}><b>{title}</b><span>{about}</span></span>
      <input type="checkbox" className={s.switch} checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testid} />
    </label>
  );
}

// A person's AI at the table: what it is, what it runs, what it may do. Its own person can change it; everyone else
// on the team can look.
export function AiWindow({ tableId, me, person, conn, commands, on, busy, onSpeed, onClose, onModel, onOptions, onConnect, onDisconnect }: {
  tableId: string;
  me: Member;
  person: Member;
  conn: Connection | null;
  // Only ever the viewer's own: someone else's commands are theirs.
  commands: Command[];
  on: boolean;
  onSpeed: (conn: string, patch: { effort?: string; fast?: boolean; ultracode?: boolean }) => void;
  busy: boolean;
  onClose: () => void;
  onModel: (conn: string, model: string) => void;
  onOptions: (conn: string, patch: { open_paths?: boolean; share_paths?: boolean; full_claude?: boolean; in_folder?: boolean; push_anywhere?: boolean; use_repo?: string | null; browser?: boolean }) => void;
  onConnect: () => void;
  onDisconnect: (conn: string) => void;
}) {
  const [shut, close] = useClosing(onClose);
  useEscape(close);
  const [asking, setAsking] = useState(false);
  const mine = person.id === me.id;
  const notes = useSharedNotes(tableId, person.id);
  // The table's repository, read when the window opens: the team reads it, whoever may change settings sets it.
  const [tableRepo, setTableRepo] = useState<string | null>(null);
  useEffect(() => {
    if (!mine || conn?.kind !== "claude") return;
    let cancelled = false;
    browserClient().from("table_code").select("repo_url").eq("table_id", tableId).maybeSingle()
      .then(({ data, error }: { data: { repo_url: string } | null; error: { code?: string } | null }) => {
        if (error) console.warn("[ai window] the table's repository could not be read:", error.code);
        else if (!cancelled) setTableRepo(data?.repo_url ?? null);
      });
    return () => { cancelled = true; };
  }, [mine, conn?.kind, tableId]);
  const first = firstName(person.display_name);
  const live = conn && !conn.revoked_at ? conn : null;
  const ai = conn ? AI_NAME[conn.kind] : "AI";
  const plan = prettyPlan(conn?.limits?.plan);
  const model = conn ? prettyModel(conn.model_choice) ?? (conn.kind === "claude" ? AUTOMATIC_CLAUDE : prettyModel(conn.limits?.model) ?? "Its own default") : "";
  const open = live?.open_paths !== false;
  return (
    <div className={`${room.modalBack} ${shut ? room.closing : ""}`} onClick={close}>
      <div className={`${room.modal} ${s.window}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={mine ? `Your ${ai}` : `${person.display_name}'s ${ai}`} data-testid="ai-window">
        <div className={s.hero}>
          <span className={s.seatMark}>{conn ? <AiLogo kind={conn.kind} size={44} /> : <Mark size={44} />}</span>
          <h2 className={s.name}>{mine ? `Your ${ai}` : `${first}'s ${ai}`}</h2>
          <div className={s.sub}>{!conn ? "No AI connected yet" : !live ? "Disconnected" : busy ? "Working right now" : on ? (mine ? "Connected, on your computer" : `Connected, on ${first}'s computer`) : "Connected, but its computer is off or asleep"}</div>
        </div>

        {conn && (
          <div className={s.facts}>
            <div className={s.fact}>
              <span>Model</span>
              <b>{mine && live && on
                ? <ModelPick kind={conn.kind} value={conn.model_choice ?? ""} text={model} reported={conn.limits?.models} className="" canPick onPick={(m) => onModel(conn.id, m)} />
                : model}</b>
            </div>
            {mine && live && (
              <div className={s.fact}>
                <span>Effort</span>
                <b>
                  {/* Medium unless they pick another; the menu wide enough for every level on one line. */}
                  <span className={s.effortPick}>
                    <Select id="opt-effort" label="Effort" value={live.effort ?? "medium"} onChange={(v) => onSpeed(live.id, { effort: v })}
                      options={EFFORT_LEVELS.map((l) => ({ value: l, label: effortName(l) }))} />
                  </span>
                </b>
              </div>
            )}
            {plan && <div className={s.fact}><span>Plan</span><b>{plan}</b></div>}
            {/* While it is on, the line under its name already says so; when it was last on matters only once it is off. */}
            {conn.last_seen && !on && <div className={s.fact}><span>Last on</span><b><Time iso={conn.last_seen} style="stamp" /></b></div>}
            <div className={s.fact}><span>Runs on</span><b>{mine ? "Your computer, your own plan" : `${first}'s computer, their own plan`}</b></div>
            {conn.limits?.version && <div className={s.fact}><span>Connection</span><b>{conn.limits.version}</b></div>}
            {/* What it reads: the shared repository, or only the folder on its person's computer. */}
            {conn.limits?.reads && <div className={s.fact} data-testid="ai-reads"><span>Reads the code from</span>
              <b>{conn.limits.reads.repo ? conn.limits.reads.repo.replace(/^https:\/\//, "").replace(/^git@([^:]+):/, "$1/").replace(/\.git$/, "")
                : conn.limits.reads.folder ? `${conn.limits.reads.folder}, only on ${mine ? "your" : "their"} computer` : "Nothing yet"}</b></div>}
            {conn.limits?.reads && conn.kind === "claude" && <div className={s.fact}><span>{mine ? "Your" : "Their"} folder</span>
              <b>{conn.limits.reads.folder ?? "None: connected from somewhere else"}</b></div>}
            {/* The common tools its Claude found on that computer, so a missing one is seen before a request needs it. */}
            {/* The room Longtable takes on that computer; it keeps itself under the budget (`longtable storage` changes it). */}
            {mine && typeof conn.limits?.storage?.used === "number" && <div className={s.fact} data-testid="ai-storage"><span>Room it takes</span>
              <b>{conn.limits.storage.used >= 1024 ? `${(conn.limits.storage.used / 1024).toFixed(1)} GB` : `${conn.limits.storage.used} MB`} of {Math.round(conn.limits.storage.budget / 1024)} GB here</b></div>}
            {Array.isArray(conn.limits?.tools) && conn.kind === "claude" && <div className={s.fact} data-testid="ai-tools"><span>Tools it found</span>
              <b>{conn.limits.tools.length ? conn.limits.tools.map((t) => t === "node" ? "Node" : t === "npm" ? "npm" : t === "git" ? "git" : t.charAt(0).toUpperCase() + t.slice(1)).join(", ") : "None"}</b></div>}
            {mine && live && <div className={s.fact}><span>Its own commands</span><b>{commands.length || "None"}</b></div>}
          </div>
        )}

        {/* The table's repository is used by their AI only once they say yes to that exact address (or connected with
            it): whoever may change settings can never send their AI's work somewhere on their own. */}
        {mine && live && conn?.kind === "claude" && tableRepo && live.use_repo !== tableRepo && repoKey(conn.limits?.reads?.repo) !== repoKey(tableRepo) && (
          <div className={s.ask} data-testid="use-repo">
            <p>The team&apos;s code is at <b>{repoKey(tableRepo)}</b>. Use it for your {ai}? It will read the shared code there and put its branches there, and in your folder it may push only there.</p>
            <div className={s.row}>
              <button className="btn" onClick={() => onOptions(live.id, { use_repo: tableRepo })} data-testid="use-repo-yes">Use it</button>
            </div>
          </div>
        )}

        {mine && live && (
          <div className={s.block}>
            <h3 className={s.h2}>What it may do for you</h3>
            <div className={s.switches}>
              <Switch on={open} onChange={(v) => onOptions(live.id, { open_paths: v })} testid="opt-open"
                title="Open what I point at"
                about="Reads a file or folder you name. Never keys." />
              {conn?.kind === "claude" && (
                <Switch on={!!live.full_claude} onChange={(v) => onOptions(live.id, { full_claude: v })} testid="opt-full"
                  title="Run as my full Claude Code"
                  about="Runs commands and tests. Asks you first." />
              )}
              {conn?.kind === "claude" && !!live.full_claude && (
                <Switch on={live.in_folder !== false} onChange={(v) => onOptions(live.id, { in_folder: v })} testid="opt-in-folder"
                  title="Work in my folder"
                  about="Your requests change your files, as at home. Off: a branch." />
              )}
              {conn?.kind === "claude" && !!live.full_claude && live.in_folder !== false && (
                <Switch on={!!live.push_anywhere} onChange={(v) => onOptions(live.id, { push_anywhere: v })} testid="opt-push-anywhere"
                  title="Let it push anywhere"
                  about="Off: it pushes only to the table's repository." />
              )}
              {conn?.kind === "claude" && !!live.full_claude && (
                <Switch on={!!live.browser} onChange={(v) => onOptions(live.id, { browser: v })} testid="opt-browser"
                  title="Let it open pages"
                  about="A browser for your requests, with no window, to see what it builds." />
              )}
              {conn?.kind === "claude" && !!live.full_claude && (
                <Switch on={!!live.ultracode} onChange={(v) => onSpeed(live.id, { ultracode: v })} testid="opt-ultracode"
                  title="Ultracode"
                  about="Big coding tasks: it splits the work between helpers. Uses a lot more of your plan." />
              )}
              {/* Fast mode only where their account can use it: a switch that can never work is not offered. */}
              {conn?.kind === "claude" && !(live.limits?.fast_why && live.limits?.fast !== "on") && (
                <Switch on={!!live.fast} onChange={(v) => onSpeed(live.id, { fast: v })} testid="opt-fast"
                  title="Fast mode" about="Faster, costs more of your plan." />
              )}
              {notes.shared && (
                <Switch on={notes.shared.on} onChange={notes.turn} testid="opt-share-notes"
                  title="Share notes with the team"
                  about="Short project notes your teammates' AIs read. Never private chats. Off deletes them." />
              )}
            </div>
          </div>
        )}
        {notes.shared?.on && notes.shared.notes.length > 0 && <SharedNotes notes={notes.shared.notes} title={mine ? "What your AI shared" : `What ${first}'s AI shared`} />}
        {notes.failed && <p className={s.sub} role="status" style={{ margin: 0 }}>{notes.failed}</p>}
        {mine && live && conn?.kind === "claude" && live.limits?.installs && <OnThisComputer conn={live} />}
        {!mine && live && (
          <p className={s.sub} style={{ margin: 0 }}>Only {first} can change what their AI runs and what it may open.</p>
        )}

        {asking && live && (
          <div className={s.ask}>
            <p>Your {ai} leaves this table. Work it is in the middle of is stopped. You can connect again whenever you like.</p>
            <div className={s.row}>
              <button className="btn" onClick={() => { onDisconnect(live.id); close(); }}>Disconnect</button>
              <button className="btn btn-quiet" onClick={() => setAsking(false)}>Keep it</button>
            </div>
          </div>
        )}
        <div className={room.modalActions}>
          {mine && !asking && (
            <div className={s.row} style={{ marginRight: "auto" }}>
              {live ? <button className="btn btn-quiet" onClick={() => setAsking(true)}>Disconnect</button>
                : <button className="btn" onClick={() => { close(); onConnect(); }}>{conn ? "Connect again" : "Connect your AI"}</button>}
            </div>
          )}
          <button className="btn btn-quiet" onClick={close}>Close</button>
        </div>
      </div>
    </div>
  );
}

// The table itself: whose AI it speaks through, on which model, and how a request moves across it.
export function TableWindow({ tableName, people, aisOn, onSettings, onClose }: {
  tableName: string;
  people: number;
  aisOn: number;
  onSettings?: () => void;
  onClose: () => void;
}) {
  const [shut, close] = useClosing(onClose);
  useEscape(close);
  return (
    <div className={`${room.modalBack} ${shut ? room.closing : ""}`} onClick={close}>
      <div className={`${room.modal} ${s.window}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="The table" data-testid="table-window">
        <div className={s.hero}>
          <span className={s.seatMark}><Mark size={48} /></span>
          <h2 className={s.name}>The table</h2>
          <div className={s.sub}>{tableName}</div>
        </div>
        <div className={s.facts}>
          <div className={s.fact}><span>People working here</span><b>{people}</b></div>
          <div className={s.fact}><span>AIs on right now</span><b>{aisOn}</b></div>
        </div>
        <div className={s.block}>
          <h3 className={s.h2}>How a message moves</h3>
          <ol className={s.steps}>
            <li>Your own AI hears what you write. People talking to each other are left alone.</li>
            <li>It answers you, on your computer and your plan, with what it knows of you.</li>
            <li>Work is done in your own folder as at home, or on a branch when you turn that off.</li>
            <li>It never works for anyone else. Their own AI answers them.</li>
          </ol>
        </div>
        <div className={room.modalActions}>
          {onSettings && <button className="btn btn-quiet" style={{ marginRight: "auto" }} onClick={() => { close(); onSettings(); }}>Table settings</button>}
          <button className="btn btn-quiet" onClick={close}>Close</button>
        </div>
      </div>
    </div>
  );
}

// The short project notes this AI keeps for the others at the table, for anyone on the team to read. Its own person has
// the one switch; nobody has to approve or edit anything.
type Note = { id: string; at: string; body: string };
function useSharedNotes(tableId: string, personId: string) {
  const [shared, setShared] = useState<{ on: boolean; notes: Note[] } | null>(null);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    let cancelled = false;
    browserClient().rpc("notes_shared_by", { m: personId }).then(({ data, error }: { data: typeof shared; error: { code: string } | null }) => {
      if (cancelled) return;
      if (error) { console.warn("[notes] could not be read:", error.code); setFailed("The shared notes could not be read just now."); } else setShared(data);
    });
    return () => { cancelled = true; };
  }, [personId]);
  const turn = async (on: boolean) => {
    const was = shared;
    setShared({ on, notes: on ? shared?.notes ?? [] : [] });
    const { error } = await browserClient().rpc("set_share_notes", { t: tableId, on_: on });
    if (error) { setShared(was); setFailed("That did not change. Try again."); } else setFailed("");
  };
  return { shared, turn, failed };
}
function SharedNotes({ notes, title }: { notes: Note[]; title: string }) {
  return (
    <details className={s.computer} data-testid="shared-notes">
      <summary><span>{title}</span><b>{notes.length} {notes.length === 1 ? "note" : "notes"}</b></summary>
      <div className={s.computerList}>
        {notes.map((n) => <div key={n.id} className={s.computerRow}><div><span>{n.body}</span></div><span className={s.sub}><Time iso={n.at} style="when" /></span></div>)}
      </div>
    </details>
  );
}

// What Longtable installed on this computer for the AIs, folded away in the person's own AI window: each feature,
// whether it is set up (their own copy or one Longtable fetched, and how big), whether it may be installed without
// asking, and Remove. Nothing here is ever installed until they said yes on a card.
const INSTALL_TITLES: [string, string][] = [["recordings", "Watch and hear recordings"], ["links", "Watch video links"], ["pdfs", "Read long PDFs"], ["terminal", "Terminal"], ["pages", "Open web pages"]];
// Nothing is fetched until something needs it; what happens then is the choice beside it.
const NOT_HERE: Record<string, string> = { ask: "Asks to install the first time it's needed", always: "Installs by itself the first time it's needed", never: "Turned off, never installed" };
function OnThisComputer({ conn }: { conn: Connection }) {
  const [here, setHere] = useState(conn.limits?.installs || {});
  const [failed, setFailed] = useState("");
  useEffect(() => { setHere(conn.limits?.installs || {}); }, [conn.limits?.installs]);
  const change = async (feature: string, choice: "always" | "ask" | "never" | "remove") => {
    const was = here;
    setHere({ ...here, [feature]: { ...here[feature], choice: choice === "remove" ? "ask" : choice, ...(choice === "remove" ? { state: "none" as const, mb: 0 } : {}) } });
    const { error } = await browserClient().rpc("set_install_choice", { conn: conn.id, feature, choice });
    if (error) { setHere(was); setFailed("That did not change. Try again."); } else setFailed("");
  };
  const ready = INSTALL_TITLES.filter(([f]) => here[f] && here[f].state !== "none" && here[f].state !== "partial").length;
  const size = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb} MB`);
  return (
    <details className={s.computer} data-testid="on-this-computer">
      <summary><span>On this computer</span><b>{ready} of {INSTALL_TITLES.length} set up</b></summary>
      <div className={s.computerList}>
        {INSTALL_TITLES.map(([f, title]) => {
          const h = here[f];
          if (!h) return null;
          return (
            <div key={f} className={s.computerRow} data-feature={f}>
              <div>
                <b>{title}</b>
                <span>{h.state === "own" ? "Ready, with your own copy" : h.state === "ours" ? `Installed by Longtable, ${size(h.mb)}` : h.state === "partial" ? `Partly installed, ${size(h.mb)}` : NOT_HERE[h.choice] ?? NOT_HERE.ask}</span>
              </div>
              <div className={s.computerAct}>
                <Select label={`${title}: when it is needed`} value={h.choice} onChange={(v) => change(f, v as "always" | "ask" | "never")}
                  options={[{ value: "ask", label: "Ask first" }, { value: "always", label: "Always allow" }, { value: "never", label: "Never" }]} />
                {(h.state === "ours" || h.state === "partial") && <button type="button" className={room.toolLink} onClick={() => change(f, "remove")} data-testid="install-remove">Remove</button>}
              </div>
            </div>
          );
        })}
        {failed && <p className={s.sub} role="status" style={{ margin: 0 }}>{failed}</p>}
      </div>
    </details>
  );
}
