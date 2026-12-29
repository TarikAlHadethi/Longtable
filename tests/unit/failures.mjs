// A failure is shown only while it is about something its person is still waiting for (apps/web/lib/failures.mjs).
import { stillFailed } from "../../apps/web/lib/failures.mjs";
let bad = 0, n = 0;
const check = (name, ok) => { n++; if (!ok) bad++; console.log(`${ok ? "pass" : "FAIL"} ${name}`); };
const at = (s) => new Date(Date.UTC(2026, 11, 29, 22, 0, s)).toISOString();
const job = (o = {}) => ({ id: "j1", kind: "look", member_id: "zaid", chat_id: "general", status: "failed", created_at: at(10), ...o });
const said = (who, s, chat = "general") => ({ member_id: who, chat_id: chat, created_at: at(s) });
check("an introduction cut short by a disconnect is never shown", !stillFailed(job({ kind: "intro" }), [], []));
check("a request that failed is shown to the one waiting", stillFailed(job(), [job()], [said("zaid", 9)]));
check("someone else writing does not hide it", stillFailed(job(), [job()], [said("zaid", 9), said("tariq", 30)]));
check("it goes once its person writes again", !stillFailed(job(), [job()], [said("zaid", 9), said("zaid", 40)]));
check("it goes once their AI is at work again", !stillFailed(job(), [job(), job({ id: "j2", status: "running", created_at: at(50) })], []));
check("another chat does not count", stillFailed(job(), [job()], [said("zaid", 40, "other")]));
console.log(`${n - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
