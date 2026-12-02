// What the room says a command is doing: Claude's own plain description when it gave one, else the program it starts,
// never the rest of the command line (which can hold a secret) and never a path glued together. No database, no AI.
//
//   node tests/unit/command-note.mjs

const { commandNote } = await import("../../packages/connect/src/claude.mjs");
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

const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
