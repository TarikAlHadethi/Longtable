// The up arrow brings back what you sent (16 Dec 2026, from his list of what Claude Code has and Longtable lacks): in an
// empty box, Up gives your last message in this chat, again for the one before; Down goes forward and past the newest
// empties the box; words being typed are never replaced, and a brought-back message changed by hand stays as it is.
//
//   node tests/db/box-recall.mjs

import { launch, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };

const browser = await launch();
try {
  const owner = await startTable(browser, `recall-${run}@example.test`, "Recall", "Maya");
  const p = owner.page;
  const box = p.locator("textarea").first();
  const value = () => box.inputValue();
  for (const words of ["first one", "second one", "third one"]) { await box.fill(words); await box.press("Enter"); await sleep(400); }
  await p.waitForFunction(() => [...document.querySelectorAll("[data-mid]")].some((m) => m.textContent.includes("third one")), null, { timeout: 15000 });
  await box.click();

  await box.press("ArrowUp");
  check("Up in an empty box brings back the last message sent", (await value()) === "third one", await value());
  // As Claude Code's box says it: which one of how many.
  check("it says which one of how many", (await p.locator("[data-testid=history-at]").textContent().catch(() => "")) === "History 3/3");
  const caret = await box.evaluate((t) => t.selectionStart === t.value.length);
  check("the caret sits at its end", caret);
  await box.press("ArrowUp");
  check("Up again brings back the one before", (await value()) === "second one", await value());
  await box.press("ArrowUp"); await box.press("ArrowUp");
  check("at the oldest, Up stays there", (await value()) === "first one", await value());
  await box.press("ArrowDown");
  check("Down goes forward again", (await value()) === "second one", await value());
  await box.press("ArrowDown"); await box.press("ArrowDown");
  check("past the newest, Down empties the box", (await value()) === "", await value());

  await box.fill("words I am typing");
  await box.press("ArrowUp");
  check("Up never replaces words being typed", (await value()) === "words I am typing", await value());

  await box.fill("");
  await box.press("ArrowUp");
  await box.press("End"); await box.type(" again");
  await box.press("ArrowUp");
  check("a brought-back message changed by hand stays as it is", (await value()) === "third one again", await value());
  await box.press("Enter");
  await p.waitForFunction(() => [...document.querySelectorAll("[data-mid]")].some((m) => m.textContent.includes("third one again")), null, { timeout: 15000 }).catch(() => {});
  check("Enter sends it as a new message", await p.evaluate(() => [...document.querySelectorAll("[data-mid]")].some((m) => m.textContent.includes("third one again"))));
  await sleep(500);
  await box.press("ArrowUp");
  check("and it is the next one Up brings back", (await value()) === "third one again", await value());
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(failed ? `${failed} failed` : `all ${Object.keys(results.checks).length} passed`);
process.exit(failed ? 1 : 0);
