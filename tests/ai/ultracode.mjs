// Ultracode on the real model: her Claude splits the work between helpers, and the answer kept is the one it gives
// after they have finished, never the "still running" one before, even when they take longer than the wait after an answer.
//
//   node tests/ai/ultracode.mjs

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ask, findClaude } from "../../packages/connect/src/claude.mjs";

const dir = mkdtempSync(join(tmpdir(), "lt-ultra-"));
mkdirSync(join(dir, "src"));
writeFileSync(join(dir, "src", "a.mjs"), "export const add = (a, b) => a - b;\n");
writeFileSync(join(dir, "src", "b.mjs"), "export const mul = (a, b) => a + b;\n");
// A stand-in for the approval card that says yes to everything and notes what was asked.
writeFileSync(join(dir, "yes.mjs"), `import { appendFileSync } from "node:fs"; import { createInterface } from "node:readline";
const tools = [{ name: "approve", description: "asks", inputSchema: { type: "object", properties: {} } }];
createInterface({ input: process.stdin }).on("line", (l) => { const m = JSON.parse(l); if (m.id === undefined) return; const p = m.params || {};
  if (m.method === "tools/call") appendFileSync(process.argv[2], p.arguments.tool_name + "\\n");
  const result = m.method === "initialize" ? { protocolVersion: p.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "longtable", version: "1" } }
    : m.method === "tools/list" ? { tools } : m.method === "tools/call" ? { content: [{ type: "text", text: JSON.stringify({ behavior: "allow", updatedInput: p.arguments.input }) }] } : {};
  console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result })); });
`);
writeFileSync(join(dir, "asked.log"), "");
writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { longtable: { command: process.execPath, args: [join(dir, "yes.mjs"), join(dir, "asked.log")] } } }));
const notes = [];
const r = await ask({ claude: await findClaude(), cwd: dir, model: process.env.LONGTABLE_MODEL || "haiku", effort: "low", ultracode: true, edit: true, long: true,
  full: { mcp: join(dir, "mcp.json"), allow: ["Bash(sleep:*)"], project: {}, mode: "acceptEdits", folder: true },
  onNote: (n) => notes.push(n),
  prompt: "Use a workflow with two agents: one reviews src/a.mjs, one reviews src/b.mjs, for bugs. Each agent must first run `sleep 12` with Bash. Then give me the combined answer, naming the bug in each file.",
  schema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] } }).catch((e) => ({ failed: e.message }));
const asked = readFileSync(join(dir, "asked.log"), "utf8");
rmSync(dir, { recursive: true, force: true });
const said = String(r.structured_output?.answer || r.failed || "");
const checks = [["its helpers were started without another question", notes.includes("splitting the work between helpers") && !/Workflow/.test(asked)],
  ["the answer has both bugs, found by the helpers", /a\.mjs/.test(said) && /b\.mjs/.test(said) && !/still running|when (both|they) finish|earlier (structured |reply|answer)/i.test(said)]];
for (const [k, ok] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${k}${ok ? "" : `  ${JSON.stringify({ said: said.slice(0, 500), notes, ms: r.wall_ms })}`}`);
console.log(`${checks.filter((c) => c[1]).length} passed, ${checks.filter((c) => !c[1]).length} failed (${r.wall_ms} ms)`);
process.exit(checks.every((c) => c[1]) ? 0 : 1);
