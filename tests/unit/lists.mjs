// The message box carries a list on with Shift+Enter, and a "/" command is read anywhere in a message as a word of its
// own, the same way by the connection as by the server. No database, no AI.
//
//   node tests/unit/lists.mjs

const { continueList } = await import("../../apps/web/lib/lists.mjs");
const { commandWords } = await import("../../packages/connect/src/extras.mjs");
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };
const at = (text) => continueList(text, text.length, text.length);

check("a numbered line goes on with the next number", at("1. a")?.text === "1. a\n2. " && at("1. a")?.caret === 8, at("1. a"));
check("and on past nine", at("1. a\n2. b\n9. i")?.text.endsWith("\n10. "));
check("a bracket number keeps its bracket", at("3) c")?.text === "3) c\n4) ");
check("a bullet keeps its bullet", at("- a")?.text === "- a\n- " && at("* a")?.text === "* a\n* " && at("• a")?.text === "• a\n• ");
check("an indented item keeps its indent", at("1. a\n  - b")?.text === "1. a\n  - b\n  - ");
check("an empty item ends the list and its marker goes", at("1. a\n2. ")?.text === "1. a\n" && at("- a\n- ")?.text === "- a\n");
check("a line that is not a list is a plain new line", at("hello") === null && at("1.5 kg of flour") === null && at("-a") === null);
check("in the middle of an item, the rest moves to the next one", continueList("1. ab", 4, 4)?.text === "1. a\n2. b");
check("with words picked, it is a plain new line", continueList("1. ab", 3, 5) === null);

const names = (t) => commandWords(t).map((w) => w.name);
check("a command at the start", names("/review the login page").join() === "review");
check("a command anywhere, as a word of its own", names("can you /review the login page").join() === "review" && names("then /simplify.").join() === "simplify");
check("every one, in order", names("please /review then /simplify, thanks").join() === "review,simplify");
check("never a path or a word with a slash in it", names("look at /c/Projects/app and src/x and and/or").length === 0, names("look at /c/Projects/app"));

const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
