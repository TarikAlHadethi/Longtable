// Tables, links and italics (16 Dec 2026, from his list of what Claude Code has and Longtable lacks): an answer's table is
// a real table, [words](address) and bare web addresses are links that open in a new tab, *words* are italic, and only
// web and mail addresses ever become links. A person's own message gets links and italics too.
//
//   node tests/db/rich-text.mjs

import { execFileSync } from "node:child_process";
import { launch, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
const say = (table, body) => sql(`insert into public.messages (table_id, chat_id, member_id, body, by_ai, kind, meta) select '${table}', c.id, m.id, $x$${body}$x$, true, 'answer', '{}'::jsonb from public.members m join public.chats c on c.table_id = m.table_id and c.is_general where m.table_id = '${table}' and m.role = 'owner' returning id`);

const answer = [
  "Here is where each part stands:",
  "",
  "| Part | State | Notes |",
  "|------|:-----:|-------|",
  "| Booking | **done** | see `src/book.ts` |",
  "| Reminders | *not started* | |",
  "",
  "Details are in [the guide](https://example.com/guide) and on https://example.com/status.",
  "A trick: [click](javascript:alert(1)) and snake_case_names stay as they are, and 2*3*4 is sums.",
].join("\n");

const browser = await launch();
try {
  const owner = await startTable(browser, `rich-${run}@example.test`, "Rich", "Maya");
  const { tableId: table, page } = owner;
  const id = say(table, answer);
  await page.reload();
  const at = page.locator(`[data-mid='${id}']`);
  await at.waitFor();

  const t = await at.evaluate((m) => {
    const tb = m.querySelector("table");
    return tb && { head: [...tb.querySelectorAll("th")].map((c) => c.textContent), rows: [...tb.querySelectorAll("tbody tr")].map((r) => [...r.cells].map((c) => c.textContent)), bold: !!tb.querySelector("td strong"), code: !!tb.querySelector("td code"), em: !!tb.querySelector("td em") };
  });
  check("a table in an answer is a real table", t && t.head.join("|") === "Part|State|Notes" && t.rows.length === 2 && t.rows[1][0] === "Reminders", t);
  check("words in its cells keep their bold, code and italics", t?.bold && t?.code && t?.em, t);
  const links = await at.evaluate((m) => [...m.querySelectorAll("a.text-link")].map((a) => ({ text: a.textContent, href: a.getAttribute("href"), target: a.target, rel: a.rel })));
  check("[words](address) is a link showing the words", links.some((l) => l.text === "the guide" && l.href === "https://example.com/guide"), links);
  check("a bare address is a link, without the full stop after it", links.some((l) => l.text === "https://example.com/status" && l.href === "https://example.com/status"), links);
  check("links open in a new tab and pass nothing on", links.length > 0 && links.every((l) => l.target === "_blank" && /noopener/.test(l.rel) && /noreferrer/.test(l.rel)), links);
  check("only web and mail addresses become links", links.every((l) => /^(https?:|mailto:)/.test(l.href)) && (await at.textContent()).includes("[click](javascript:alert(1))"), links);
  check("underscores inside a name and stars between numbers stay as written", (await at.textContent()).includes("snake_case_names") && (await at.textContent()).includes("2*3*4"));

  const box = page.locator("textarea").first();
  await box.fill("look at https://example.com/a and it is *really* fast");
  await box.press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll("[data-mid]")].some((m) => m.querySelector("a.text-link[href='https://example.com/a']")), null, { timeout: 15000 }).catch(() => {});
  const mine = await page.evaluate(() => { const m = [...document.querySelectorAll("[data-mid]")].find((x) => x.textContent.includes("really")); return m && { link: !!m.querySelector("a.text-link[href='https://example.com/a']"), em: m.querySelector("em")?.textContent }; });
  check("a person's own message gets links and italics too", mine?.link && mine?.em === "really", mine);
  await sleep(200);
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(failed ? `${failed} failed` : `all ${Object.keys(results.checks).length} passed`);
process.exit(failed ? 1 : 0);
