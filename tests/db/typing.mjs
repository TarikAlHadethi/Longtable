// Someone typing: three bars in the colour of their picture over the box, for everyone else in that chat, in the order people
// started, gone when they stop (or after a quiet moment), never your own, and nothing in the page with nobody typing.
// Three real people in three browsers; no AI.
//
//   node --experimental-websocket tests/db/typing.mjs

import { execFileSync } from "node:child_process";
import { inviteLink, join, launch, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();

const browser = await launch();
try {
  const maya = await startTable(browser, `typing-${run}@example.test`, "Typing", "Maya");
  const t = maya.tableId;
  const sam = await join(browser, await inviteLink(maya.page, "developer"), `typing-sam-${run}@example.test`, "Sam");
  const ibrahim = await join(browser, await inviteLink(maya.page, "developer"), `typing-ib-${run}@example.test`, "Ibrahim");
  const id = (name) => sql(`select id from public.members where table_id = '${t}' and display_name = '${name}'`);
  const [samId, ibId] = [id("Sam"), id("Ibrahim")];
  // Bubble colours of their own, unlike their pictures, so the bars can only match one of the two.
  sql(`update public.members set bubble = null where table_id = '${t}' and bubble = 'blue'; update public.members set bubble = 'blue' where id = '${ibId}'`);
  sql(`update public.members set avatar = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' where id = '${samId}'`);
  for (const p of [maya.page, sam.page, ibrahim.page]) { await p.reload(); await p.waitForSelector("[data-live]", { timeout: 20000 }); }
  const typers = (p) => p.evaluate(() => [...document.querySelectorAll("[data-typer]:not([data-out])")].map((e) => e.getAttribute("data-typer")));
  const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(150); } return false; };
  const box = (p) => p.locator("textarea").first();

  check("with nobody typing, nothing of it is in the page", (await maya.page.locator("[data-testid=typing]").count()) === 0);
  await box(sam.page).pressSequentially("hello th", { delay: 40 });
  check("someone typing shows for the others at once", await until(async () => (await typers(maya.page)).join() === samId), await typers(maya.page));
  check("never for themselves", (await sam.page.locator("[data-testid=typing]").count()) === 0);
  await box(ibrahim.page).pressSequentially("one sec", { delay: 40 });
  check("a second one joins to the right, in the order they started", await until(async () => (await typers(maya.page)).join() === `${samId},${ibId}`), await typers(maya.page));
  // Their picture as the sidebar draws it (its circle, under any photo) and their bars: the very same colour.
  for (const [who, name] of [[samId, "Sam"], [ibId, "Ibrahim"]]) {
    const pair = await maya.page.evaluate(([who, name]) => {
      const row = [...document.querySelectorAll("aside button, aside div")].filter((e) => e.textContent.includes(name) && e.querySelector("[class*=avatar]")).at(-1);
      return { picture: row && getComputedStyle(row.querySelector("[class*=avatar]")).backgroundColor, bars: [...document.querySelectorAll(`[data-typer="${who}"] i`)].map((e) => getComputedStyle(e).backgroundColor) };
    }, [who, name]);
    check(`${name}'s bars are exactly the colour of their picture`, !!pair.picture && pair.bars.length === 3 && pair.bars.every((b) => b === pair.picture), pair);
  }
  const bar = await maya.page.locator(`[data-typer="${ibId}"] i`).first().evaluate((e) => getComputedStyle(e).animationName);
  check("their bars move", /typer-bar/.test(bar), bar);
  const rowHides = await maya.page.locator("[data-testid=typing]").evaluate((e) => getComputedStyle(e).overflow);
  check("they rise from behind the box's edge, never drawn below it", rowHides === "hidden", rowHides);
  {
    sql(`insert into public.messages (table_id, chat_id, member_id, body, by_ai, kind) select '${t}', id, '${samId}', 'An answer to line up with', true, 'answer' from public.chats where table_id = '${t}' and is_general`);
    await maya.page.waitForSelector("text=An answer to line up with");
    for (const vw of [1280, 1600, 1920]) {
      await maya.page.setViewportSize({ width: vw, height: 900 }); await sleep(800);
      const at = await maya.page.evaluate(() => {
        const z = parseFloat(getComputedStyle(document.body).zoom) || 1;
        const box = document.querySelector("textarea").closest("[class*=composer]").getBoundingClientRect();
        const words = [...document.querySelectorAll("p, div")].find((e) => e.childElementCount === 0 && e.textContent === "An answer to line up with").getBoundingClientRect();
        const bars = document.querySelector("[data-typer]")?.getBoundingClientRect();
        return { zoom: z, answerFromBox: (words.left - box.left), barsFromBox: bars && (bars.left - box.left), gapBelowBars: bars && (box.top - bars.bottom) };
      });
      check(`at ${vw} wide the bars start where the messages' words start, tucked behind the box's edge`, Math.abs(at.barsFromBox - at.answerFromBox) < 1 && at.gapBelowBars <= 0 && at.gapBelowBars >= -3, at);
    }
  }
  if (process.env.SHOT) { await sleep(1200); await maya.page.screenshot({ path: process.env.SHOT }); }
  check("Sam sees Ibrahim, not himself", await until(async () => (await typers(sam.page)).join() === ibId), await typers(sam.page));

  const xBefore = await maya.page.locator(`[data-typer="${ibId}"]`).evaluate((e) => e.getBoundingClientRect().left);
  await box(sam.page).fill("");
  check("someone who stops is gone, and the next keeps their own place in the line", await until(async () => (await typers(maya.page)).join() === ibId), await typers(maya.page));
  await sleep(700);
  const xAfter = await maya.page.locator(`[data-typer="${ibId}"]`).evaluate((e) => e.getBoundingClientRect().left);
  check("and slides left into the place", xAfter < xBefore - 10, { xBefore, xAfter });
  check("the one who left is taken out of the page", (await maya.page.locator(`[data-typer="${samId}"]`).count()) === 0);

  await box(sam.page).pressSequentially("x");
  await box(sam.page).press("Enter");
  await sleep(300);
  check("sending a message ends it", await until(async () => !(await typers(maya.page)).includes(samId)), await typers(maya.page));
  check("a quiet moment ends it by itself", await until(async () => (await typers(maya.page)).length === 0, 9000), await typers(maya.page));
  await sleep(600);
  check("and then nothing of it is left in the page", (await maya.page.locator("[data-testid=typing]").count()) === 0);

  const other = sql(`insert into public.chats (table_id, name, answers) values ('${t}', 'Elsewhere', 'normal') returning id`).split(/\r?\n/)[0];
  await sam.page.goto(sam.page.url().replace(/\?.*$/, "") + `?c=${other}`);
  await sam.page.waitForSelector("[data-live]", { timeout: 20000 });
  await box(sam.page).pressSequentially("in another chat", { delay: 30 });
  await sleep(1500);
  check("typing in another chat does not show here", (await typers(maya.page)).length === 0, await typers(maya.page));

  // 13 Dec 2026: the bars were told through presence, which the realtime server allows five times in thirty seconds,
  // so writing a few messages in a row closed the writer's whole team channel. Six in a row keep it open now.
  for (let i = 0; i < 6; i++) {
    await box(sam.page).pressSequentially(`quick one ${i}`, { delay: 20 });
    await box(sam.page).press("Enter");
    await sleep(700);
  }
  await sleep(2500);
  check("six messages in a row keep the writer's live channel open", await sam.page.evaluate(() => document.querySelector("[data-live]")?.getAttribute("data-live")) === "true");
} finally {
  await browser.close();
}
const failed = Object.entries(results.checks).filter(([, v]) => v !== "pass");
for (const [k, v] of Object.entries(results.checks)) console.log(`${v === "pass" ? "pass" : "FAIL"}  ${k}${v === "pass" ? "" : `  ${v.slice(5)}`}`);
console.log(failed.length ? `\n${failed.length} failed` : "\nall passed");
process.exit(failed.length ? 1 : 0);
