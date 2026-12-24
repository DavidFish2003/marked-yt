import { store, json, fail, newId } from "../lib/store.mjs";
import { gradeAttempt } from "../lib/grading.mjs";
import { handler } from "./_util.js";

export default handler(async (req) => {
  if (req.method !== "POST") return fail("POST only", 405);
  let body;
  try { body = await req.json(); } catch { return fail("Bad request"); }
  const quiz = await store("quizzes").get(String(body.quizId || ""));
  if (!quiz) return fail("Quiz not found", 404);

  const answers = {};
  for (const q of quiz.questions) {
    const a = body.answers?.[q.id];
    if (a === undefined || a === null) continue;
    answers[q.id] = typeof a === "string" ? a.slice(0, 4000) : a;
  }
  const input = {
    name: String(body.name || "").trim().slice(0, 40) || "Anonymous",
    mode: body.mode === "dump" ? "dump" : body.mode === "both" ? "both" : "quiz",
    answers,
    times: body.times || {},
    brainDump: typeof body.brainDump === "string" ? body.brainDump.slice(0, 12000) : null,
    totalSeconds: +body.totalSeconds || null,
  };
  const graded = await gradeAttempt(quiz, input);
  const report = {
    id: newId(10),
    quizId: quiz.id,
    name: input.name,
    mode: input.mode,
    totalSeconds: input.totalSeconds,
    createdAt: Date.now(),
    quiz: { title: quiz.title, summary: quiz.summary, video: quiz.video, key_ideas: quiz.key_ideas, settings: quiz.settings },
    ...graded,
  };
  await store("reports").setJSON(report.id, report);
  const attempts = store("attempts");
  const list = (await attempts.get(quiz.id)) || [];
  list.push({
    reportId: report.id, name: input.name, mode: input.mode, score: report.score,
    retention: report.retention, understanding: report.understanding,
    totalSeconds: input.totalSeconds, createdAt: report.createdAt,
  });
  await attempts.setJSON(quiz.id, list.slice(-500));
  return json({ report });
});
