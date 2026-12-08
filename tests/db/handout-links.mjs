// A handout's frame only ever shows that handout (8 Dec 2026, his words: "if u press a button in an artifact it does
// this, this can NEVER happen again": a contents link loaded Longtable's sign-in inside the handout). Links within the
// page scroll there, web links open in a new tab, everything else does nothing, and a page that sends its own frame
// away is put back.
//
//   node tests/db/handout-links.mjs

import { execFileSync } from "node:child_process";
import { launch, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];

const HTML = `<h1 id="top">Study guide</h1>
<nav><a id="l-part" href="#part2">Part two</a> <a id="l-name" href="#old">Old anchor</a> <a id="l-rel" href="notes.html">Notes</a>
<a id="l-root" href="/t/whatever">Root</a> <a id="l-web" href="https://example.com/guide">Web</a> <a id="l-js" href="javascript:void(0)">Script</a>
<button id="b-leave" onclick="location.href='/'">Leave by script</button></nav>
<div style="height:2400px"></div><h2 id="part2">Part two here</h2><a name="old"></a><div style="height:2400px"></div>`;

const browser = await launch();
try {
  const owner = await startTable(browser, `links-${run}@example.test`, "Links", "Maya");
  const p = owner.page;
  await p.setViewportSize({ width: 1400, height: 900 });
  const table = p.url().match(/\/t\/([0-9a-f-]+)/)[1];
  const page = sql(`insert into public.pages (table_id, chat_id, title) select '${table}', id, 'Study guide' from public.chats where table_id = '${table}' and is_general returning id`);
  sql(`insert into public.page_versions (page_id, table_id, n, html) values ('${page}', '${table}', 1, $h$${HTML}$h$)`);
  await p.reload();
  await p.waitForSelector("[data-testid=handouts] >> text=Study guide", { timeout: 20000 });
  await p.click("[data-testid=handouts] >> text=Study guide");
  await p.waitForSelector("[data-testid=page-frame]", { timeout: 10000 });
  await sleep(1200);
  const inside = async () => (await (await p.$("[data-testid=page-frame]")).contentFrame());
  const shows = async () => { const f = await inside(); return f ? await f.evaluate(() => ({ h1: document.querySelector("h1")?.textContent || "", signIn: /Sign in to Longtable/.test(document.body?.innerText || ""), y: Math.round(scrollY) })).catch(() => ({ h1: "", signIn: false, y: 0 })) : { h1: "" }; };

  await (await inside()).click("#l-part");
  await sleep(1200);
  let now = await shows();
  check("a link to a part of the handout scrolls there and the handout stays", now.h1 === "Study guide" && !now.signIn && now.y > 1500, now);
  await (await inside()).evaluate(() => scrollTo(0, 0));
  await (await inside()).click("#l-name");
  await sleep(1200);
  now = await shows();
  check("a link to an old-style named anchor scrolls there too", now.h1 === "Study guide" && now.y > 1500, now);

  for (const id of ["#l-rel", "#l-root", "#l-js"]) {
    await (await inside()).evaluate(() => scrollTo(0, 0));
    await (await inside()).click(id);
    await sleep(900);
    now = await shows();
    check(`a ${id.slice(3)} link does nothing: the handout stays, never the site`, now.h1 === "Study guide" && !now.signIn, now);
  }

  const opened = owner.context.waitForEvent("page", { timeout: 5000 }).catch(() => null);
  await (await inside()).click("#l-web");
  const tab = await opened;
  const where = tab ? tab.url() : null;
  if (tab) await tab.close();
  now = await shows();
  check("a web link opens in a new tab, and the handout stays", /example\.com\/guide/.test(where || "") && now.h1 === "Study guide", { where, now });

  await (await inside()).click("#b-leave");
  await sleep(2500);
  now = await shows();
  check("a page that sends its own frame away is put back", now.h1 === "Study guide" && !now.signIn, now);
  check("the room itself never moved", new URL(p.url()).pathname === `/t/${table}`, p.url());
} catch (e) {
  results.error = String(e?.stack || e).slice(0, 800);
} finally {
  await browser.close();
}
console.log(JSON.stringify(results, null, 2));
const failed = Object.values(results.checks).filter((v) => v !== "pass").length + (results.error ? 1 : 0);
console.log(`${Object.keys(results.checks).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
