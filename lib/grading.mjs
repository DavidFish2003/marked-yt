import { gradeOpen, gradeBrainDump } from "./ai.mjs";

const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\b(the|a|an)\b/g, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();

const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

export async function gradeAttempt(quiz, { answers = {}, times = {}, brainDump = null, mode }) {
  const results = [];
  const needAI = [];

  for (const q of quiz.questions) {
    const a = answers[q.id];
    const base = {
      id: q.id, type: q.type, skill: q.skill, difficulty: q.difficulty, prompt: q.prompt,
      options: q.options, answer: a ?? null, seconds: times[q.id] ?? null,
      model_answer: q.model_answer, explanation: q.explanation,
      source_quote: q.source_quote, timestamp: q.timestamp,
    };
    if (q.type === "mcq") {
      const ok = a !== null && a !== undefined && a !== "" && Number(a) === q.correct_index;
      results.push({ ...base, correct_index: q.correct_index, score: ok ? 100 : 0, verdict: ok ? "correct" : "incorrect" });
    } else if (q.type === "true_false") {
      const ok = typeof a === "boolean" && a === q.correct_bool;
      results.push({ ...base, correct_bool: q.correct_bool, score: ok ? 100 : 0, verdict: ok ? "correct" : "incorrect" });
    } else if (q.type === "fill_blank") {
      const ok = a && (q.accepted_answers || []).some((x) => norm(x) === norm(a));
      if (ok || !a || !String(a).trim()) {
        results.push({ ...base, accepted_answers: q.accepted_answers, score: ok ? 100 : 0, verdict: ok ? "correct" : "incorrect" });
      } else {
        // Not an exact match: let the grader judge synonyms / near-misses.
        results.push({ ...base, accepted_answers: q.accepted_answers, pending: true });
        needAI.push({ ...q, answer: a });
      }
    } else {
      if (!a || !String(a).trim()) {
        results.push({ ...base, key_points: q.key_points, score: 0, accuracy: 0, completeness: 0, similarity: 0, verdict: "incorrect", feedback: "No answer given.", missed_points: q.key_points });
      } else {
        results.push({ ...base, key_points: q.key_points, pending: true });
        needAI.push({ ...q, answer: a });
      }
    }
  }

  const [grades, dump] = await Promise.all([
    gradeOpen(needAI),
    brainDump !== null ? gradeBrainDump({ keyIdeas: quiz.key_ideas, summary: quiz.summary, answer: brainDump }) : null,
  ]);

  for (const g of grades) {
    const r = results.find((x) => x.id === g.id);
    if (!r) continue;
    delete r.pending;
    Object.assign(r, g);
  }
  for (const r of results) {
    if (r.pending) { delete r.pending; r.score = 0; r.verdict = "incorrect"; r.feedback = "This answer could not be marked automatically. Try handing the paper in again."; }
  }

  if (dump) {
    dump.ideas = dump.ideas.map((d, i) => ({ ...d, timestamp: quiz.key_ideas[i]?.timestamp ?? null }));
    dump.answer = brainDump;
  }

  const scored = mode === "dump" ? [] : results;
  const recall = scored.filter((r) => r.skill === "recall").map((r) => r.score);
  if (dump) recall.push(dump.coverage);
  const understanding = scored.filter((r) => r.skill !== "recall").map((r) => r.score);

  const byType = {};
  for (const r of scored) (byType[r.type] ||= []).push(r.score);
  for (const k in byType) byType[k] = avg(byType[k]);

  const all = scored.map((r) => r.score);
  if (dump) all.push(dump.coverage);

  // Rewatch list: weak spots, ordered by where they appear in the video.
  const rewatch = [
    ...scored.filter((r) => r.score < 70).map((r) => ({ label: r.prompt, timestamp: r.timestamp })),
    ...(dump ? dump.ideas.filter((d) => d.status === "missed").map((d) => ({ label: d.idea, timestamp: d.timestamp })) : []),
  ].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));

  return {
    score: avg(all) ?? 0,
    retention: avg(recall),
    understanding: avg(understanding),
    byType,
    correct: scored.filter((r) => r.verdict === "correct").length,
    total: scored.length,
    results: mode === "dump" ? [] : results,
    brainDump: dump,
    rewatch,
  };
}
