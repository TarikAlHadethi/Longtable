// Blocks in chat text: code and words to send are found, and Run is offered only for one plain shell line with nothing
// hidden in it. No database, no AI.
//
//   node tests/unit/fences.mjs

const { messageTitle, runnable, splitFences } = await import("../../apps/web/lib/fences.mjs");
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };
const T = "```";

const two = splitFences(`Run this:\n\n${T}powershell\nnpm test\n${T}\n\nThen that.`);
check("words, a block and words come back in order", two.length === 3 && two[0].text.includes("Run this") && two[1].code === "npm test" && two[1].info === "powershell" && two[2].text.includes("Then that"), two);
check("a block left open is still a block", splitFences(`${T}\na\nb`)[0]?.code === "a\nb");
check("a longer fence holds a shorter one as written", splitFences(`${T}${"`"}md\n${T}js\nx\n${T}\n${T}${"`"}`)[0]?.code === `${T}js\nx\n${T}`);
check("a block inside a list item loses the item's indent", splitFences(`1. Do:\n   ${T}bash\n   ls\n     -la\n   ${T}`)[1]?.code === "ls\n  -la");
check("backticks inside a line open nothing", splitFences(`use ${T}x${T} here`).length === 1 && splitFences(`use ${T}x${T} here`)[0].text !== undefined);
check("text with no block is left as it was", splitFences("a\n\nb")[0].text === "a\n\nb");

check("one shell line can be run", runnable("cd C:\\app; npm test\n", "powershell") === "cd C:\\app; npm test");
check("several lines cannot", runnable("a\nb", "bash") === "");
check("other languages and unmarked code cannot", runnable("x = 1", "python") === "" && runnable("ls", "") === "");
const odd = (n) => String.fromCodePoint(n);
check("a line holding anything that does not show cannot", [0x202e, 0x200b, 0x1b, 0x2028].every((n) => runnable(`ls ${odd(n)}x`, "bash") === ""));

check("words to send say who they are for", messageTitle("message to Elena") === "Message to Elena" && messageTitle("message") === "Message");
check("code is not a message", messageTitle("js") === "" && messageTitle("messages") === "");

const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
