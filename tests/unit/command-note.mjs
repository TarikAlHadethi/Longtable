// What the room says a command is doing: Claude's own plain description when it gave one, else the program it starts,
// never the rest of the command line (which can hold a secret) and never a path glued together. No database, no AI.
//
//   node tests/unit/command-note.mjs

const { commandNote, stepDetail } = await import("../../packages/connect/src/claude.mjs");
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };

check("Claude's own description is shown as written", commandNote({ command: "git push origin main", description: "Push the commits to GitHub" }) === "Push the commits to GitHub");
check("a long description is cut", commandNote({ description: "x".repeat(200) }).length === 80);
const waiting = commandNote({ command: 'f="C:/Users/someone/AppData/Local/Temp/run.out"; for i in $(seq 1 19); do grep -q "ok" $f && break; sleep 30; done; cat $f' });
check("a waiting loop is named by the program it runs, not a glued path", waiting === "running grep", waiting);
check("setting up first is passed over", commandNote({ command: "cd /c/Projects/app && npm run test" }) === "running npm" && commandNote({ command: "export PATH=x; set -a; . ./.env.test; set +a; npx playwright test" }) === "running npx");
check("a program given by its path is named alone", commandNote({ command: String.raw`C:\Tools\node.exe build.js` }) === "running node" && commandNote({ command: "/usr/bin/python3 x.py" }) === "running python3");
check("nothing after the program is ever shown", !/secret|hunter2/.test(commandNote({ command: "curl -H 'Authorization: Bearer hunter2' https://x" })) && !/hunter2/.test(commandNote({ command: "TOKEN=hunter2 deploy --key secret" })));
check("a command it cannot name says so", commandNote({ command: "$x = 1" }) === "running a command" && commandNote({}) === "running a command");

// What a finished step shows when opened (checklist 8 and 9).
const edit = stepDetail({ name: "Edit", file: "src/a.ts", input: { old_string: "one\ntwo\nthree", new_string: "one\nTWO\nthree" } }, { content: "ok" });
check("an edit shows only the changed lines, with the line before for its place", JSON.stringify(edit.lines) === JSON.stringify([{ t: " ", s: "one" }, { t: "-", s: "two" }, { t: "+", s: "TWO" }]), edit);
const write = stepDetail({ name: "Write", file: "b.md", input: { content: "a\nb" } }, { content: "ok" });
check("a new file shows its lines as added", write.lines.length === 2 && write.lines.every((l) => l.t === "+"), write);
const big = stepDetail({ name: "Write", file: "c.txt", input: { content: Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\n") } }, { content: "ok" });
check("a big edit is cut at 80 lines and says how many more", big.lines.length === 80 && big.more === 120, { n: big.lines.length, more: big.more });
const out = stepDetail({ name: "Bash", input: {} }, { content: [{ type: "text", text: "x".repeat(3000) }] });
check("a command's output is cut", out.kind === "output" && out.text.length < 1600, out.text.length);
check("a file it only read shows nothing", stepDetail({ name: "Read", input: {} }, { content: "secret file" }) === null);
check("a failed edit shows the error instead", stepDetail({ name: "Edit", input: { old_string: "a", new_string: "b" } }, { content: "String not found", is_error: true }).kind === "output");

const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
