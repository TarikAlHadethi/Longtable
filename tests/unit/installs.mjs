// Nothing is installed on a person's computer without asking them: their own copy first, then a card for the whole
// feature (every program in it), Allow once, Always allow or Deny, and their choices kept on the computer.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "lt-installs-"));
process.env.LONGTABLE_HOME = join(scratch, "home");
mkdirSync(process.env.LONGTABLE_HOME, { recursive: true });
// The computer's own ffmpeg and Deno are left out, so the checks see a computer that has none.
process.env.LONGTABLE_FFMPEG = "fetch";
process.env.LONGTABLE_DENO = "fetch";
process.env.LONGTABLE_YTDLP = "fetch";
delete process.env.LONGTABLE_INSTALLS;
const I = await import("../../packages/connect/src/installs.mjs");
const media = await import("../../packages/connect/src/media.mjs");
await import("../../packages/connect/src/documents.mjs");
await import("../../packages/connect/src/pty.mjs");

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "pass" : "FAIL"}  ${name}`); if (!ok) { failed++; if (got !== undefined) console.log("      got:", JSON.stringify(got).slice(0, 400)); } };

try {
  // A made-up program for the choices, with its own folder, so nothing real is fetched or removed.
  I.FEATURES.test = { title: "A test feature", why: "to test", programs: ["thing"] };
  I.PROGRAMS.thing = { name: "Thing", what: "Does a thing.", mb: 7, from: "npm (thing)", url: "https://example.com/thing", licence: "MIT" };
  const thingAt = join(process.env.LONGTABLE_HOME, "thing");
  let own = false;
  I.register("thing", { present: () => (own ? "own" : existsSync(thingAt) ? "ours" : null), paths: () => [thingAt] });

  check("nothing here: it asks", I.status("test") === "ask", I.status("test"));
  let threw = null;
  try { I.mayFetch("thing"); } catch (e) { threw = e; }
  check("and nothing may be fetched before a yes", threw instanceof I.NeedsInstall && threw.feature === "test", threw?.message);

  const c = I.card("test", { who: "Ibrahim" });
  check("the card names the feature, who asked, and the size", c.title === "A test feature" && c.who === "Ibrahim" && c.mb === 7, c);
  check("and every program in it, with what it is, where from and its licence", c.programs.length === 1 && c.programs[0].what === "Does a thing." && c.programs[0].url && c.programs[0].licence === "MIT", c.programs);

  own = true;
  check("the computer's own copy: ready, nothing asked", I.status("test") === "ready");
  own = false;

  // A teammate's request: the card is posted and the run goes on without waiting.
  let asked = 0;
  const ok1 = await I.askFor("test", { wait: false, ask: async () => { asked++; return "a1"; }, answer: async () => ({ status: "waiting" }) });
  check("a teammate's request posts the card and goes on without", ok1 === false && asked === 1);

  // Their own request waits: Deny.
  const ok2 = await I.askFor("test", { wait: true, every: 5, ask: async () => "a2", answer: async () => ({ status: "denied" }) });
  check("their own request waits, and a Deny says no", ok2 === false && I.status("test") === "ask");
  check("after a Deny it is not asked again for a day on others' requests", I.deniedLately("test"));
  const quiet = await I.askFor("test", { wait: false, ask: async () => { asked++; return "a3"; }, answer: async () => ({}) });
  check("so a teammate's request does not ask again", quiet === false && asked === 1, asked);

  // Allow once: allowed for this run of the connection, not remembered.
  let polls = 0;
  const ok3 = await I.askFor("test", { wait: true, every: 5, ask: async () => "a4", answer: async () => (++polls < 3 ? { status: "waiting" } : { status: "allowed", always: false }) });
  check("Allow once: it waits for the answer, then may fetch", ok3 === true && polls === 3 && I.status("test") === "allowed");
  let fine = true;
  try { I.mayFetch("thing"); } catch { fine = false; }
  check("and the fetcher is let through", fine);
  check("Allow once is not remembered on the computer", I.choiceOf("test") === null);
  check("a process the connection starts is handed it", I.grantedNow().split(",").includes("test"));

  // Always allow, and the list in the AI window.
  I.grant("test", true);
  check("Always allow is kept on the computer", I.choiceOf("test") === "always");
  mkdirSync(thingAt, { recursive: true });
  writeFileSync(join(thingAt, "x"), "1");
  const rep = I.report();
  check("the window's list: installed by Longtable, its size and the choice", rep.test?.state === "ours" && rep.test.mb === 7 && rep.test.choice === "always", rep.test);

  // Changed in the window: Never, then Remove.
  I.apply({ test: "never" });
  check("Never: not asked again, the AI says it is off", I.status("test") === "ready" || I.choiceOf("test") === "never");
  I.apply({ test: "remove" });
  check("Remove takes away what Longtable fetched, and forgets the choice", !existsSync(thingAt) && I.choiceOf("test") === null && I.status("test") === "ask");
  I.choose("test", "never");
  check("with Never and nothing here, it is never asked", I.status("test") === "never" && (await I.askFor("test", { wait: true, ask: async () => { throw new Error("asked"); }, answer: async () => ({}) })) === false);
  check("and the AI is told plainly why", /turned off/.test(I.whyNot("test")));
  I.apply({ test: "ask" });

  // The real fetchers refuse before any download.
  let ff = null;
  try { await media.ffmpegPath(); } catch (e) { ff = e; }
  check("ffmpeg is never fetched without a yes", ff instanceof I.NeedsInstall && ff.feature === "recordings", ff?.message);
  let yt = null;
  try { await media.ytdlpPath(); } catch (e) { yt = e; }
  check("nor yt-dlp", yt instanceof I.NeedsInstall && yt.feature === "links", yt?.message);
  check("a video link needs watching recordings too", I.missing("links").includes("ffmpeg") && I.missing("links").includes("ytdlp"));
  check("every real feature has a card with programs and sizes", ["recordings", "links", "pdfs", "terminal", "pages"].every((f) => I.FEATURES[f] && I.FEATURES[f].programs.every((p) => I.PROGRAMS[p]?.mb > 0 && /^https:\/\//.test(I.PROGRAMS[p].url))));
  check("the terminal library that comes with the package counts as here", I.report().terminal.state === "own", I.report().terminal);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
