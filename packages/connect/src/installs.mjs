// Nothing is installed on a person's computer without asking them, as Claude Code asks before it runs something.
//
// Some things the AIs do need a program this computer may not have: ffmpeg and a speech model to watch a video, a
// downloader for a video link, Poppler for a long PDF, a terminal library for the terminal window, a browser for
// "Let it open pages". The computer's own copy is used whenever it has one, with nothing asked. Otherwise the
// computer's owner is shown a card for the feature, with every program in it (what it is, how big, where it comes
// from, its licence): Allow once, Always allow, or Deny. Nothing is fetched until they say yes, and what is fetched
// comes only from the pinned, fingerprint-checked sources each program names.
//
// What they chose is kept on this computer (~/.longtable/installs.json), so it holds for every table it serves:
//   always: fetched (and fetched again after an update) without asking
//   never:  never asked again; the AI says it cannot
//   (none): asked when it is needed, at most once a day after a Deny
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home, log } from "./store.mjs";

export const PROGRAMS = {
  ffmpeg: { name: "ffmpeg", what: "Takes the pictures and the sound out of videos and recordings.", mb: 64, from: "npm (@ffmpeg-installer)", url: "https://ffmpeg.org", licence: "LGPL / GPL" },
  speech: { name: "sherpa-onnx", what: "Runs the speech model on this computer, so what is said is written out here and never sent anywhere.", mb: 23, from: "npm (sherpa-onnx-node)", url: "https://github.com/k2-fsa/sherpa-onnx", licence: "Apache-2.0" },
  whisper: { name: "Whisper base", what: "OpenAI's speech-to-text model, the part that turns speech into words.", mb: 153, from: "Hugging Face", url: "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base", licence: "MIT" },
  vad: { name: "Silero voice detector", what: "Finds where someone is speaking, so silence is skipped.", mb: 2, from: "Hugging Face", url: "https://github.com/snakers4/silero-vad", licence: "MIT" },
  ytdlp: { name: "yt-dlp", what: "Downloads a video from the site it is on, so it can be watched here. Sites such as YouTube do not allow downloaders in their terms.", mb: 18, from: "GitHub (yt-dlp releases)", url: "https://github.com/yt-dlp/yt-dlp", licence: "Unlicense" },
  deno: { name: "Deno", what: "Runs the small check YouTube asks for before it hands a video over.", mb: 97, from: "npm (@deno)", url: "https://deno.com", licence: "MIT" },
  poppler: { name: "Poppler", what: "Turns PDF pages into pictures and text, so a long PDF can be read page by page.", mb: 103, from: "GitHub (poppler-windows)", url: "https://poppler.freedesktop.org", licence: "GPL-2.0" },
  pty: { name: "node-pty", what: "Lets the terminal window run your own shell, as a real terminal does.", mb: 12, from: "npm (@lydell/node-pty)", url: "https://github.com/microsoft/node-pty", licence: "MIT" },
  playwright: { name: "Playwright MCP", what: "Lets your Claude open and read web pages in a browser of its own.", mb: 15, from: "npm (@playwright/mcp)", url: "https://github.com/microsoft/playwright-mcp", licence: "Apache-2.0" },
};

export const FEATURES = {
  recordings: { title: "Watch and hear recordings", why: "to watch videos and hear recordings and voice notes", programs: ["ffmpeg", "speech", "whisper", "vad"] },
  links: { title: "Watch video links", why: "to watch videos people link to", programs: ["ytdlp", "deno"], with: ["recordings"] },
  pdfs: { title: "Read long PDFs", why: "to read long PDFs page by page", programs: ["poppler"] },
  terminal: { title: "Terminal", why: "to open the terminal", programs: ["pty"] },
  pages: { title: "Open web pages", why: "to let your Claude open web pages", programs: ["playwright"] },
};
const featureOf = (program) => Object.keys(FEATURES).find((f) => FEATURES[f].programs.includes(program));

