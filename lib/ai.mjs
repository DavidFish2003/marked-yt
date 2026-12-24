// AI layer: Google Gemini (free tier). Gemini reads public YouTube videos
// directly from their URL, so no transcript scraping is needed.
import { GoogleGenAI } from "@google/genai";
import * as z from "zod/v4";
import { mockQuiz, mockGrades, mockDump } from "./mock.mjs";

const MOCK = () => process.env.MOCK_AI === "1";
// Tried in order; the next one is used if a model is unavailable or rate-limited.
const MODELS = (process.env.GEMINI_MODELS || "gemini-helium,gemini-3.8-flash,gemini-3.5-flash-lite")
  .split(",").map((s) => s.trim()).filter(Boolean);

let _client;
const client = () => (_client ||= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));

export class AIError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

function explain(err) {
  const s = err?.status ?? err?.code;
  const msg = String(err?.message || "");
  if (s === 429 || /quota|rate/i.test(msg)) return new AIError("The AI is busy (free daily limit reached). Try again in a little while.", "RATE_LIMIT");
  if (s === 401 || s === 403 || /api key/i.test(msg)) return new AIError("The server's AI key is missing or invalid.", "AUTH");
  if (/private|unlisted|not available|unavailable|cannot access|could not process/i.test(msg))
    return new AIError("The AI couldn't open that video (it may be private, unlisted, age-restricted or a live stream). Paste the transcript instead.", "VIDEO");
  return new AIError(msg || "The AI request failed.", "AI");
}

// Plain JSON Schema for Gemini, minus zod's "$schema" key and its huge integer bounds.
const toSchema = (schema) =>
  JSON.parse(JSON.stringify(z.toJSONSchema(schema, { target: "draft-7" })), (k, v) =>
    k === "$schema" || ((k === "minimum" || k === "maximum") && Math.abs(v) > 1e12) ? undefined : v);

async function ask({ system, input, schema, thinking = "medium" }) {
  let last;
  for (const model of MODELS) {
    try {
      const res = await client().interactions.create({
        model,
        store: false,
        system_instruction: system,
        input,
        generation_config: { thinking_level: thinking, max_output_tokens: 32000 },
        response_format: { type: "text", mime_type: "application/json", schema: toSchema(schema) },
      });
      if (res.status && res.status !== "completed") throw new Error(`Model finished with status "${res.status}".`);
      const text = res.output_text || "";
      let data;
      try { data = JSON.parse(text); } catch { throw new Error("The model returned malformed JSON."); }
      const parsed = schema.safeParse(data);
      if (!parsed.success) throw new Error("The model's answer didn't match the expected format.");
      return parsed.data;
    } catch (err) {
      last = err;
      const s = err?.status;
      // Move to the next model only for availability problems.
      if (!(s === 404 || s === 429 || s === 500 || s === 503 || /not found|overloaded|unavailable|quota/i.test(String(err?.message)))) break;
    }
  }
  throw explain(last);
}

/* ---------------- Quiz generation ---------------- */

const Question = z.object({
  type: z.enum(["mcq", "true_false", "fill_blank", "short_answer", "explain"]),
  skill: z.enum(["recall", "understanding", "application"]),
  difficulty: z.enum(["easy", "medium", "hard"]),
  timestamp: z.number().int().describe("Seconds into the video where this is discussed"),
  source_quote: z.string().describe("Short excerpt of what is said or shown at that moment that supports the answer"),
  prompt: z.string().describe("The question. For fill_blank, mark the blank with ____."),
  options: z.array(z.string()).describe("mcq: exactly 4 options. Other types: empty array"),
  correct_index: z.number().int().describe("mcq: 0-based index of the right option. Other types: -1"),
  correct_bool: z.boolean().describe("true_false: whether the statement is true. Other types: false"),
  accepted_answers: z.array(z.string()).describe("fill_blank: acceptable answers, most canonical first. Other types: empty array"),
  model_answer: z.string().describe("The ideal answer, written as a strong learner would put it"),
  key_points: z.array(z.string()).describe("For open questions: the 2-4 points a full answer must cover. Else 1 point."),
  explanation: z.string().describe("Why the answer is right, grounded in what the video says"),
});

