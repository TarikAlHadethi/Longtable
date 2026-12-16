// Tags in the message box (16 Dec 2026, his words: "if there is text ahead of it you cant do @ for some reason, very
// annoying"; "even when the @ is correct it doesnt look like anything"): "@" opens the list for the word just before the
// caret wherever it is in the box, picking one keeps everything after it, and a finished tag is set apart in the box as
// it will be in the chat, pasted or typed. "/" the same.
//
//   node tests/db/box-tags.mjs

import { API, KEY, accessToken, launch, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const anon = async (fn, args) => {
  const res = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  return { status: res.status, body: await res.json().catch(() => null) };
};

const browser = await launch();
try {
  const owner = await startTable(browser, `tags-${run}@example.test`, "Tags", "Maya");
  const p = owner.page;
  // A Claude at the table, so "@Claude" is offered.
  const tok = await accessToken(owner.context);
  const code = (await rpc(tok, "start_pairing", { t: owner.tableId, ai_kind: "claude" })).body;
  const device = (await anon("pair_connection", { code, device_label: "tags" })).body.token;
  await anon("runner_hello", { token: device });
  await p.reload();
  const box = p.locator("textarea").first();
  const value = () => box.inputValue();
  const menu = () => p.locator("[data-testid=at-menu]").count();
  const caretAt = (n) => box.evaluate((t, n) => { t.focus(); t.setSelectionRange(n, n); t.dispatchEvent(new Event("select", { bubbles: true })); }, n);

  await box.fill("compare our options");
  await caretAt(0);
  await box.press("@");
  check("@ at the start, with words after it, opens the list", await menu() === 1);
  await box.press("Enter");
  check("picking one keeps everything after it", (await value()) === "@Claude compare our options", await value());
  check("and leaves the caret after the tag", await box.evaluate((t) => t.selectionStart) === "@Claude ".length);

  await box.fill("hello world");
  await caretAt(6);
  await box.type("@Cl");
  check("@ in the middle opens the list too", await menu() === 1);
  await box.press("Tab");
  check("and the tag goes in the middle", (await value()) === "hello @Claude world", await value());

  await box.fill("@Claude what is left");
  await caretAt(1);
  check("the caret inside a word opens nothing", await menu() === 0);
  // Deleting the @ of a tag and typing it again before the name.
  await box.press("Backspace");
  await box.press("@");
  check("typing a deleted @ back makes the tag again", (await value()) === "@Claude what is left", await value());

  await box.fill("");
  await box.evaluate((t) => { const d = new DataTransfer(); d.setData("text/plain", "@Claude compare our 3 options in a table"); t.focus(); t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true })); });
  await box.fill("@Claude compare our 3 options in a table");
  await sleep(200);
  check("a tag in the box is set apart as it will be in the chat", (await p.locator("[data-testid=mirror] mark").allTextContents()).join() === "@Claude");
  const look = await p.evaluate(() => { const m = document.querySelector("[data-testid=mirror] mark"); const s = getComputedStyle(m); return { color: s.color, bg: s.backgroundColor }; });
  check("in the tag's colour", look.bg !== "rgba(0, 0, 0, 0)", look);
  check("the box's own words sit exactly on the drawn ones", await p.evaluate(() => {
    const t = document.querySelector("[data-composer] textarea"), m = document.querySelector("[data-testid=mirror]");
    const a = t.getBoundingClientRect(), b = m.getBoundingClientRect();
    return Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.width - b.width) < 0.5;
  }));
  await box.fill("@Claudette is a name, @Clau is not done");
  await sleep(200);
  check("only a whole known name is set apart", await p.locator("[data-testid=mirror] mark").count() === 0);

  await box.fill("then run tests");
  await caretAt(0);
  await box.type("/");
  check("/ at the start, with words after it, opens the commands", await p.locator("[data-testid=slash-menu]").count() === 1);
  // 17 Dec 2026, his screenshot: a sent message that is only a tag ("@Ibrahim") opened the tag list when the up arrow
  // brought it back, and the list then took the up arrow, so going back through what was sent stopped there.
  await p.keyboard.press("Escape");
  for (const words of ["before the tag", "@Claude "]) { await box.fill(words); await box.press("Enter"); await sleep(700); }
  await box.fill("");
  await box.press("ArrowUp");
  check("a brought-back tag opens no list", /^@Claude\s*$/.test(await value()) && await menu() === 0, await value());
  await box.press("ArrowUp");
  check("and Up goes on past it", (await value()) === "before the tag", await value());
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(failed ? `${failed} failed` : `all ${Object.keys(results.checks).length} passed`);
process.exit(failed ? 1 : 0);
