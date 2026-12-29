"use client";

import { CopyButton } from "@/components/copy-button";
import { Chevron } from "@/components/icons";
import { Mark } from "@/components/mark";
import { Inline, Prose, type OpenFile } from "@/lib/inline";
import { Time } from "@/components/time";
import { AI_NAME, AiLogo } from "@/components/ai-logo";
import { firstName } from "@/lib/names";
import { kindOfModel } from "./table-view";
import type { Member, Message, Page, Said, Step, Todo } from "./types";
import { PageCard } from "./page-window";
import { fileLink, githubBase, landedBranch, onlyLocal } from "@/lib/file-links.mjs";
import type { browserClient } from "@/lib/supabase/browser";
import { useEffect, useState } from "react";
import { drafted, TodoList } from "./back-room";
import { Answered, Timeline } from "./timeline";
import { useReveal } from "./reveal";
import { Glide } from "./glide";
import { readThinking, Thought } from "./thinking";
import type { Task } from "./types";
import styles from "./room.module.css";


// An answer that arrives while the chat is open flows in, a few words at a time, as Claude's own answers do; one read
// from before is simply there. The words come out by whole words, and never stop inside a code box, which would show
// half a box.
// An answer from the table: one AI's, or one combined from several. Every answer speaks as the table; whose AI wrote
// it, what it read and the back-room views are behind the one line over it.
export function Answer({ m, members, views, again, follows = false, pages = [], onOpenPage, files = null, repo = null, onRun, onOpenFile, fresh = false, task, onKeep, onApprove, supabase, mine = false, bubble = "mint" }: {
  mine?: boolean; bubble?: string;
  m: Message; members: Map<string, Member>; views: Message[]; again?: boolean; follows?: boolean; pages?: Page[]; onOpenPage?: (id: string) => void;
  files?: React.ReactNode; repo?: string | null; onRun?: (line: string) => void;
  // A file it names, pressed: opened in the reader's own editor, when their computer's connection is there.
  onOpenFile?: OpenFile;
  // Arrived while the chat is open: its words flow in.
  fresh?: boolean;
  // The piece of work this answer finished, for its branch and Keep it.
  task?: Task; onKeep?: (taskId: string) => void;
  // A plan its asker can approve: their AI then does it.
  onApprove?: (id: string) => void;
  supabase?: ReturnType<typeof browserClient>;
}) {
  const shownText = useReveal(m.body, fresh && m.kind !== "intro", { from: m.meta?.job ? drafted.get(m.meta.job) ?? 0 : 0 });
  // Its steps, read when the line over the answer is opened: every AI's on the request, in order.
  const [steps, setSteps] = useState<{ id: string; who: string; steps: Step[]; said: Said[]; todos: Todo[]; thought?: string }[] | null>(null);
  async function readSteps() {
    if (steps || !supabase || (!m.meta?.job && !m.meta?.round)) return;
    const q = supabase.from("jobs").select("id, member_id, kind, steps, said, todos, created_at");
    const { data, error } = await (m.meta?.round ? q.eq("round", m.meta.round) : q.eq("id", m.meta!.job!)).order("created_at");
    if (error) { console.warn("[steps] could not be read:", error.code); return; }
    const jobs = (data ?? []) as { id: string; member_id: string; kind: string; steps: Step[] | null; said: Said[] | null; todos: Todo[] | null }[];
    // Its thinking, only where it is the reader's own AI's (nobody else gets any back).
    const thoughts = await readThinking(supabase, jobs.map((j) => j.id));
    setSteps(jobs
      .filter((j) => (j.steps ?? []).length > 0 || (j.todos ?? []).length > 0 || thoughts.has(j.id))
      .map((j) => ({ id: j.id, said: j.said ?? [], who: `${members.get(j.member_id)?.display_name ?? "Someone"}'s ${AI_NAME[kindOfModel(m.meta?.model)]}`, steps: j.steps ?? [], todos: j.todos ?? [], thought: thoughts.get(j.id) })));
  }
  const who = members.get(m.member_id);
  const name = who?.display_name ?? "Someone";
  const parts = m.meta?.parts ?? [];
  // An answer whose round heard nobody else (every view timed out) is still one AI's own.
  const combined = !!m.meta?.round && (parts.length > 0 || views.length > 0);
  // The table speaking for itself: its quick word, with no code read and nobody's own AI behind it.
  const quick = m.meta?.part === "reply" || m.meta?.part === "status";
  const sources = m.meta?.sources ?? [];
  // Whose AI it is: Claude or ChatGPT, read from the model that wrote it.
  const ai = AI_NAME[kindOfModel(m.meta?.model)];
  const allSame = views.every((v) => kindOfModel(v.meta?.model) === kindOfModel(m.meta?.model));
  const many = allSame ? `${ai}s` : "AIs";

  // An AI arriving is one quiet line between two rules. What it learned of the project is kept for the AIs, not shown.
  if (m.kind === "intro") {
    // It arrived once. Connecting again later is not said again.
    if (again) return null;
    return (
      <div className={styles.joined} data-mid={m.id} data-ai="intro">
        <AiLogo kind={kindOfModel(m.meta?.model)} size={15} />
        <span>{name}&apos;s {ai} joined the table</span>
      </div>
    );
  }
  const read = m.meta?.read ?? "";
  const changed = read.startsWith("changed ");

  const author = `${name}'s ${ai}`;
  const heard = combined && parts.length > 0;
  // What was done, in one line over the answer, as Claude shows its own steps; pressing it opens the rest.
  // Whose shared notes it relied on: "with Sam's notes", or "talked it over with" when their side was argued first.
  const whose = (m.meta?.notes_from ?? []).map((id) => members.get(id)?.display_name).filter((n): n is string => !!n).map((n) => `${firstName(n)}'s`);
  const notes = whose.length ? `${whose.length > 1 ? `${whose.slice(0, -1).join(", ")} and ${whose.at(-1)}` : whose[0]} notes` : "";
  const did = [heard ? "talked it over" : notes && m.meta?.talked ? `talked it over with ${notes}` : "", changed ? read.match(/^changed \d+ files?/)?.[0] ?? "changed files" : sources.length || !heard && read ? "read the code" : ""].filter(Boolean).join(", ");
  const line = `${heard ? `${parts.length + 1} ${many}` : author} ${m.meta?.part === "catchup" ? "looked over what was said meanwhile" : did || "answered"}${notes && !m.meta?.talked ? `, with ${notes}` : ""}`;
  // An answer whose AI thought (only its person can read it) has something to open even when it read nothing.
  const more = combined || sources.length > 0 || !!read || !!m.meta?.thought;

  return (
    <div className={`${styles.message} ${styles.aiMessage} ${follows ? styles.follow : ""}`} data-mid={m.id} data-ai="true" data-follows={follows || undefined}>
      <div className={`${styles.aiAvatar} ${follows ? styles.unseen : ""}`} aria-hidden={follows || undefined}>
        <Mark size={22} />
      </div>
      <div className={styles.messageBody}>
        {!follows && (
          <div className={styles.messageMeta}>
            <span className={styles.messageName}>The table</span>
            <span className={styles.metaWhen}><Time iso={m.created_at} /></span>
            {/* Copy, beside the time when you point at the answer: under it, it sat on the next person's name. */}
            <span className={styles.metaCopy}><CopyButton text={m.body} /></span>
          </div>
        )}
        {!quick && !more && <div className={styles.steps}>{line}</div>}
        {!quick && more && (
          <details className={styles.steps} onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) void readSteps(); }}>
            <summary data-testid="how-line">{line}<Chevron size={13} /></summary>
            <div className={styles.howBody} data-testid="how">
              {/* What each AI did, step by step, as Claude lists its own. */}
              {steps && steps.length > 0 && (
                <div className={styles.stepList} data-testid="step-list">
                  {steps.map((x, i) => (
                    <div key={i} className={styles.stepGroup}>
                      {steps.length > 1 && <div className={styles.stepWho}>{x.who}</div>}
                      {x.thought && <Thought text={x.thought} />}
                      {x.todos.length > 0 && <TodoList todos={x.todos} />}
                      <Timeline id={x.id} steps={x.steps} said={x.said.filter((w) => w.who !== "person")} done />
                    </div>
                  ))}
                </div>
              )}
              {combined && <div className={styles.howFact}>one answer from {parts.length + 1} {many}, written by {author}</div>}
              {m.meta?.how && <p className={styles.howText}><Inline text={m.meta.how} /></p>}
              {views.map((v) => {
                const vw = members.get(v.member_id);
                return (
                  <div key={v.id} className={styles.view}>
                    <div className={styles.viewHead}>
                      <span className={styles.viewDot} style={{ background: vw?.color ?? "var(--faint)" }} />
                      {vw?.display_name ?? "Someone"}&apos;s {AI_NAME[kindOfModel(v.meta?.model)]}
                      {v.meta?.part === "work" ? <span className={styles.viewConfidence}>{v.meta.changed ? "did the work" : "worked on it"}</span>
                        : v.meta?.part === "review" ? <span className={styles.viewConfidence}>{v.meta.ok === false ? "found a problem" : "looked it over"}</span>
                        : v.meta?.confidence && <span className={styles.viewConfidence}>{v.meta.confidence} confidence</span>}
                    </div>
                    <div className={styles.viewText}><Inline text={v.body} /></div>
                    {(v.meta?.sources ?? []).length > 0 && (
                      <div className={styles.sources}>{(v.meta?.sources ?? []).map((s) => <span key={s} className={styles.source}>{s}</span>)}</div>
                    )}
                  </div>
                );
              })}
              {combined && views.length === 0 && <div className="note">No views came in, so {author} answered alone.</div>}
              {read && <div className={styles.howFact}>{read.replace(/^changed \d+ files? ?/, "") || read}</div>}
              {sources.length > 0 && (
                <div className={styles.sources} data-testid="sources">{sources.map((src) => <span key={src} className={styles.source}>{src}</span>)}</div>
              )}
            </div>
          </details>
        )}
        {/* What its person answered on the way stays in the chat, over the answer it led to. */}
        {(m.meta?.answered ?? []).map((a) => <Answered key={a.at} a={a} mine={mine} bubble={bubble} />)}
        {/* A file it names links to that file in the team's repository, at what it read. */}
        <Glide active={shownText !== m.body}><div className={`${styles.messageText} ${styles.aiText}`}><Prose text={shownText} link={repo ? fileLink(repo, m.meta?.read, m.meta?.sources) : undefined} onRun={onRun} open={onOpenFile} /></div></Glide>
        {/* What the work changed, kept in sight under the answer as Claude shows its changed files, with Keep it. */}
        {task && changed && shownText === m.body && <WorkCard task={task} read={read} repo={repo} onKeep={onKeep} />}
        {/* A plan, as Claude Code offers its own: approve it and it is done, or say what to change instead. */}
        {onApprove && shownText === m.body && <ApprovePlan id={m.id} onApprove={() => onApprove(m.id)} />}
        {/* Files and pictures its AI put on the answer, shown like anything attached in the chat. */}
        {files}
        {pages.map((p) => <PageCard key={p.id} page={p} onOpen={() => onOpenPage?.(p.id)} />)}
        {/* Copy and the time, there when you point at the answer. They sit in the gap under it and keep no room of their own. */}
        {follows && <div className={styles.aiFoot}><CopyButton text={m.body} /></div>}
      </div>
    </div>
  );
}

