// Moving between tables from the table's own name (14 Dec 2026, his words: "sams should be clickable and u should be able
// to move over to another table ur connected to and it should show a + create table in the dropdown menu"): the name opens
// the person's tables, the one in front ticked, "Create a table" last; picking one moves there; Create opens the start
// form straight away; another person's table never shows; on a phone the same menu is in the side menu.
//
//   node tests/db/table-switch.mjs

import { APP, launch, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };

const browser = await launch();
try {
  const owner = await startTable(browser, `switch-${run}@example.test`, `First ${run}`, "Maya");
  const p = owner.page;
  await p.setViewportSize({ width: 1400, height: 900 });
  // Someone else's table, which must never show in Maya's menu.
  const other = await startTable(browser, `switch-other-${run}@example.test`, `Not hers ${run}`, "Sam");

  // ---- Create a table, from the menu
  await p.click("[data-testid=table-switch]");
  await p.waitForSelector("[data-testid=table-option]");
  const first = await p.$$eval("[data-testid=table-menu] [role=menuitem]", (els) => els.map((e) => e.textContent.trim()));
  check("the menu lists the table and ends with Create a table", first.length === 2 && first[0].startsWith(`First ${run}`) && first.at(-1) === "Create a table", first);
  await p.click("[data-testid=table-new]");
  await p.waitForURL(/\/start\?new=1$/);
  await p.waitForSelector("#table");
  check("Create a table opens the start form at once, not the list", (await p.$$("a[href^='/t/']")).length === 0, await p.$$eval("a[href^='/t/']", (a) => a.length));
  await p.fill("#table", `Second ${run}`);
  await p.fill("#me", "Maya");
  await p.click("text=Start the table");
  await p.waitForURL(/\/t\/[0-9a-f-]{36}$/);
  const second = p.url().split("/t/")[1];

  // ---- the menu in the second table
  await p.waitForSelector("[data-testid=table-switch]");
  check("the top bar names the table in front", (await p.textContent("[data-testid=table-switch]")).trim() === `Second ${run}`);
  const cut = await p.$eval("[data-testid=table-switch] span", (n) => n.scrollWidth - n.clientWidth);
  check("the name is shown whole, never cut short when there is room", cut <= 0, cut);
  await p.click("[data-testid=table-switch]");
  await p.waitForSelector("[data-testid=table-option]");
  const rows = await p.$$eval("[data-testid=table-option]", (els) => els.map((e) => ({ id: e.dataset.table, here: e.getAttribute("aria-current") === "page", words: e.textContent.trim() })));
  check("both of her tables are there, newest first, and nobody else's", rows.length === 2 && rows[0].id === second && rows[1].id === owner.tableId && !rows.some((r) => r.id === other.tableId), rows);
  check("the table in front is ticked and the other shows her place there", rows[0].here && !rows[1].here && /owner/i.test(rows[1].words), rows);
  await p.keyboard.press("Escape");
  await sleep(200);
  check("Escape closes it", (await p.$$("[data-testid=table-menu]")).length === 0);

  // ---- moving across
  await p.click("[data-testid=table-switch]");
  await p.click(`[data-testid=table-option][data-table="${owner.tableId}"]`);
  await p.waitForURL(new RegExp(`/t/${owner.tableId}`));
  await p.waitForSelector("[data-testid=table-switch]");
  check("picking the other table moves there", (await p.textContent("[data-testid=table-switch]")).trim() === `First ${run}`);
  await p.click("[data-testid=table-switch]");
  await p.waitForSelector("[data-testid=table-option]");
  await p.click(`[data-testid=table-option][data-table="${owner.tableId}"]`);
  await sleep(300);
  check("picking the table already in front only closes the menu", p.url().includes(owner.tableId) && (await p.$$("[data-testid=table-menu]")).length === 0);

  // ---- a phone: the same menu in the side menu
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(`${APP}/t/${owner.tableId}?c=general`);
  await p.click("button[aria-label=Menu]");
  const phone = p.locator("[data-testid=table-switch]:visible");
  await phone.click();
  await p.waitForSelector("[data-testid=table-option]");
  const fits = await p.$eval("[data-testid=table-menu]", (m) => { const r = m.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: innerWidth }; });
  check("on a phone it opens from the side menu, inside the screen", fits.left >= 0 && fits.right <= fits.width, fits);
  await p.click(`[data-testid=table-option][data-table="${second}"]`);
  await p.waitForURL(new RegExp(`/t/${second}`));
  check("and moves to the other table from there", true);
  await other.context.close();
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
}
const failed = Object.entries(results.checks).filter(([, v]) => v !== "pass");
console.log(JSON.stringify(results, null, 2));
console.log(failed.length ? `${failed.length} failed` : "all passed");
process.exit(failed.length ? 1 : 0);