const QuizSchema = z.object({
  title: z.string().describe("A short title for the quiz"),
  video_title: z.string().describe("The video's own title if known, else a descriptive title"),
  summary: z.string().describe("2-3 sentence summary of what the video teaches"),
  key_ideas: z.array(z.object({ idea: z.string(), timestamp: z.number().int() }))
    .describe("The 6-12 most important ideas in the video, in order, with the second each is introduced"),
  questions: z.array(Question),
});

const TYPE_LABEL = {
  mcq: "multiple choice (4 options, one correct, plausible distractors drawn from the video's own concepts)",
  true_false: "true/false (statements that test a precise claim; avoid trivially obvious ones)",
  fill_blank: "fill in the blank (a single key term, name or number)",
  short_answer: "short answer (1-3 sentences)",
  explain: "explain in your own words (asks the learner to explain a concept, mechanism or argument)",
};

const QUIZ_SYSTEM = `You write retention and comprehension quizzes for people who have just watched a video.
Your goal is to measure how much the viewer actually took in, so:
- Every question must be answerable from the video alone. Never test outside knowledge.
- Spread questions across the whole video, start to end, not just the first minutes.
- Prioritise the ideas the video treats as important over incidental details, asides, intros or sponsor reads.
- Mix skills: "recall" (did they retain a fact, term, example or number), "understanding" (can they explain why or how), "application" (can they use the idea in a new situation the video did not cover verbatim).
- Write questions plainly, as a good teacher would. Don't start every question with "According to the video".
- Timestamps are seconds from the start of the video and must point to where the idea is discussed.
- For mcq, double-check that correct_index points at the right option.`;

export async function generateQuiz({ videoUrl, transcript, title, count, difficulty, types, focus }) {
  if (MOCK()) return mockQuiz({ count, types });
  const ask_ = `Write exactly ${count} questions about this video.
Difficulty: ${difficulty}.
Allowed question types, use a balanced mix of only these:${types.map((t) => `\n- ${t}: ${TYPE_LABEL[t]}`).join("")}
${focus ? `\nThe quiz taker asked to focus on: ${focus}\n` : ""}
Order questions roughly as the topics appear in the video.`;

  const input = transcript
    ? [{ type: "text", text: `Video: ${title || "Untitled"}\n\n<transcript>\n${transcript}\n</transcript>\n\n${ask_}` }]
    : [
        // Low resolution and sparse frames keep long videos inside the free tier; the audio carries most of the content.
        { type: "video", uri: videoUrl, resolution: "low", processing: { type: "static", fps: 0.25 } },
        { type: "text", text: ask_ },
      ];

  const quiz = await ask({ system: QUIZ_SYSTEM, input, schema: QuizSchema, thinking: "medium" });
  quiz.questions = quiz.questions
    .filter((q) => types.includes(q.type))
    .filter((q) => q.type !== "mcq" || (q.options.length >= 2 && q.correct_index >= 0 && q.correct_index < q.options.length))
    .map((q, i) => ({ ...q, options: q.type === "mcq" ? q.options : null, id: `q${i + 1}` }));
  if (!quiz.questions.length) throw new AIError("The AI couldn't write questions for this video. Try again or paste the transcript.", "AI");
  return quiz;
}

/* ---------------- Grading ---------------- */

// "analysis" comes first so the model reasons before it scores.
const GradeSchema = z.object({
  grades: z.array(z.object({
    id: z.string(),
    analysis: z.string().describe("Your reasoning: compare the answer with each key point and the video, before scoring"),
    feedback: z.string().describe("1-3 sentences, addressed to the learner as 'you'"),
    missed_points: z.array(z.string()),
    accuracy: z.number().int().describe("0-100: is what they said correct per the video"),
    completeness: z.number().int().describe("0-100: how many key points they covered"),
    similarity: z.number().int().describe("0-100: how close in meaning their answer is to the model answer"),
    score: z.number().int().describe("0-100 overall"),
    verdict: z.enum(["correct", "partial", "incorrect"]),
  })),
});