// Deny keeps it in plan mode: the card goes, and the box is ready for what to change (it plans again from that).
function ApprovePlan({ id, onApprove }: { id: string; onApprove: () => void }) {
  const key = `lt-plan-denied-${id}`;
  const [state, setState] = useState<"ask" | "sent" | "denied">(() => (typeof window !== "undefined" && sessionStorage.getItem(key) ? "denied" : "ask"));
  if (state === "denied") return null;
  return (
    <div className={`${styles.workCard} ${styles.planCard}`} data-testid="plan-card">
      <span className={styles.workTitle}>Ready to do this?</span>
      <span className={styles.planActions}>
        {state === "sent" ? <span className={styles.workKeeping}>Starting</span> : <>
          <button type="button" className={styles.workKeepIt} data-testid="deny-plan" onClick={() => {
            sessionStorage.setItem(key, "1");
            setState("denied");
            document.querySelector<HTMLTextAreaElement>("textarea[aria-label='Message the table']")?.focus();
          }}>Deny</button>
          <button type="button" className={`${styles.workKeepIt} ${styles.planApprove}`} data-testid="approve-plan" onClick={() => { setState("sent"); onApprove(); }}>Approve</button>
        </>}
      </span>
    </div>
  );
}

// The work an answer finished: how many files it changed, where they are, and keeping it in the project's main branch.
function WorkCard({ task: t, read, repo, onKeep }: { task: Task; read: string; repo: string | null; onKeep?: (taskId: string) => void }) {
  const count = read.match(/^changed (\d+) files?/)?.[1];
  const inFolder = / folder$/.test(read);
  const branch = landedBranch(read, t.branch);
  const pr = githubBase(repo) && !inFolder && !onlyLocal(read) ? `${githubBase(repo)}/compare/${branch.split("/").map(encodeURIComponent).join("/")}?expand=1` : null;
  return (
    <div className={styles.workCard} data-testid="work-card">
      <div className={styles.workHead}>
        <span className={styles.workTitle}>Changed {count ?? "some"} {count === "1" ? "file" : "files"}</span>
        {onKeep && t.status === "done" && !inFolder && (
          <span className={styles.workKeep} data-testid="work-keep" data-kept={t.kept ?? ""}>
            {t.kept === "kept" ? <span className={styles.workKept}>Kept in {String(t.kept_note || "main").split(" @ ")[0]}</span>
              : t.kept === "keeping" ? <span className={styles.workKeeping}>Keeping it</span>
              : <button type="button" className={styles.workKeepIt} onClick={() => onKeep(t.id)}>{t.kept ? "Try again" : "Keep it"}</button>}
          </span>
        )}
      </div>
      <div className={styles.workWhere}>
        {inFolder ? read.replace(/^changed \d+ files? /, "In ").replace(/^In in /, "In ") : <>On <span className={styles.workBranch}>{branch}</span></>}
        {pr && <> · <a href={pr} target="_blank" rel="noreferrer" data-testid="open-pr">Open a pull request</a></>}
      </div>
      {(t.kept === "clash" || t.kept === "failed") && <div className={styles.workWhy}>{t.kept === "clash" ? "It changed the same lines as main, so it was not kept." : t.kept_note || "It could not be kept."}</div>}
    </div>
  );
}
