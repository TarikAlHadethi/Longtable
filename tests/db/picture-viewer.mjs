// Pictures in a message open on the site, never in a new tab (4 Dec 2026, his words: "i hate how it opens in a new tab
// it should open on the site"): large over the chat, the arrows and keys go through the message's pictures, Escape and
// a press outside close it, and it can be saved from there.
//
//   node tests/db/picture-viewer.mjs

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { launch, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const stuff = mkdtempSync(path(tmpdir(), "lt-viewer-"));
const red = path(stuff, "before.png");
const blue = path(stuff, "after.png");
writeFileSync(red, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));
writeFileSync(blue, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==", "base64"));

const browser = await launch();
try {
  const owner = await startTable(browser, `viewer-${run}@example.test`, "Pictures", "Maya");
  const p = owner.page;
  await p.waitForSelector("[data-testid=attach-button]");
  await p.setInputFiles("[data-testid=attach-input]", [red, blue]);
  await p.fill("textarea", "before and after");
  await p.press("textarea", "Enter");
  await p.waitForSelector("[data-testid=picture] img", { timeout: 20000 });
  await p.waitForFunction(() => document.querySelectorAll("[data-testid=picture]").length === 2, null, { timeout: 20000 });
  check("a picture in a message is a button, not a link to a new tab", (await p.$$eval("[data-testid=files] a[target=_blank]", (a) => a.length)) === 0);

  const tabs = owner.context.pages().length;
  await p.click("[data-testid=picture] >> nth=0");
  await p.waitForSelector("[data-testid=viewer] img", { timeout: 5000 });
  await sleep(400);
  const shown = await p.$eval("[data-testid=viewer]", (v) => ({ text: v.textContent, fixed: getComputedStyle(v).position, img: v.querySelector("img")?.getAttribute("alt") }));
  check("pressing it opens it on the site, over the chat, with no new tab", owner.context.pages().length === tabs && shown.fixed === "fixed" && shown.img === "before.png" && /1 of 2/.test(shown.text), shown);
  const save = await p.$eval("[data-testid=viewer-save]", (a) => a.getAttribute("href"));
  check("it can be saved from there, as a download by its name", /download=before\.png/.test(save || ""), save);

  await p.keyboard.press("ArrowRight");
  await sleep(200);
  check("the right arrow key shows the message's next picture", (await p.$eval("[data-testid=viewer] img", (i) => i.getAttribute("alt"))) === "after.png");
  await p.click("[data-testid=viewer-next]");
  await sleep(200);
  check("the next button goes round to the first", (await p.$eval("[data-testid=viewer] img", (i) => i.getAttribute("alt"))) === "before.png");

  await p.keyboard.press("Escape");
  await p.waitForSelector("[data-testid=viewer]", { state: "detached", timeout: 3000 }).catch(() => {});
  check("Escape closes it", !(await p.$("[data-testid=viewer]")));

  await p.click("[data-testid=picture] >> nth=1");
  await p.waitForSelector("[data-testid=viewer] img");
  await sleep(300);
  await p.mouse.click(8, 300);
  await p.waitForSelector("[data-testid=viewer]", { state: "detached", timeout: 3000 }).catch(() => {});
  check("a press outside the picture closes it", !(await p.$("[data-testid=viewer]")));

  await p.click("[data-testid=picture] >> nth=0");
  await p.waitForSelector("[data-testid=viewer] img");
  await sleep(300);
  const box = await p.$eval("[data-testid=viewer] img", (i) => { const r = i.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await p.mouse.click(box.x, box.y);
  await sleep(300);
  check("a press on the picture itself keeps it open", !!(await p.$("[data-testid=viewer]")));
  await p.click("[data-testid=viewer-close]");
  await p.waitForSelector("[data-testid=viewer]", { state: "detached", timeout: 3000 }).catch(() => {});
  check("the close button closes it", !(await p.$("[data-testid=viewer]")));
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
  rmSync(stuff, { recursive: true, force: true });
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