// Each program says where it is: "own" (the computer's own copy), "ours" (fetched by Longtable), or null (not here);
// whether there is a build of it for this computer at all; and what to delete when it is removed. Registered by the
// module that fetches it.
const where = {};
export function register(program, { present, available, paths }) { where[program] = { present, available: available || (() => true), paths: paths || (() => []) }; }
export const presence = (program) => { try { return where[program]?.present() ?? null; } catch { return null; } };
const available = (program) => { try { return where[program] ? where[program].available() : true; } catch { return false; } };

// Whether a program runs from PATH, asked at most every ten minutes.
const onPathSeen = new Map();
export function onPath(cmd, args) {
  const was = onPathSeen.get(cmd);
  if (was && Date.now() - was.at < 10 * 60 * 1000) return was.ok;
  const ok = spawnSync(cmd, args, { windowsHide: true, timeout: 15000 }).status === 0;
  onPathSeen.set(cmd, { ok, at: Date.now() });
  return ok;
}

// What the person chose, per feature, kept on this computer.
const FILE = () => join(home, "installs.json");
function read() { try { const o = JSON.parse(readFileSync(FILE(), "utf8")); return o && typeof o === "object" ? o : {}; } catch { return {}; } }
function write(o) { try { writeFileSync(FILE(), JSON.stringify(o, null, 2)); } catch (e) { log(`installs: could not keep what was chosen: ${e.message}`); } }
export const choiceOf = (feature) => { const c = read().choices?.[feature]; return c === "always" || c === "never" ? c : null; };
export function choose(feature, choice) {
  if (!FEATURES[feature]) return;
  const o = read();
  o.choices = { ...(o.choices || {}) };
  if (choice === "always" || choice === "never") o.choices[feature] = choice; else delete o.choices[feature];
  write(o);
  if (choice === "never") granted.delete(feature);
}

// Allowed for as long as this connection runs (Allow once), or always. A process the connection starts for a run (its
// approval server) is handed what was allowed once, in LT_GRANTED.
const granted = new Set(String(process.env.LT_GRANTED || "").split(",").filter((f) => FEATURES[f]));
export const grantedNow = () => [...granted].join(",");
export function grant(feature, always = false) {
  for (const f of [feature, ...(FEATURES[feature]?.with || [])]) { granted.add(f); if (always) choose(f, "always"); }
}
const allowed = (feature) => granted.has(feature) || choiceOf(feature) === "always";

// The error a fetcher throws when its feature has not been allowed: the job asks, or says it could not.
export class NeedsInstall extends Error {
  constructor(feature) { super(`${FEATURES[feature]?.title || feature} is not set up on this computer`); this.feature = feature; }
}
// Called by every fetcher before it downloads anything.
export function mayFetch(program) {
  const feature = featureOf(program);
  if (!feature) throw new Error(`no feature holds ${program}`);
  if (process.env.LONGTABLE_INSTALLS === "allow") return; // tests that fetch on purpose
  if (!allowed(feature)) throw new NeedsInstall(feature);
}

// The programs of a feature (and the features it needs) that are not on this computer.
export function missing(feature) {
  const out = [];
  for (const f of [feature, ...(FEATURES[feature]?.with || [])]) for (const p of FEATURES[f].programs) if (!presence(p) && !out.includes(p)) out.push(p);
  return out;
}
// What a feature needs before it can be used: "ready", "allowed" (missing but may be fetched), "never", "ask", or
// "unavailable" (no build of a missing program for this computer, so there is nothing to ask about).
export function status(feature) {
  const lack = missing(feature);
  if (!lack.length) return "ready";
  if (!lack.every(available)) return "unavailable";
  const all = [feature, ...(FEATURES[feature]?.with || [])];
  if (all.some((f) => choiceOf(f) === "never")) return "never";
  if (all.every(allowed)) return "allowed";
  return "ask";
}
// After a Deny, asked again at most once a day.
export function deniedLately(feature, now = Date.now()) { const t = read().denied?.[feature]; return typeof t === "number" && now - t < 24 * 3600 * 1000; }
export function denied(feature, now = Date.now()) { const o = read(); o.denied = { ...(o.denied || {}), [feature]: now }; write(o); }

