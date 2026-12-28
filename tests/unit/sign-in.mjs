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

process.env.CLAUDE_CODE_OAUTH_TOKEN = "from-somewhere";
check("a sign-in in the environment never reaches a run", !("CLAUDE_CODE_OAUTH_TOKEN" in childEnv()) && !("CLAUDE_CODE_OAUTH_TOKEN" in fullEnv()));

const src = fileURLToPath(new URL("../../packages/connect/", import.meta.url));
const code = ["bin", "src"].flatMap((d) => readdirSync(join(src, d)).filter((f) => /\.(mjs|cjs)$/.test(f)).map((f) => [f, readFileSync(join(src, d, f), "utf8")]));
const makes = code.filter(([, s]) => /setup-token|sk-ant-oat|(save|load)Secret\("claude|env\.CLAUDE_CODE_OAUTH_TOKEN\s*=|\.credentials\.json/.test(s)).map(([f]) => f);
check("nothing in the connection makes, reads, keeps or passes on a Claude sign-in", makes.length === 0, makes);

check("Claude Code saying it is signed out is understood", saysSignedOut("Not logged in \u00b7 Please run /login") && saysSignedOut("OAuth token has expired"));
check("an ordinary answer or failure is not taken for it", !saysSignedOut("The login page is in app/sign-in.") && !saysSignedOut("Overloaded") && !saysSignedOut(null));

rmSync(home, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
