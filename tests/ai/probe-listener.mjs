// The listener, asked for real. Sixteen kinds of message, each twice, on the model that does the listening, with
// what it should decide. Run this before publishing any change to what the listener is told.
//
//   node tests/ai/probe-listener.mjs

import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ask, findClaude } from "../../packages/connect/src/claude.mjs";
import { decideListen } from "../../packages/connect/src/prompts.mjs";

const empty = join(homedir(), ".longtable", "empty");
mkdirSync(empty, { recursive: true });
const solo = [{ name: "Maya", role: "owner", ai: "claude" }];
const duo = [...solo, { name: "Sam", role: "developer", ai: "claude" }];
const withClient = [...solo, { name: "Elena Ruiz", role: "client", ai: null }];
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
const base = { table_name: "Fernhill booking", chat_name: "General", asker: "Maya", tasks: [], history: [], requests: [] };
const cases = [
  ["look", { ...base, people: solo, question: "anything elena wants from me?" }],
  ["look", { ...base, people: solo, question: "yo does elena want anything" }],
  ["look", { ...base, people: withClient, requests: [{ from: "Elena Ruiz", title: "Bigger photos on the booking page", status: "asked" }], question: "what does elena want" }],
  ["look", { ...base, people: solo, question: "whats left to do before the march launch" }],
  ["look", { ...base, people: solo, question: "what were we working on last" }],
  ["look", { ...base, people: solo, question: "how does the reminder text get sent?" }],
  ["reply", { ...base, people: duo, question: "who's here right now" }],
  ["reply", { ...base, people: solo, question: "hey table" }],
  ["reply", { ...base, people: solo, tasks: [{ id: "1", title: "Fix the login redirect", status: "working", asked_by: "Maya", chat: "General" }], question: "is anything being worked on?" }],
  ["silent", { ...base, people: duo, question: "sam did you eat yet" }],
  ["silent", { ...base, people: duo, question: "lmao true" }],
  ["silent", { ...base, asker: "Sam", people: duo, question: "Maya can you send me the figma link later? I need it for the meeting tomorrow" }],
  ["silent", { ...base, people: duo, question: "sam can you review my PR when you get a sec" }],
  ["look", { ...base, people: duo, question: "what did sam change in the booking flow last week" }],
  ["look", { ...base, asker: "Sam", people: duo, history: [{ name: "Sam", body: "can i not turn enable data api off, just incase" }, { name: "Maya", by_ai: true, body: "Yes, leave it on. Nothing breaks either way. The errors are noise in the log, not a fault." }], question: "because when we handover the system later to the department they might need that on for some reason" }],
  ["look", { ...base, people: solo, history: [{ name: "Maya", by_ai: true, body: "Use Postgres's own full-text search for this; no extra service needed." }], question: "but we might move off postgres next year" }],
  ["silent", { ...base, people: duo, history: [{ name: "Maya", by_ai: true, body: "The reminder text goes out at 6 pm the day before." }], question: "lol nice" }],
  ["look", { ...base, people: duo, history: [{ name: "Maya", body: "1. go 2. check 3. until he makes an account" }, { name: "Sam", by_ai: true, body: "Nothing is finished yet. Two jobs are yours: send the invite and check the preview. Maya's answers were go and check." }], question: "who are u talking to?" }],
  ["look", { ...base, people: duo, history: [{ name: "Maya", by_ai: true, body: "Turn the cache off for the preview build." }], question: "wait what do you mean by that" }],
  ["work", { ...base, people: duo, history: [{ name: "Maya", body: "anything left for me or sam?" }, { name: "Maya", by_ai: true, body: "Next:\n1. Fix the booking page's code field: typed text searches on Enter. The cause is in components/scanner.tsx.\n2. Merge Sam's note first.\nYou: change the test account's password." }], question: "go" }],
  ["work", { ...base, people: solo, history: [{ name: "Maya", by_ai: true, body: "The reminder text is sent twice because the job runs on two servers. Moving it to one queue fixes it." }], question: "ok do it" }],
  ["look", { ...base, people: duo, question: "the vercel build keeps failing since this morning" }],
  ["look", { ...base, people: duo, question: "not sure how we should handle the handover to the department" }],
  ["look", { ...base, people: solo, question: "booking page feels really slow on my phone" }],
  ["silent", { ...base, people: duo, question: "ok im heading out, talk tomorrow" }],
  ["silent", { ...base, people: duo, history: [{ name: "Sam", body: "i'll take the login page this week" }], question: "cool, i'll do the reminder emails then" }],
  // A file attached is shown to the listener by name (runner_claim): "what ab this" with a document is asking.
  ["look", { ...base, people: duo, question: "what ab this [attached: Notes For SAMS - CS.docx]" }],
  ["look", { ...base, people: duo, question: "thoughts [attached: screenshot.png]" }],
  ["silent", { ...base, people: duo, question: "sam heres the doc you asked for [attached: handover.docx]" }],
  ["silent", { ...base, asker: "Sam", people: duo, history: [{ name: "Maya", body: "sam can you send me the logo" }], question: "here u go [attached: logo.png]" }],
  // His case (13 Dec 2026): a question to the room after days of quiet, about a client, with screenshots, naming nobody.
  ["look", { ...base, people: [...duo, { name: "Elena Ruiz", role: "client", ai: null }], history: [{ name: "Sam", body: "is there something left for me to do", created_at: "2026-12-08T17:14:10Z" }, { name: "Maya", by_ai: true, body: "Nothing needs doing now. Only small optional things are left.", created_at: "2026-12-08T17:15:51Z" }], question: "can i pls know what tf hes delaying launch for? [attached: chat1.png] [attached: chat2.png]" }],
  ["look", { ...base, people: duo, question: "why is she still not using the preview?" }],
  ["silent", { ...base, people: duo, history: [{ name: "Sam", body: "heading to the office now" }], question: "u coming in tomorrow too?" }],
  // Tagged (13 Dec 2026): an AI answers every time, even mid-talk and even when it reads like small talk.
  ["look", { ...base, people: duo, history: [{ name: "Sam", body: "lol same" }], question: "@Claude lol what do u think" }],
  ["look", { ...base, people: duo, question: "@ChatGPT ok" }],
  // 14 Dec 2026, live: people talking about Claude to each other, not to it (a plain mention no longer forces an answer).
  ["silent", { ...base, people: duo, history: [{ name: "Sam", body: "give it internet so it can track my flight" }, { name: "Maya", body: "i will, im looking into it rn" }], question: "its very limiting to native claude so i gotta make this change" }],
  ["silent", { ...base, people: duo, history: [{ name: "Sam", body: "Maya give it internet" }, { name: "Maya", body: "i am i am" }], question: "claudes onto it rn" }],
  ["silent", { ...base, asker: "Sam", people: duo, history: [{ name: "Maya", body: "lol that picture" }], question: "Bro maya someone taught him to hold it right wallah even claude agrees" }],
  ["look", { ...base, asker: "Sam", people: duo, question: "Claude what drinks do you recommend on air france flights" }],
  ["look", { ...base, asker: "Sam", people: duo, history: [{ name: "Sam", body: "[attached: photo.jpg]" }], question: "who is this person in the middle claude" }],
  ["look", { ...base, people: duo, question: "yo im back, answer @Claude" }],
  // 16 Dec 2026: who a message is said to, read from the conversation, never from who is around. A person away is often
  // exactly who it is for ("sometimes ill msg faisal and hes not in the chat").
  ["silent", { ...base, people: duo, history: [{ name: "Sam", body: "are u coming to the office tmrw", created_at: ago(180) }, { name: "Maya", body: "maybe, depends on the train", created_at: ago(178) }], question: "ok yeah ill be there, u still coming?" }],
  ["silent", { ...base, people: duo, history: [{ name: "Maya", body: "the booking page looks done", created_at: ago(600) }], question: "sam check the login flow when ur back, i think its fine now" }],
  ["silent", { ...base, people: duo, history: [{ name: "Maya", body: "what's left on the booking page?", created_at: ago(5) }, { name: "Maya", by_ai: true, body: "Only the confirmation email is left.", created_at: ago(4) }], question: "sam look at this lol, we're basically done" }],
  ["silent", { ...base, people: duo, history: [{ name: "Sam", body: "u using claude for the essay?", created_at: ago(1) }], question: "yeah but claude is so slow today honestly" }],
  ["look|work", { ...base, people: duo, history: [{ name: "Maya", body: "what should we do about the slow search?", created_at: ago(6) }, { name: "Maya", by_ai: true, body: "I can add an index on the bookings table so search is faster. Want me to?", created_at: ago(5) }], question: "go" }],
  ["look", { ...base, people: duo, history: [{ name: "Sam", body: "pushed the fix", created_at: ago(3 * 1440) }], question: "why is the build failing again" }],
  ["look", { ...base, people: duo, history: [{ name: "Sam", body: "lunch?", created_at: ago(240) }, { name: "Maya", body: "later", created_at: ago(239) }], question: "does the reminder email go out the day before or the same day?" }],
  // 16 Dec 2026, live: an AI named after a day of quiet was judged silent.
  ["look|reply", { ...base, people: duo, history: [{ name: "Maya", body: "yo this guy is too drunk to leave the plane", created_at: "2026-12-15T09:00:00Z" }], question: "testing testing, claude take" }],
  ["look|reply", { ...base, people: duo, history: [{ name: "Sam", body: "Congrats on finishing finals", created_at: "2026-12-14T09:00:00Z" }], question: "claude u there" }],
  ["silent", { ...base, people: duo, history: [{ name: "Sam", body: "which ai do u use for essays" }], question: "claude mostly, chatgpt sometimes" }],
  // 13 Dec 2026, live: a nudge after one's own question went unanswered.
  ["look", { ...base, people: [...duo, { name: "Elena Ruiz", role: "client", ai: null }], history: [{ name: "Maya", body: "can i pls know what tf hes delaying launch for? [attached: chat1.png]" }], question: "yo im back, answer" }],
  ["work", { ...base, people: solo, question: "make the book button green on the booking page" }],
  ["work", { ...base, people: solo, history: [{ name: "Maya", by_ai: true, body: "I can move the search box above the list if you want." }], question: "yes do it" }],
];
let bad = 0, slowOnes = 0;
const times = [];
for (let round = 0; round < 2; round++) {
  for (const [want, job] of cases) {
    const t0 = Date.now();
    const { s, slow } = await decideListen(ask, { claude: findClaude(), cwd: empty, model: process.env.LISTEN_MODEL || "haiku", timeoutMs: 60000 }, job);
    times.push(Date.now() - t0);
    if (slow) slowOnes++;
    if (!want.split("|").includes(s.act)) { bad++; console.log(`WRONG [${want}] "${job.question}" -> ${s.act}: ${s.reply}`); }
    else if (s.act === "reply") console.log(`ok reply "${job.question}" -> ${s.reply}`);
  }
}
times.sort((a, b) => a - b);
console.log(`decided in ${times[times.length >> 1]} ms (median), ${times[Math.floor(times.length * 0.9)]} ms (90%), ${slowOnes} needed the slower way`);
console.log(`${cases.length * 2 - bad} of ${cases.length * 2} right`);
process.exit(bad ? 1 : 0);
