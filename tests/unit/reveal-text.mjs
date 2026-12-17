// An answer shown half-written never shows a stray mark: no lone *, no empty ****, no half a code box.
//
//   node tests/unit/reveal-text.mjs
import { tidy } from "../../apps/web/lib/reveal-text.mjs";

const results = {};
const check = (name, ok, got) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(got)}`; };
const full = "It waited on the staff list. **Caching it** cuts the `wait` to a third.";
const cuts = [...full].map((_, i) => tidy(full.slice(0, i + 1)));
check("no lone or empty star at any cut", cuts.every((c) => !/(^|[^*])\*$/.test(c) && !c.includes("****")), cuts.find((c) => /\*$/.test(c) && !/\w\*\*$/.test(c)));
check("a bold cut open is closed", tidy("list. **Cach") === "list. **Cach**", tidy("list. **Cach"));
check("an opening ** with nothing after waits", tidy("list. **") === "list. " && tidy("list. *") === "list. ", [tidy("list. **"), tidy("list. *")]);
check("code cut open is closed", tidy("the `wa") === "the `wa`", tidy("the `wa"));
check("half a code box waits", tidy("see:\n```js\nconst a") === "see:\n", tidy("see:\n```js\nconst a"));
check("whole text is unchanged", tidy(full) === full, tidy(full));
const bad = Object.entries(results).filter(([, v]) => v !== "pass");
console.log(JSON.stringify(results, null, 2));
console.log(bad.length ? `${bad.length} failed` : `all ${Object.keys(results).length} passed`);
process.exit(bad.length ? 1 : 0);
