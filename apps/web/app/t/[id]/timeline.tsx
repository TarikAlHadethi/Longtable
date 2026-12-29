"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Chevron } from "@/components/icons";
import { CopyButton } from "@/components/copy-button";
import { Thought } from "./thinking";
import { isOnline, type Connection, type Job, type Said, type Step } from "./types";
import styles from "./room.module.css";

// What an AI did and is doing, in the order it happened, as Claude Code shows its own: its words, and between them its
// steps folded into one line ("Ran 2 commands, read 5 files") that opens to each step, and each step to the command it
// ran and what came back. The line it is on now says so and counts.

// A job's steps with everything they showed, read when one is opened: live updates carry only their names.
export type LoadSteps = (job: string) => Promise<Step[]>;

// How long, the way Claude counts it: 8s, 1m 20s, 1h 4m.
export const span = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};
// Ticks each second while something is counting.
function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

// The steps whose subject goes in a chip ("Reading" src/app.tsx); a command's own plain description reads as written.
const CHIPPED = new Set(["reading", "editing", "running", "writing"]);
const PAST: Record<string, string> = { reading: "Read", editing: "Edited", searching: "Searched", running: "Ran", writing: "Wrote", looking: "Looked", opening: "Opened", checking: "Checked", fetching: "Fetched", watching: "Watched", making: "Made", using: "Used", giving: "Gave", stopping: "Stopped", splitting: "Split", waiting: "Waited", talking: "Talked" };
function Label({ step, live }: { step: Step; live: boolean }) {
  const [verb, ...rest] = step.text.split(" ");
  const on = rest.join(" "), lower = verb.toLowerCase();
  const word = live ? verb : PAST[lower] ?? verb;
  const said = word[0].toUpperCase() + word.slice(1);
  return CHIPPED.has(lower) && on ? <>{said} <code>{on}</code></> : <>{said} {on}</>;
}

// Which sort a step is, for the folded line; a step from an older connection says it only by its verb.
const VERB_KIND: Record<string, string> = { reading: "read", editing: "edit", writing: "edit", running: "cmd", searching: "search" };
const kindOf = (s: Step) => s.kind ?? VERB_KIND[s.text.split(" ")[0]] ?? "other";
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export function summary(steps: Step[]) {
  const of = (k: string) => steps.filter((s) => kindOf(s) === k);
  // One file read or edited many times is one file.
  const files = (k: string) => new Set(of(k).map((s) => s.text)).size;
  const parts = [
    of("cmd").length && `ran ${count(of("cmd").length, "command", "commands")}`,
    files("read") && `read ${count(files("read"), "file", "files")}`,
    files("edit") && `edited ${count(files("edit"), "file", "files")}`,
    of("search").length && `searched ${count(of("search").length, "time", "times")}`,
    of("web").length && `opened the web ${count(of("web").length, "time", "times")}`,
    of("ask").length && `asked ${count(of("ask").length, "question", "questions")}`,
    of("helper").length && `used ${count(of("helper").length, "helper", "helpers")}`,
    of("other").length && `took ${count(of("other").length, "other step", "other steps")}`,
  ].filter(Boolean) as string[];
  const all = parts.join(", ");
  return all && all[0].toUpperCase() + all.slice(1);
}
const changed = (s: Step, t: "+" | "-") => (t === "+" ? s.plus : s.minus) ?? (s.detail?.kind === "diff" ? s.detail.lines.filter((l) => l.t === t).length : 0);
const lines = (steps: Step[]) => steps.reduce((n, s) => ({ plus: n.plus + changed(s, "+"), minus: n.minus + changed(s, "-") }), { plus: 0, minus: 0 });
// What it has edited so far, beside how long it has been: the first thing anyone watching a long task asks.
export function changedSoFar(steps?: Step[] | null) {
  const n = new Set((steps ?? []).filter((s) => kindOf(s) === "edit" && s.state !== "failed" && s.state !== "running").map((s) => s.text)).size;
  return n ? `${count(n, "file", "files")} edited` : "";
}
function Lines({ steps }: { steps: Step[] }) {
  const { plus, minus } = lines(steps);
  if (!plus && !minus) return null;
  return <span className={styles.diffCount}>{plus > 0 && <i className={styles.diffIn}>+{plus}</i>}{minus > 0 && <i className={styles.diffOut}>-{minus}</i>}</span>;
}

