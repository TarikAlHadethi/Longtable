"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AiLogo } from "@/components/ai-logo";
import { Chevron } from "@/components/icons";
import { WorkingMark } from "@/components/mark";
import { Prose } from "@/lib/inline";
import { isOnline, type Chat, type Connection, type Job, type Member, type Message, type Step, type StepDetail, type Todo } from "./types";
import styles from "./room.module.css";

const byTime = <T extends { created_at: string }>(a: T, b: T) => a.created_at.localeCompare(b.created_at);
// The steps whose subject goes in a chip ("reading" src/app.tsx); anything else, such as a command's own plain
// description ("Wait for the push to finish"), reads as written.
const CHIPPED = new Set(["reading", "editing", "searching", "running", "writing"]);
const SHOWN = 4;
// How much of each answer was already seen forming, by job: the answer, once it lands, carries on from there rather
// than flowing in again from its first word.
export const drafted = new Map<string, number>();

// How long something has been going, in words: 47 min, 3 h 12 min.
export const elapsed = (mins: number) => (mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ""}`);

// A step as its heartbeat says it ("editing src/app.tsx"), said as Claude says its own: "Editing" while it is on it,
// "Edited" once it is done, with the file in a chip.
const PAST: Record<string, string> = { reading: "Read", editing: "Edited", searching: "Searched", running: "Ran", writing: "Wrote", looking: "Looked at", opening: "Opened", checking: "Checked", fetching: "Fetched", watching: "Watched", making: "Made", thinking: "Thought" };
export function StepLine({ note, done = false, detail }: { note: string; done?: boolean; detail?: StepDetail }) {
  const [verb, ...rest] = note.split(" ");
  const on = rest.join(" ");
  const lower = verb.toLowerCase();
  const word = done ? PAST[lower] ?? verb[0].toUpperCase() + verb.slice(1) : verb[0].toUpperCase() + verb.slice(1);
  const label = CHIPPED.has(lower) && on ? <>{word} <code>{on}</code></> : done ? note[0].toUpperCase() + note.slice(1) : <>{word} {on}</>;
  // A step that showed something opens, as Claude Code opens its own: the output, or the lines the edit changed.
  if (!detail) return <div className={styles.stepLine} data-testid="step">{label}</div>;
  return (
    <details className={styles.stepOpen} data-testid="step">
      <summary className={styles.stepLine}>{label}{detail.kind === "diff" && <DiffCount lines={detail.lines} />}<Chevron size={11} /></summary>
      {detail.kind === "output"
        ? <pre className={styles.stepOut} data-testid="step-output">{detail.text}</pre>
        : (
          <div className={styles.stepDiff} data-testid="step-diff">
            {detail.lines.map((l, i) => <div key={i} className={l.t === "-" ? styles.diffOut : l.t === "+" ? styles.diffIn : styles.diffSame}><span aria-hidden>{l.t}</span>{l.s || " "}</div>)}
            {detail.more > 0 && <div className={styles.diffSame}>{detail.more} more {detail.more === 1 ? "line" : "lines"}</div>}
          </div>
        )}
    </details>
  );
}
function DiffCount({ lines }: { lines: { t: string }[] }) {
  const added = lines.filter((l) => l.t === "+").length;
  const gone = lines.filter((l) => l.t === "-").length;
  return <span className={styles.diffCount}>{added > 0 && <i className={styles.diffIn}>+{added}</i>}{gone > 0 && <i className={styles.diffOut}>-{gone}</i>}</span>;
}

// The answer as it is written, revealed letter by letter at a steady pace: what has arrived comes in chunks, and
// the page catches up smoothly in about the time the next chunk takes, never faster than reading and never jumping.
// A bold or code span cut open is closed for the moment, so no stray marks show.
function DraftText({ id, text }: { id: string; text: string }) {
  const [shown, setShown] = useState(() => drafted.get(id) ?? 0);
  const target = useRef(text);
  target.current = text;
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let at = shown;
    const step = (now: number) => {
      const dt = Math.min(64, now - last);
      last = now;
      const left = target.current.length - at;
      if (left > 0) {
        // Catch up over about 0.7 s, never slower than 40 letters a second.
        at = Math.min(target.current.length, at + Math.max(40, left / 0.7) * dt / 1000);
        const whole = Math.floor(at);
        drafted.set(id, whole);
        setShown(whole);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  // Runs once; the text is read through the ref.
  }, [id]);
  let cut = text.slice(0, shown);
  if ((cut.match(/```/g)?.length ?? 0) % 2 === 1) cut = cut.slice(0, cut.lastIndexOf("```"));
  if ((cut.match(/\*\*/g)?.length ?? 0) % 2 === 1) cut += "**";
  if (((cut.replace(/```/g, "").match(/`/g)?.length) ?? 0) % 2 === 1) cut += "`";
  return <div className={`${styles.aiText} ${styles.brDraft}`} data-testid="draft"><Prose text={cut} /></div>;
}