// Said to the AI (and through it to the people) when a feature is not here: plainly, so it never pretends to try.
export function whyNot(feature) {
  const what = { recordings: "watching videos and hearing recordings", links: "watching video links", pdfs: "reading long PDFs page by page", terminal: "the terminal", pages: "opening web pages" }[feature] || FEATURES[feature]?.title || feature;
  const st = status(feature);
  if (st === "never") return `${what} is turned off on this computer by its owner`;
  if (st === "unavailable") return `${what} needs a program this computer has no build of`;
  if (deniedLately(feature)) return `${what} is not set up on this computer: installing what it needs was declined (it can be allowed in the AI's window under "On this computer", or when it is asked next)`;
  return `${what} is not set up on this computer: its owner was asked whether to install what it needs, and has not said yes yet`;
}

// What the card shows: the feature, and each program it would fetch.
export function card(feature, { who = null, why = null } = {}) {
  const programs = missing(feature).map((p) => ({ id: p, ...PROGRAMS[p] }));
  return { feature, title: FEATURES[feature].title, why: why || FEATURES[feature].why, who, mb: programs.reduce((n, p) => n + p.mb, 0), programs };
}

// For the person's AI window: every feature, where its programs are, and what they chose.
export function report() {
  const out = {};
  for (const [f, d] of Object.entries(FEATURES)) {
    const at = d.programs.map(presence);
    const state = at.every((a) => a === "own") ? "own" : at.every(Boolean) ? "ours" : at.some((a) => a === "ours") ? "partial" : "none";
    out[f] = { state, choice: choiceOf(f) || "ask", mb: d.programs.filter((p, i) => at[i] === "ours").reduce((n, p) => n + PROGRAMS[p].mb, 0) };
  }
  return out;
}

// Removes what Longtable fetched for a feature (never the computer's own copies), and forgets Always allow.
export function remove(feature) {
  if (!FEATURES[feature]) return 0;
  let n = 0;
  for (const p of FEATURES[feature].programs) {
    if (presence(p) !== "ours") continue;
    for (const path of where[p]?.paths() || []) { try { rmSync(path, { recursive: true, force: true }); n++; } catch (e) { log(`installs: could not remove ${path}: ${e.message}`); } }
  }
  granted.delete(feature);
  choose(feature, null);
  log(`installs: removed ${FEATURES[feature].title}`);
  return n;
}

// A program with no folder of its own (Playwright, kept in npm's own cache) is marked here once it was fetched.
export function markFetched(program) { const o = read(); o.fetched = { ...(o.fetched || {}), [program]: Date.now() }; write(o); }
export const wasFetched = (program) => !!read().fetched?.[program];
export function forgetFetched(program) { const o = read(); if (o.fetched) delete o.fetched[program]; write(o); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Asks the computer's owner on a card, and with `wait` waits for their answer (their own request); without it the card
// stays for them and the run goes on without. True when the feature may be used now.
export async function askFor(feature, { ask, answer, wait = false, stopped = () => false, who = null, why = null, every = 2000 }) {
  const st = status(feature);
  if (st === "ready" || st === "allowed") return true;
  if (st !== "ask") return false;
  if (!wait && deniedLately(feature)) return false;
  let id;
  try { id = await ask(card(feature, { who, why })); } catch (e) { log(`installs: could not ask about ${FEATURES[feature].title}: ${e.message}`); return false; }
  if (!wait || !id) return false;
  log(`installs: waiting for an answer about ${FEATURES[feature].title}`);
  for (;;) {
    if (stopped()) return false;
    await sleep(every);
    let a;
    try { a = await answer(id); } catch (e) { log(`installs: could not read the answer: ${e.message}`); continue; }
    if (a?.status === "allowed") { grant(feature, !!a.always); log(`installs: ${FEATURES[feature].title} allowed${a.always ? " always" : " once"}`); return true; }
    if (a && a.status !== "waiting") { denied(feature); log(`installs: ${FEATURES[feature].title} declined`); return false; }
  }
}

// A change made in the person's AI window (Always allow, Ask, Never, Remove), carried out on this computer.
export function apply(changes) {
  for (const [feature, what] of Object.entries(changes || {})) {
    if (!FEATURES[feature]) continue;
    if (what === "remove") remove(feature);
    else if (what === "always" || what === "never") choose(feature, what);
    else if (what === "ask") choose(feature, null);
  }
}
