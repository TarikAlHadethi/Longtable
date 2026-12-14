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

// A picture taller than any window, as a before-and-after sheet is.
const tall = path(stuff, "sheet.svg");
writeFileSync(tall, '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1300"><rect width="1600" height="1300" fill="teal"/></svg>');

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
  // On a wide screen the site scales itself up (body zoom 1.25): a tall picture still fits the window whole.
  await p.click("[data-testid=viewer-close]");
  await p.waitForSelector("[data-testid=viewer]", { state: "detached", timeout: 3000 }).catch(() => {});
  await p.setViewportSize({ width: 1920, height: 1000 });
  await p.setInputFiles("[data-testid=attach-input]", [tall]);
  await p.fill("textarea", "a tall one");
  await p.press("textarea", "Enter");
  await p.waitForFunction(() => document.querySelectorAll("[data-testid=picture]").length === 3, null, { timeout: 20000 });
  await sleep(500);
  await p.click("[data-testid=picture] >> nth=2");
  await p.waitForSelector("[data-testid=viewer] img");
  await sleep(500);
  // Measured against the viewer itself, which covers the window: both in the same units whatever the page's zoom.
  const fit = await p.$eval("[data-testid=viewer]", (v) => { const o = v.getBoundingClientRect(); const r = v.querySelector("img").getBoundingClientRect(); return { top: r.top - o.top, bottom: o.bottom - r.bottom, left: r.left - o.left, right: o.right - r.right, z: Number(getComputedStyle(document.body).zoom) || 1 }; });
  check("on a wide screen the whole picture is in the window", fit.z > 1 && fit.top >= 0 && fit.bottom >= 0 && fit.left >= 0 && fit.right >= 0, fit);

  // Zooming like any picture viewer: the zoom-in cursor, a press zooms in on that spot, a drag moves it around (with
  // the grabbing cursor), a press zooms back out, and the wheel zooms too.
  const pic = "[data-testid=viewer-picture]";
  const state = () => p.$eval(pic, (i) => ({ zoom: Number(i.dataset.zoom), cursor: getComputedStyle(i).cursor, transform: i.style.transform }));
  check("over an opened picture the cursor is a zoom in", (await state()).cursor === "zoom-in");
  const at = await p.$eval(pic, (i) => { const r = i.getBoundingClientRect(); return { x: r.left + r.width * 0.3, y: r.top + r.height * 0.3 }; });
  await p.mouse.click(at.x, at.y);
  await sleep(400);
  const zoomed = await state();
  check("a press zooms in on the spot pressed, and the cursor turns to zoom out", zoomed.zoom >= 2 && zoomed.cursor === "zoom-out" && /translate\((?!0px, 0px)/.test(zoomed.transform) && !!(await p.$("[data-testid=viewer]")), zoomed);
  await p.mouse.move(at.x, at.y);
  await p.mouse.down();
  await p.mouse.move(at.x + 60, at.y + 40, { steps: 6 });
  const mid = await state();
  await p.mouse.move(at.x + 120, at.y + 80, { steps: 6 });
  await p.mouse.up();
  await sleep(300);
  const moved = await state();
  check("a drag moves it around, with the grabbing cursor while it moves, and stays zoomed", mid.cursor === "grabbing" && moved.zoom === zoomed.zoom && moved.transform !== zoomed.transform, { mid, moved, zoomed });
  await p.mouse.click(at.x + 120, at.y + 80);
  await sleep(400);
  const out = await state();
  check("a press zooms back out to the whole picture", out.zoom === 1 && /translate\(0px, 0px\)/.test(out.transform) && out.cursor === "zoom-in", out);
  await p.mouse.move(at.x, at.y);
  await p.mouse.wheel(0, -400);
  await sleep(400);
  check("the wheel zooms in", (await state()).zoom > 1.5, await state());
  await p.mouse.wheel(0, 2000);
  await sleep(400);
  check("and back out, never smaller than the whole picture", (await state()).zoom === 1, await state());
  check("the opened picture never left the window or closed while zooming", !!(await p.$("[data-testid=viewer]")));
  await p.click("[data-testid=viewer-close]");
  await p.waitForSelector("[data-testid=viewer]", { state: "detached", timeout: 3000 }).catch(() => {});
  check("the close button closes it", !(await p.$("[data-testid=viewer]")));

  // 14 Dec 2026: a picture sent with no words showed its file name in a bubble above it.
  const before = await p.locator("[data-testid=picture]").count();
  await p.setInputFiles("[data-testid=attach-input]", [red]);
  await p.press("textarea", "Enter");
  await p.waitForFunction((n) => document.querySelectorAll("[data-testid=picture]").length > n, before, { timeout: 20000 });
  await sleep(800);
  const last = p.locator("[data-mid]").last();
  check("a picture sent with no words shows only the picture, never its file name", (await last.locator("[data-testid=picture]").count()) === 1 && !(await last.innerText()).includes("before.png"), await last.innerText());
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
  rmSync(stuff, { recursive: true, force: true });
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
