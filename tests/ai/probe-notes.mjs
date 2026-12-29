// What a person's AI notes from talk between people, asked for real on the model that listens: the things a teammate's AI
// would get wrong without it, and nothing from chat, questions or requests. Run before publishing a change to its words.
//
//   node tests/ai/probe-notes.mjs

import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ask, findClaude } from "../../packages/connect/src/claude.mjs";
import { heardPrompt, heardSystem, readHeard, worthHearing } from "../../packages/connect/src/shared-notes.mjs";

const empty = join(homedir(), ".longtable", "empty");
mkdirSync(empty, { recursive: true });
const people = [{ name: "Maya", role: "owner", ai: "claude" }, { name: "Sam", role: "developer", ai: "claude" }];
const has = (...bodies) => ({ keeps: true, mine: bodies.map((body, i) => ({ id: String(i), at: "2026-12-29T10:00:00Z", body })), others: [], away: [] });
const base = { table_name: "Fernhill booking", chat_name: "General", asker: "Sam", me: "Sam", people, tasks: [], history: [], requests: [], teammates: has("Sam owns the login page.") };
const said = (name, body, by_ai = false) => ({ name, body, by_ai, created_at: "2026-12-29T12:00:00Z" });
// [what the notes must match, or null for none, the job]
const cases = [
  [/librar|package/i, { ...base, question: "im testing the library upgrade in a separate copy, dont touch the packages till im done maya" }],
  [/vulnerab|security/i, { ...base, question: "maya i ran a security check, found a lot of vulnerabilities, mostly old next.js" }],
  [/import/i, { ...base, question: "btw i already ran the import test yesterday and it passed" }],
  [/reminder/i, { ...base, question: "reminder emails are half done, the template is missing still" }],
  [/dark/i, { ...base, history: [said("Maya", "should we do dark mode for launch?")], question: "nah no dark mode, not worth it for launch" }],
  [/staff|google/i, { ...base, question: "staff accounts have no google email so we cant drop the password login" }],
  [/export/i, { ...base, history: [said("Maya", "who's doing the export?")], question: "ill take the export page, starting tonight" }],
  // Nothing noted yet: what they said earlier counts too, theirs only.
  [/librar|upgrade/i, { ...base, teammates: has(), history: [said("Sam", "testing the library upgrade in a separate copy rn"), said("Maya", "ok im doing the invoices"), said("Sam", "lol")], question: "wat dat pfp" }],
  [null, { ...base, question: "wat dat pfp" }],
  [null, { ...base, question: "lmao true" }],
  [null, { ...base, question: "im so tired bro, exam tomorrow" }],
  [null, { ...base, question: "maya u eating later?" }],
  [null, { ...base, question: "what's left to do before launch?" }],
  [null, { ...base, question: "Let me know when I can connect" }],
  [null, { ...base, history: [said("Maya", "i'll finish the invoices page tonight")], question: "ok nice" }],
  [null, { ...base, teammates: has("Sam is testing the library upgrade in a separate copy and nobody should touch the packages until it is done."), question: "yeah still testing that library upgrade, dont touch the packages" }],
  [null, { ...base, teammates: has(), history: [said("Maya", "im moving the bookings to the new system"), said("Sam", "cool")], question: "haha ok" }],
];
const todo = [0, 1].flatMap((round) => cases.map(([want, job]) => ({ round, want, job })));
let bad = 0;
async function worker() {
  for (let c; (c = todo.shift());) {
    const r = worthHearing(c.job) ? await ask({ claude: findClaude(), cwd: empty, model: process.env.LISTEN_MODEL || "haiku", timeoutMs: 60000, prompt: heardPrompt(c.job), system: heardSystem(c.job), tools: "" }) : null;
    const notes = r ? readHeard(r.result) : [], all = notes.join(" | ");
    const ok = c.want ? c.want.test(all) && /sam/i.test(all) && !/maya (is|will|decided|wants)/i.test(all) : !notes.length;
    if (!ok) bad++;
    console.log(`${ok ? "ok   " : "WRONG"} "${c.job.question}" -> ${all || "(none)"}`);
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
console.log(`${cases.length * 2 - bad} of ${cases.length * 2} right`);
process.exit(bad ? 1 : 0);