const keyOf = (s: Step) => s.id ?? s.at;
const took = (s: Step) => (s.end ? Date.parse(s.end) - Date.parse(s.at) : 0);
function StepRow({ step, load, live, now }: { step: Step; load?: () => Promise<Step | undefined>; live: boolean; now: number }) {
  const running = live && step.state === "running";
  const [open, setOpen] = useState(running && !!step.cmd);
  const [full, setFull] = useState<Step | null>(null);
  const [missing, setMissing] = useState(false);
  const shown = { ...step, cmd: step.cmd ?? full?.cmd, detail: step.detail ?? full?.detail };
  const asked = useRef(false);
  useEffect(() => {
    if (!open || !step.opens || step.detail || full || asked.current || !load) return;
    asked.current = true;
    void load().then((s) => { if (s?.cmd || s?.detail) setFull(s); else setMissing(true); asked.current = false; });
  }, [open, step.opens, step.detail, full, load]);
  const label = (
    <>
      <span className={styles.stepName}><Label step={step} live={running} /></span>
      {step.state === "background" && <span className={styles.stepNote}>in the background</span>}
      {step.state === "failed" && <span className={styles.stepFailed} data-testid="step-failed">Failed</span>}
      <Lines steps={[step]} />
      {running ? <span className={styles.stepNote} data-testid="step-time">{span(now - Date.parse(step.at))}</span> : took(step) >= 5000 && <span className={styles.stepNote}>{span(took(step))}</span>}
    </>
  );
  if (!step.opens && !shown.cmd && !shown.detail) return <div className={styles.stepLine} data-testid="step">{label}</div>;
  return (
    <details className={styles.stepOpen} data-testid="step" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className={styles.stepLine}>{label}<Chevron size={11} /></summary>
      {open && (
        <div className={styles.stepBox}>
          {shown.cmd && <div className={styles.stepCmd} data-testid="step-command">{kindOf(step) === "cmd" && <span aria-hidden>$</span>}<pre>{shown.cmd}</pre><CopyButton text={shown.cmd} /></div>}
          {shown.detail?.kind === "output" && <pre className={styles.stepOut} data-testid="step-output">{shown.detail.text}</pre>}
          {shown.detail?.kind === "diff" && (
            <div className={styles.stepDiff} data-testid="step-diff">
              {shown.detail.lines.map((l, i) => <div key={i} className={l.t === "-" ? styles.diffOut : l.t === "+" ? styles.diffIn : styles.diffSame}><span aria-hidden>{l.t}</span>{l.s || " "}</div>)}
              {shown.detail.more > 0 && <div className={styles.diffSame}>{shown.detail.more} more {shown.detail.more === 1 ? "line" : "lines"}</div>}
            </div>
          )}
          {running ? <div className={styles.stepNote}>Its output shows here once it finishes.</div>
            : step.opens && !shown.cmd && !shown.detail && <div className={styles.stepNote}>{missing ? "Too long ago: only the newest steps keep what they showed." : "Opening"}</div>}
        </div>
      )}
    </details>
  );
}

function Group({ steps, load, live, open }: { steps: Step[]; open?: boolean; load?: (key: string) => Promise<Step | undefined>; live: boolean }) {
  const going = live ? steps.filter((s) => s.state === "running") : [];
  const now = useNow(going.length > 0);
  const last = going[going.length - 1];
  const failed = steps.filter((s) => s.state === "failed").length;
  return (
    <details className={`${styles.stepOpen} ${styles.stepRun}`} data-testid="step-group" open={open || undefined} data-running={going.length > 0 || undefined}>
      <summary className={styles.stepLine}>
        {last ? (
          <>
            <span className={styles.brSpin} />
            <span className={styles.stepName} data-testid="step-now"><Label step={last} live /></span>
            {going.length > 1 && <span className={styles.stepNote}>and {going.length - 1} more</span>}
            <span className={styles.stepNote}>{span(now - Date.parse(going[0].at))}</span>
          </>
        ) : <><span className={styles.stepName}>{summary(steps)}</span><Lines steps={steps} />{failed > 0 && <span className={styles.stepNote}>{failed} failed</span>}</>}
        <Chevron size={12} />
      </summary>
      <div className={styles.stepList}>
        {steps.map((s) => <StepRow key={keyOf(s)} step={s} live={live} now={now} load={load && (() => load(keyOf(s)))} />)}
      </div>
    </details>
  );
}

// A question an AI asked its person, and what they answered, as their own message in the chat.
export function Answered({ a, mine, bubble }: { a: Said; mine: boolean; bubble: string }) {
  return (
    <div className={styles.answered} data-testid="answered">
      {a.asked && <div className={styles.answeredAsked}>{a.asked}</div>}
      <div className={`${styles.bubble} ${mine ? styles.answeredMine : ""}`} data-bubble={mine ? bubble : "stone"}>{a.text}</div>
    </div>
  );
}

