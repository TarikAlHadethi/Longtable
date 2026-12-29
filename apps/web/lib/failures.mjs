// Whether a job that failed is still worth showing in the chat: only to say that something someone asked for did not
// happen, and only until that person has moved on (written again, asked again, or been answered since). An AI
// introducing itself was asked by nobody, so its failure (its person disconnected halfway) is never shown.
export function stillFailed(job, jobs, messages) {
  if (job.kind === "intro") return false;
  const since = Date.parse(job.created_at);
  if (jobs.some((j) => j.id !== job.id && j.member_id === job.member_id && j.chat_id === job.chat_id && Date.parse(j.created_at) > since)) return false;
  // Their own message is written a moment before its job, never after it.
  return !messages.some((m) => m.member_id === job.member_id && m.chat_id === job.chat_id && Date.parse(m.created_at) > since);
}