// Its own to-do list while it works, as Claude Code shows it: done ones ticked and struck, the one it is on in its
// "doing" words, the rest waiting.
export function TodoList({ todos }: { todos: Todo[] }) {
  if (!todos.length) return null;
  return (
    <ul className={styles.todos} data-testid="todos">
      {todos.map((t, i) => (
        <li key={i} data-status={t.status} className={t.status === "completed" ? styles.todoDone : t.status === "in_progress" ? styles.todoNow : undefined}>
          <span className={styles.todoBox} aria-hidden /><span className={styles.todoWords}>{t.status === "in_progress" ? t.active : t.content}</span>
        </li>
      ))}
    </ul>
  );
}

// What a person's own Claude has written between steps while it works, newest last, each where it was said.
function SaidSoFar({ said }: { said: { at: string; text: string }[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? said : said.slice(-SHOWN);
  return (
    <div className={styles.brLog} data-testid="said-so-far">
      {!all && said.length > SHOWN && (
        <button type="button" className={styles.toolLink} data-testid="said-earlier" onClick={() => setAll(true)}>{said.length - SHOWN} earlier</button>
      )}
      {shown.map((s, i) => <div key={`${i}-${s.at}`} className={styles.brText} data-testid="said-line">{s.text}</div>)}
    </div>
  );
}
// A "/" command in a message, at its start or as a word of its own, as the server's has_command reads it.
const hasCommand = (body: string) => /^\s*\/[A-Za-z]/.test(body) || /\s\/[A-Za-z][A-Za-z0-9:_-]*([\s.,!?;:]|$)/.test(body);
// An @tag for the AIs, as the connection's namesAnAi reads it: the one promise that an AI answers.
const TAGGED = /(^|[^\p{L}\p{N}@])@(claude|chatgpt|gpt|codex|ai|ais|table|longtable)($|[^\p{L}\p{N}])/iu;

// The table thinking before any AI has started. Shown at once only when an answer is certain: an @tag or a "/" command
// (16 Dec 2026). Anything else is the listener's to judge, in about two seconds, and the AIs at work show the moment it
// decides to answer; a word to a teammate never shows the table thinking, and nothing shows only to vanish again.
export function useThinking({ messages, chat, working, connections, byId }: {
  messages: Message[]; chat: Chat | undefined; working: Job[]; connections: Connection[]; members?: Member[]; byId: Map<string, Member>;
}) {
  const [, setBeat] = useState(0);
  const said = useMemo(() => {
    if (chat?.set_up === false || chat?.answers === "silent" || chat?.answers === "off") return null;
    const ms = messages.filter((m) => m.chat_id === chat?.id && (m.kind === "chat" || m.kind === "answer" || !m.kind) && m.state !== "failed").sort(byTime);
    const last = ms[ms.length - 1];
    return last && !last.by_ai && (TAGGED.test(last.body) || hasCommand(last.body)) ? last : null;
  }, [messages, chat?.id, chat?.answers, chat?.set_up]);
  const aisOn = connections.some((c) => isOnline(c) && byId.get(c.member_id)?.role !== "client");
  // Until an AI starts (its work shows instead), and never past a minute: a reply that never came is not thinking.
  const fresh = !!said && Date.now() - Date.parse(said.created_at) < 60000;
  useEffect(() => {
    if (!fresh || !said) return;
    const t = setTimeout(() => setBeat((b) => b + 1), Math.max(0, Date.parse(said.created_at) + 60000 - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [fresh, said]);
  return aisOn && fresh && !working.some((j) => j.kind !== "listen" && j.status !== "failed");
}

type Entry = { j: Job; done: Message | true | null };

// The back room: the AIs on this chat's request, working or waiting, and those whose part is already in (with the
// first words of what they said) while the rest of their round goes on. A recent failure stays a while to be read.
export function useBackRoom(working: Job[], chatId: string | undefined, viewsByRound: Map<string, Message[]>): Entry[] {
  // Every job seen on a request, so one that has finished still shows its part while its round goes on. Only ever
  // added to, with what the server said, so drawing twice keeps the same.
  const seenJobs = useRef(new Map<string, Job>());
  const onRequest = working.filter((j) => j.kind !== "listen" && (j.status !== "failed" || Date.now() - new Date(j.created_at).getTime() < 15 * 60 * 1000));
  for (const j of onRequest) seenJobs.current.set(j.id, j);
  const liveRounds = new Set(onRequest.filter((j) => j.status !== "failed").map((j) => j.round).filter(Boolean));
  return [
    ...[...seenJobs.current.values()]
      .filter((j) => j.chat_id === chatId && j.round && liveRounds.has(j.round) && !onRequest.some((l) => l.id === j.id) && j.kind !== "combine" && j.kind !== "plan")
      .map((j) => ({ j, done: (viewsByRound.get(j.round as string) ?? []).find((v) => v.member_id === j.member_id && (v.meta?.part ?? "view") === (j.kind === "view" ? "view" : j.kind)) ?? (true as const) })),
    ...onRequest.map((j) => ({ j, done: null })),
  ].sort((a, b) => a.j.created_at.localeCompare(b.j.created_at));
}

// The back room: each AI on this request, what it is on right now, and a tick when its part is in.
export function BackRoom({ entries: backRoom, byId, connections, aiWord, onStop: stopJob }: {
  entries: Entry[]; byId: Map<string, Member>; connections: Connection[]; aiWord: (id: string) => string; onStop: (id: string) => void;
}) {
  return (
    <div className={`${styles.message} ${styles.aiMessage} ${styles.backRoom}`} data-testid="back-room">
      <div className={styles.aiAvatar} aria-hidden="true"><WorkingMark size={27} /></div>
      <div className={styles.messageBody}>
      <div className={styles.messageMeta}><span className={styles.messageName}>The table</span></div>
      {backRoom.map(({ j, done }, i) => {
        const ai = aiWord(j.member_id);
        const name = `${byId.get(j.member_id)?.display_name ?? "Someone"}'s ${ai}`;
        const kind = connections.find((c) => !c.revoked_at && c.member_id === j.member_id)?.kind ?? "claude";
        const mins = !done && j.status === "running" && j.started_at ? Math.floor((Date.now() - new Date(j.started_at).getTime()) / 60000) : 0;
        const stoppable = !done && j.status !== "failed" && (j.kind === "work" || j.kind === "answer" || j.kind === "look");
        // What it is on: the verb, then the file or search in a chip ("reading" src/booking/StaffPicker.tsx).
        const [verb, ...rest] = (j.progress ?? "").split(" ");
        const on = rest.join(" ");
        const said = done && done !== true ? (done.body.split(/(?<=[.!?])\s/)[0] ?? "").slice(0, 160) : "";
        const waiting = j.kind === "combine" ? (j.status === "waiting" ? "writes the answer once the others are in" : "writing the answer")
          : j.kind === "work" ? (j.status === "waiting" ? "starts once the others have had their say" : j.status === "queued" ? "has this next" : (j.stage ?? 0) > 0 ? "fixing what the others found" : "doing the work")
          : j.kind === "review" ? (j.status === "running" ? "looking it over" : "will look it over")
          : j.kind === "view" ? (j.status === "running" ? "giving its view" : "will give its view")
          : j.kind === "look" && j.status === "waiting" ? "answers once the others have had their say"
          : j.kind === "intro" ? "reading the project"
          : j.status === "running" ? "reading the code"
          // Queued behind its other work while its computer is on is "next", not "waiting for its computer".
          : connections.some((c) => isOnline(c) && c.member_id === j.member_id) ? "has this next"
          : "waiting for its computer";
        return (
          <div key={j.id} className={styles.brRow} style={{ "--i": i } as React.CSSProperties} data-testid="working" data-done={done ? true : undefined}>
            {/* Its logo sits in the line with its name, so its steps start at the answer's own left edge. */}
            <div className={styles.brBody}>
              <div className={styles.brWho}><span className={styles.brAi}><AiLogo kind={kind} size={14} /></span><b>{name}</b>{mins >= 1 && <span>{elapsed(mins)}</span>}
                {stoppable && <button type="button" className={styles.brStop} data-testid="stop-job" onClick={() => stopJob(j.id)}>Stop</button>}
              </div>
              {/* The steps it has taken so far, one press away, as Claude folds its own. */}
              {!done && j.status === "running" && (j.steps?.length ?? 0) > 1 && <StepsSoFar steps={j.steps!.slice(0, -1)} />}
              {!done && j.status === "running" && (j.todos?.length ?? 0) > 0 && <TodoList todos={j.todos!} />}
              {done ? (said && <div className={styles.brText}>{said}</div>)
                : j.status === "failed" ? <div className={`${styles.brText} ${styles.workingFailed}`}>Couldn&apos;t finish: {j.error ?? "it gave up"}</div>
                : j.status === "running" && j.draft ? (
                  // The answer as it is being written, in the answer's own type, as Claude's own answers form.
                  <DraftText id={j.id} text={j.draft} />
                )
                : j.status === "running" ? (
                  <>
                    {/* Everything it has written between steps, as in Claude Code: the latest few, the rest a press away. */}
                    {(j.said?.length ?? 0) > 0 && <SaidSoFar said={j.said!} />}
                    <div className={styles.brReading} key={j.progress ?? ""}><span className={styles.brSpin} />
                      {/* What it is doing now, with the file in a chip; its words when there is no running list to show them. */}
                      {j.progress?.startsWith("\"") ? (j.said?.length ? "thinking" : <span className={styles.brSaid} data-testid="said-between">{j.progress.slice(1)}</span>)
                        : j.progress && on && CHIPPED.has(verb) ? <>{verb[0].toUpperCase() + verb.slice(1)} <code>{on}</code></> : (j.progress || waiting)}
                    </div>
                  </>
                )
                : <div className={styles.brWaiting}>{waiting}</div>}
            </div>
            {done && <span className={styles.brTick} aria-label="done">✓</span>}
          </div>
        );
      })}
      </div>
    </div>
  );
}

// The steps already taken on a request that is still under way, folded: "4 steps" opens them.
function StepsSoFar({ steps }: { steps: Step[] }) {
  return (
    <details className={styles.brSteps} data-testid="steps-so-far">
      <summary>{steps.length} {steps.length === 1 ? "step" : "steps"}<Chevron size={12} /></summary>
      <div className={styles.stepList}>{steps.map((st, i) => <StepLine key={i} note={st.text} detail={st.detail} done />)}</div>
    </details>
  );
}
