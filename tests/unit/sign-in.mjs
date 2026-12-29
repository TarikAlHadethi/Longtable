// Longtable keeps no Claude sign-in: one left by an older version is deleted, none is ever handed to Claude Code, and
// nothing in the connection can save one again.
//
//   node tests/unit/sign-in.mjs
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const home = mkdtempSync(join(tmpdir(), "lt-sign-in-"));
process.env.LONGTABLE_HOME = home;
const old = join(home, "secrets", process.platform === "win32" ? "claude-token.bin" : "claude-token");
const device = join(home, "secrets", process.platform === "win32" ? "device.bin" : "device");
mkdirSync(join(home, "secrets"), { recursive: true });
writeFileSync(old, "left by an older version");
writeFileSync(device, "this computer's Longtable key");
const { childEnv, fullEnv, saysSignedOut } = await import("../../packages/connect/src/claude.mjs");

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "pass" : "FAIL"}  ${name}`); if (!ok) { failed++; if (got !== undefined) console.log("      got:", JSON.stringify(got)); } };

check("a Claude sign-in an older version kept is deleted", !existsSync(old));
check("the computer's own Longtable key is not", existsSync(device));
check("the log says so, once, with nothing of it", /deleted the Claude sign-in/.test(readFileSync(join(home, "runner.log"), "utf8")) && !/left by an older/.test(readFileSync(join(home, "runner.log"), "utf8")));

// A person who signs their Claude Code in with their own key or cloud provider keeps doing so; a running Claude Code
// session's own sign-in is that session's, and never reaches a run.
delete process.env.CLAUDECODE;
process.env.ANTHROPIC_API_KEY = "their-own";
check("a person's own way of signing in reaches their Claude Code", childEnv().ANTHROPIC_API_KEY === "their-own" && fullEnv().ANTHROPIC_API_KEY === "their-own");
process.env.CLAUDECODE = "1";
check("a running session's sign-in never does", !("ANTHROPIC_API_KEY" in childEnv()) && !("ANTHROPIC_API_KEY" in fullEnv()));
delete process.env.CLAUDECODE;
delete process.env.ANTHROPIC_API_KEY;

const { forSomeoneElse } = await import("../../packages/connect/src/run.mjs");
check("a request of the person's own is taken", ["answer", "work", "look", "listen", "client", "sandbox"].every((kind) => !forSomeoneElse({ kind, me: "Sam", asker: "Sam" })));
check("anyone else's is refused, whatever the kind", ["answer", "work", "look", "listen", "client"].every((kind) => forSomeoneElse({ kind, me: "Sam", asker: "Maya" })) && forSomeoneElse({ kind: "client", me: "Sam", for_team: true }) && ["view", "review", "plan", "combine"].every((kind) => forSomeoneElse({ kind, me: "Sam", asker: "Sam" })));
check("keeping finished work asks no AI, so it is not refused", !forSomeoneElse({ kind: "keep", me: "Sam", asker: "Maya" }));

const src = fileURLToPath(new URL("../../packages/connect/", import.meta.url));
const code = ["bin", "src"].flatMap((d) => readdirSync(join(src, d)).filter((f) => /\.(mjs|cjs)$/.test(f)).map((f) => [f, readFileSync(join(src, d, f), "utf8")]));
const makes = code.filter(([, s]) => /setup-token|sk-ant-oat|(save|load)Secret\("claude|env\.CLAUDE_CODE_OAUTH_TOKEN\s*=|\.credentials\.json/.test(s)).map(([f]) => f);
check("nothing in the connection makes, reads, keeps or passes on a Claude sign-in", makes.length === 0, makes);

check("Claude Code saying it is signed out is understood", saysSignedOut("Not logged in \u00b7 Please run /login") && saysSignedOut("OAuth token has expired"));
check("an ordinary answer or failure is not taken for it", !saysSignedOut("The login page is in app/sign-in.") && !saysSignedOut("Overloaded") && !saysSignedOut(null));

rmSync(home, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
