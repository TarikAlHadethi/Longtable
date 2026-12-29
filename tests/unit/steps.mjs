// What each tool call is called in the room, and what sort of step it is.
//
//   node tests/unit/steps.mjs

import { PHASE, toolStep } from "../../packages/connect/src/claude.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else { fail++; console.log(`FAIL ${name}`, JSON.stringify(detail ?? "")); } };
const as = (name, input = {}, file = "", where = "") => toolStep({ name, input }, file, where);
const cmd = as("Bash", { command: "cd app && npm test -- items" });
check("a command keeps its program as its name and the whole of it to open", cmd.note === "running npm" && cmd.kind === "cmd" && cmd.cmd === "cd app && npm test -- items", cmd);
check("PowerShell is a command too, with its own description when it has one", as("PowerShell", { command: "ls", description: "List the files" }).note === "List the files");
check("files read and edited are named", as("Read", {}, "src/a.ts").note === "reading src/a.ts" && as("Write", {}, "src/a.ts").kind === "edit" && as("MultiEdit", {}, "a").note === "editing a");
check("a question to its person is waiting for an answer, not searching the code", as("mcp__longtable__ask", { question: "Which one?" }).kind === "ask" && /waiting for an answer/.test(as("mcp__longtable__ask").note));
check("the web says what for, and only the site of a page", as("WebSearch", { query: "next 16" }).note === "searching the web for next 16" && as("WebFetch", { url: "https://nextjs.org/docs?x=1" }).note === "opening nextjs.org" && as("WebFetch", {}).note === "opening a page");
check("background commands and helpers have names of their own", /background/.test(as("TaskStop").note) && /background/.test(as("TaskOutput").note) && as("Agent", { description: "Find the callers" }).note === "giving a helper: Find the callers");
check("somebody's own tools are named by their server", as("mcp__github__list_issues").note === "using github: list issues");
check("a tool nobody knows is still named", as("SomethingNew").note === "using SomethingNew" && as("SomethingNew").kind === "other");
check("what its person knows is never named by file", as("Read", {}, "x.md", "C:\\a\\.longtable-yours\\x.md").note === "reading what it knows");
check("between steps is marked like its words, so it never becomes a step", Object.values(PHASE).every((p) => p.startsWith("\"")));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