const SHOWN = 4;
type Block = { said: Said } | { steps: Step[] };
export function Timeline({ id, steps, said, load, done = false, mine = false, bubble = "mint" }: { mine?: boolean; bubble?: string; id: string; steps: Step[]; said: Said[]; load?: LoadSteps; done?: boolean }) {
  const [all, setAll] = useState(false);
  const blocks = useMemo(() => {
    const out: Block[] = [];
    let s = 0;
    const take = (until: string | null) => {
      const some: Step[] = [];
      while (s < steps.length && (until === null || Date.parse(steps[s].at) < Date.parse(until))) some.push(steps[s++]);
      if (some.length) out.push({ steps: some });
    };
    for (const w of said) { take(w.at); out.push({ said: w }); }
    take(null);
    return out;
  }, [steps, said]);
  if (!blocks.length) return null;
  // Everything from its fourth newest words on; what came before is a press away.
  const words = blocks.flatMap((b, i) => ("said" in b ? [i] : []));
  const from = all || done || words.length <= SHOWN ? 0 : words[words.length - SHOWN];
  const one = load && (async (k: string) => (await load(id)).find((x) => keyOf(x) === k));
  return (
    <div className={styles.brLog} data-testid="timeline">
      {from > 0 && <button type="button" className={styles.toolLink} data-testid="said-earlier" onClick={() => setAll(true)}>{words.length - SHOWN} earlier</button>}
      {blocks.map((b, i) => (i < from ? null : "said" in b
        ? b.said.who === "person" ? <Answered key={`w${b.said.at}`} a={b.said} mine={mine} bubble={bubble} />
        : <div key={`w${b.said.at}`} className={styles.brText} data-testid="said-line">{b.said.text}</div>
        : <Group key={`s${keyOf(b.steps[0])}`} steps={b.steps} live={!done} load={one} open={done && blocks.length === 1} />))}
    </div>
  );
}

// How long nothing has been heard from the computer an AI runs on, when that is too long.
export function quietFor(connections: Connection[], member: string) {
  const mine = connections.filter((c) => !c.revoked_at && c.member_id === member);
  if (!mine.length || mine.some((c) => isOnline(c))) return null;
  const last = Math.max(...mine.map((c) => (c.last_seen ? Date.parse(c.last_seen) : 0)));
  return last || null;
}

// What it is on between steps: thinking, or writing out its next one, and for how long. Never the name of a step that
// is over. When its computer has gone quiet it says that instead, so work that stopped never looks like work under way.
const PHASES = ["Thinking", "Writing code", "Writing a command"];
export function Now({ job, thought, waiting, quiet, whose }: { job: Job; thought?: string; waiting: string; quiet: number | null; whose: string }) {
  const steps = job.steps ?? [], said = job.said ?? [];
  const busy = steps.some((s) => s.state === "running");
  const p = job.progress ?? "";
  const phase = PHASES.find((x) => p === `"${x}`);
  const since = Math.max(...[job.started_at, steps.at(-1)?.end ?? steps.at(-1)?.at, said.at(-1)?.at].map((x) => (x ? Date.parse(x) : 0)));
  const now = useNow(!busy || !!quiet);
  if (quiet) return <div className={styles.brReading} data-testid="gone-quiet">No word from {whose}&apos;s computer for {span(now - quiet)}. It carries on when it&apos;s back.</div>;
  if (busy) return thought ? <Thought text={thought} /> : null;
  const secs = since && now - since >= 3000 ? span(now - since) : "";
  if (thought && (!phase || phase === "Thinking")) return <Thought text={thought} live note={secs} />;
  // An older connection names the step it is on only here; its words between steps are already in the list.
  const words = phase ?? (p.startsWith("\"") ? (said.length ? "Thinking" : p.slice(1)) : p && !steps.some((s) => s.id) ? p[0].toUpperCase() + p.slice(1) : steps.length || said.length ? "Thinking" : waiting);
  return (
    <>
      {thought && <Thought text={thought} />}
      <div className={styles.brReading} data-testid="now"><span className={styles.brSpin} /><span className={styles.brSaid} data-testid={p.startsWith("\"") && !phase && !said.length ? "said-between" : undefined}>{words}</span>{secs && <span className={styles.stepNote}>{secs}</span>}</div>
    </>
  );
}
