// Nothing installed on a person's computer without asking (17 Dec 2026): the card a connection posts for a feature,
// seen and answered only by the computer's owner, every program in it; the answer read back by that connection alone;
// one card a feature at a time; the choices in their AI window carried to their computer and to nobody else.
import { execFileSync } from "node:child_process";
import { accessToken, API, inviteLink, join as joinTable, KEY, launch, rpc, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
const anon = async (fn, args) => {
  const res = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
};
const ABOUT = {
  title: "Watch and hear recordings", why: "to watch videos and hear recordings and voice notes", who: "Sam Ali", mb: 242,
  programs: [
    { name: "ffmpeg", what: "Takes the pictures and the sound out of videos and recordings.", mb: 64, from: "npm (@ffmpeg-installer)", url: "https://ffmpeg.org", licence: "LGPL / GPL" },
    { name: "Whisper base", what: "OpenAI's speech-to-text model.", mb: 153, from: "Hugging Face", url: "javascript:alert(1)", licence: "MIT" },
  ],
};

const browser = await launch();
try {
  const owner = await startTable(browser, `owner-${run}@example.test`, "Installs", "Maya Stone");
  const { tableId, page } = owner;
  const sam = await joinTable(browser, await inviteLink(page, "developer"), `sam-${run}@example.test`, "Sam Ali");
  const tok = { maya: await accessToken(owner.context), sam: await accessToken(sam.context) };
  const device = {};
  for (const [who, t] of [["maya", tok.maya], ["sam", tok.sam]]) {
    const code = (await rpc(t, "start_pairing", { t: tableId, ai_kind: "claude" })).body;
    device[who] = (await anon("pair_connection", { code, device_label: "laptop" })).body.token;
  }
  const conn = Object.fromEntries(["maya", "sam"].map((w) => [w, sql(`select c.id from public.connections c join public.members m on m.id = c.member_id where c.table_id = '${tableId}' and m.display_name = '${w === "maya" ? "Maya Stone" : "Sam Ali"}' and c.revoked_at is null`)]));

  // Maya's computer needs something for Sam's request: the card goes to Maya, never to Sam.
  const asked = await anon("runner_ask_install", { token: device.maya, feature: "recordings", about: ABOUT });
  check("the connection posts a card for a feature", asked.status === 200 && /^[0-9a-f-]{36}$/.test(asked.body), asked);
  const again = await anon("runner_ask_install", { token: device.maya, feature: "recordings", about: ABOUT });
  check("asked again while it waits, the same card is kept", again.body === asked.body, again);
  const odd = await anon("runner_ask_install", { token: device.maya, feature: "anything", about: ABOUT });
  check("only known features", odd.status >= 400, odd);
  const stored = JSON.parse(sql(`select options from public.approvals where id = '${asked.body}'`));
  check("the card keeps every program, and only https links", stored.programs.length === 2 && stored.programs[0].url === "https://ffmpeg.org" && stored.programs[1].url === null, stored);

  const samRows = await (await fetch(`${API}/rest/v1/approvals?select=id&table_id=eq.${tableId}`, { headers: { apikey: KEY, Authorization: `Bearer ${tok.sam}` } })).json();
  check("Sam, whose request needed it, does not see Maya's card", Array.isArray(samRows) && samRows.length === 0, samRows);
  const samAnswer = await rpc(tok.sam, "decide_approval", { a: asked.body, allow: true, always_allow: true });
  check("and cannot answer it", samAnswer.status >= 400, samAnswer);
  const samReads = await anon("runner_install_answer", { token: device.sam, a: asked.body });
  check("nor can his computer read the answer", samReads.status >= 400, samReads);

  // On Maya's screen: the card, with what is in it, and Always allow.
  await page.reload();
  const card = page.locator("[data-approval][data-kind=install]");
  await card.waitFor({ timeout: 20000 });
  check("Maya sees the card", /wants to install watch and hear recordings/i.test(await card.innerText()), await card.innerText());
  check("saying whose request needs it and the size", /Sam Ali's request needs it/.test(await card.innerText()) && /242 MB/.test(await card.innerText()), await card.innerText());
  await card.locator("[data-testid=install-what]").click();
  await card.locator("[data-testid=install-program]").first().waitFor({ state: "visible" });
  check("and every program in it, with where it comes from and its licence", (await card.locator("[data-testid=install-program]").count()) === 2 && /from npm \(@ffmpeg-installer\) · LGPL/.test(await card.innerText()), await card.innerText());
  await card.locator("[data-testid=always]").click();
  await card.waitFor({ state: "detached", timeout: 10000 });
  let answer;
  for (let i = 0; i < 20; i++) { answer = await anon("runner_install_answer", { token: device.maya, a: asked.body }); if (answer.body?.status !== "waiting") break; await page.waitForTimeout(250); }
  check("her computer reads her answer: allowed, always", answer.body?.status === "allowed" && answer.body.always === true, answer);

  // From inside her own run (a video link found mid-run): the job's key asks the same way.
  const mayaId = sql(`select id from public.members where table_id = '${tableId}' and display_name = 'Maya Stone'`);
  const chatId = sql(`select id from public.chats where table_id = '${tableId}' and is_general`);
  const job = sql(`insert into public.jobs (table_id, member_id, kind, chat_id, status, started_at, asked_by) values ('${tableId}', '${mayaId}', 'look', '${chatId}', 'running', now(), '${mayaId}') returning id`).split(/\r?\n/)[0];
  const key = (await anon("runner_job_key", { token: device.maya, job })).body;
  const mid = await anon("runner_ask_install_job", { key, feature: "links", about: { ...ABOUT, title: "Watch video links", who: null } });
  check("a run's own approval server asks with the job's key", mid.status === 200 && /^[0-9a-f-]{36}$/.test(mid.body), mid);
  await rpc(tok.maya, "decide_approval", { a: mid.body, allow: false });
  const midAnswer = await anon("runner_install_answer_job", { key, a: mid.body });
  check("and reads a Deny back", midAnswer.body?.status === "denied", midAnswer);

  // Her AI window: On this computer, changed there, carried to her computer only.
  await anon("runner_report", { token: device.maya, limits: { ai: "claude", installs: {
    recordings: { state: "ours", choice: "always", mb: 242 }, links: { state: "none", choice: "ask", mb: 0 }, pdfs: { state: "own", choice: "ask", mb: 0 },
    terminal: { state: "own", choice: "ask", mb: 0 }, pages: { state: "none", choice: "ask", mb: 0 }, sneaky: { state: "ours", choice: "always", mb: 1 } } } });
  const kept = JSON.parse(sql(`select limits -> 'installs' from public.connections where id = '${conn.maya}'`));
  check("the report keeps known features only", Object.keys(kept).length === 5 && !kept.sneaky && kept.recordings.mb === 242, kept);
  const samChange = await rpc(tok.sam, "set_install_choice", { conn: conn.maya, feature: "recordings", choice: "remove" });
  check("only Maya changes what is on her computer", samChange.status >= 400, samChange);
  await page.reload();
  await page.click("[data-testid=me-menu]");
  await page.click("text=Settings");
  await page.waitForSelector("[data-testid=ai-window]");
  const box = page.locator("[data-testid=on-this-computer]");
  await box.waitFor({ timeout: 15000 });
  check("her AI window has On this computer, folded, with how much is set up", (await box.getAttribute("open")) === null && /On this computer\s*3 of 5 set up/.test(await box.innerText()), await box.innerText());
  await box.locator("summary").click();
  const rec = box.locator("[data-feature=recordings]");
  await rec.locator("text=Installed by Longtable").waitFor({ timeout: 5000 }).catch(() => {});
  check("with what Longtable installed and its size", /Installed by Longtable, 242 MB/.test(await rec.innerText()), await rec.innerText());
  check("and your own copies said as such", /Ready, with your own copy/.test(await box.locator("[data-feature=pdfs]").innerText()));
  await rec.locator("[data-testid=install-remove]").click();
  await page.waitForTimeout(800);
  const pending = await anon("runner_install_changes", { token: device.maya });
  check("Remove reaches her computer", pending.body?.recordings === "remove", pending);
  const twice = await anon("runner_install_changes", { token: device.maya });
  check("once", JSON.stringify(twice.body) === "{}", twice);
  const samGets = await anon("runner_install_changes", { token: device.sam });
  check("and never Sam's", JSON.stringify(samGets.body) === "{}", samGets);
  const leak = sql(`select count(*) from information_schema.column_privileges where table_name = 'connections' and column_name = 'install_changes' and grantee = 'authenticated'`);
  check("what she changed is not readable by her team", leak === "0", leak);
} finally {
  await browser.close();
}
const failed = Object.values(results).filter((r) => r !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(failed ? `${failed} failed` : `all ${Object.keys(results).length} passed`);
process.exit(failed ? 1 : 0);
