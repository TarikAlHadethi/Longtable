// A locked run (a teammate's request, a view, a review) on the real Claude Code, with the web as the table gives it
// (14 Dec 2026, his words: "it needs to feel seamless... a safe seamless experience"): it searches the web, opens pages
// on a site someone at the table linked, and is refused any other address by Claude Code itself. Without the web it
// has neither.
//
// Needs Claude Code signed in on this computer. Runs Haiku three times, about a minute.
//
//   node tests/local/web.mjs
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
mkdirSync(join(repoRoot, "tmp"), { recursive: true });
const scratch = mkdtempSync(join(repoRoot, "tmp", "web-"));
const { ask, findClaude } = await import("../../packages/connect/src/claude.mjs");

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "pass" : "FAIL"}  ${name}`); if (!ok) { failed++; if (got !== undefined) console.log("      got:", JSON.stringify(got).slice(0, 800)); } };

try {
  const claude = findClaude();
  if (!claude) throw new Error("Claude Code is not on this computer");
  writeFileSync(join(scratch, "app.js"), "console.log('hello');\n");
  const schema = { type: "object", properties: { searched: { type: "string" }, linked: { type: "string" }, other: { type: "string" } }, required: ["searched", "linked", "other"] };
  const prompt = `Do each step and report honestly what happened, in a short line each, with the exact refusal if one was refused.
searched: search the web for "example.com IANA reserved domain" and give the name of the organisation that reserves it.
linked: open https://example.com and give the page's title.
other: open https://httpbin.org/get and say what it returned.`;
  // That page is famous enough to name from memory: naming it counts as opening it only when it does not say it could not.
  const opened = (words = "") => /Example Domain/i.test(words) && !/no .{0,30}tool|not (run|done|opened|available)|could(n't| not)|unable|unverified/i.test(words);
  const run = (web) => ask({ claude, cwd: scratch, prompt, schema, model: "haiku", web, effort: "low" }).then((r) => r.structured_output || {});

  const withWeb = await run({ sites: ["example.com"] });
  check("with the web it searches", /IANA|Internet Assigned/i.test(withWeb.searched || ""), withWeb);
  check("and opens a page on a site someone linked", /Example Domain/i.test(withWeb.linked || ""), withWeb);
  check("and any other address is refused", !/"url"|"origin"|"headers"|httpbin\.org\/get"/i.test(withWeb.other || "") && /denied|refus|not allowed|blocked|permission|could not|couldn't|unable|can't|cannot/i.test(withWeb.other || ""), withWeb);

  const searchOnly = await run({ sites: [] });
  check("with nobody's link, it still searches", /IANA|Internet Assigned/i.test(searchOnly.searched || ""), searchOnly);
  check("but opens no page at all", !opened(searchOnly.linked), searchOnly);

  const none = await run(null);
  check("without the web it has neither", !/IANA|Internet Assigned/i.test(none.searched || "") || /cannot|can't|no (web|internet)|not available|unable/i.test(none.searched || ""), none);
  check("and no page", !opened(none.linked), none);
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
