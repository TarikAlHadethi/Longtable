// The part of a half-shown text that can be drawn: a cut never leaves a stray mark. A code box is shown once whole,
// a run of * or ` at the cut is held back, and a bold or code span cut open is closed for the moment.
export function tidy(cut) {
  if ((cut.match(/^```/gm)?.length ?? 0) % 2 === 1) cut = cut.slice(0, cut.lastIndexOf("```"));
  cut = cut.replace(/[*_`]+$/, "");
  if ((cut.match(/\*\*/g)?.length ?? 0) % 2 === 1) {
    const open = cut.lastIndexOf("**");
    cut = /\S/.test(cut.slice(open + 2)) ? cut.trimEnd() + "**" : cut.slice(0, open);
  }
  if ((cut.replace(/```/g, "").match(/`/g)?.length ?? 0) % 2 === 1) {
    const open = cut.lastIndexOf("`");
    cut = /\S/.test(cut.slice(open + 1)) ? cut + "`" : cut.slice(0, open);
  }
  return cut;
}