const DumpSchema = z.object({
  analysis: z.string().describe("Your reasoning: go through the key ideas and what the learner wrote, before judging"),
  ideas: z.array(z.object({ idea: z.string(), status: z.enum(["recalled", "partial", "missed"]), note: z.string() })),
  misconceptions: z.array(z.string()).describe("Things they stated that contradict the video"),
  accuracy: z.number().int().describe("0-100: how much of what they wrote is correct per the video"),
  feedback: z.string().describe("2-4 sentences to the learner as 'you'"),
});

const GRADER = `You grade a learner's answers about a video they watched. Be fair and consistent, like a good teacher:
- Judge meaning, not wording. Paraphrases, synonyms and minor spelling errors are fine.
- Reward correct ideas even if phrased informally; penalise statements that are wrong per the video.
- Do not reward length or padding. A short, precise answer can score 100.
- Blank or "I don't know" answers score 0.
- Feedback names what they got right and the most important thing they missed.`;

export async function gradeOpen(items) {
  if (!items.length) return [];
  if (MOCK()) return mockGrades(items);
  const ids = items.map((it) => it.id);
  const body = items.map((it) => `<item id="${it.id}" type="${it.type}">
<question>${it.prompt}</question>
<model_answer>${it.model_answer}</model_answer>
<key_points>${it.key_points.join(" | ")}</key_points>
<video_excerpt>${it.source_quote}</video_excerpt>
<learner_answer>${it.answer || "(blank)"}</learner_answer>
</item>`).join("\n\n");
  const text = `There are ${ids.length} items (ids: ${ids.join(", ")}). Return exactly one complete grade per id, with real scores and feedback for every one.\n\n${body}`;
  const valid = (g) => g && typeof g.feedback === "string" && g.feedback.trim().length > 10;
  const byId = new Map();
  for (let attempt = 0; attempt < 2 && byId.size < ids.length; attempt++) {
    const out = await ask({ system: GRADER, input: text, schema: GradeSchema, thinking: "medium" });
    for (const g of out.grades) if (ids.includes(g.id) && valid(g) && !byId.has(g.id)) {
      const { analysis, ...rest } = g;
      byId.set(g.id, rest);
    }
  }
  return [...byId.values()];
}

export async function gradeBrainDump({ keyIdeas, summary, answer }) {
  if (MOCK()) return mockDump(keyIdeas);
  const text = `The learner was asked to write down everything they remember from the video, from memory.

<video_summary>${summary}</video_summary>
<key_ideas>
${keyIdeas.map((k, i) => `${i + 1}. ${k.idea}`).join("\n")}
</key_ideas>
<learner_recall>
${answer || "(blank)"}
</learner_recall>

For each of the ${keyIdeas.length} key ideas, in the same order and wording, say whether they recalled it, partially recalled it, or missed it.`;
  let out;
  for (let attempt = 0; attempt < 2; attempt++) {
    out = await ask({ system: GRADER, input: text, schema: DumpSchema, thinking: "medium" });
    if (out.ideas.length === keyIdeas.length && out.feedback.trim()) break;
  }
  const ideas = keyIdeas.map((k, i) => ({ idea: k.idea, status: out.ideas[i]?.status || "missed", note: out.ideas[i]?.note || "" }));
  const pts = { recalled: 1, partial: 0.5, missed: 0 };
  const coverage = Math.round((100 * ideas.reduce((a, d) => a + pts[d.status], 0)) / Math.max(1, ideas.length));
  return { coverage, accuracy: out.accuracy, ideas, misconceptions: out.misconceptions, feedback: out.feedback };
}
