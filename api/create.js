import { parseVideoId, getMeta } from "../lib/youtube.mjs";
import { store, json, fail, newId, publicQuiz } from "../lib/store.mjs";
import { generateQuiz } from "../lib/ai.mjs";
import { handler } from "./_util.js";

const TYPES = ["mcq", "true_false", "fill_blank", "short_answer", "explain"];
const MAX_CHARS = 300_000;

export default handler(async (req) => {
  if (req.method !== "POST") return fail("POST only", 405);
  if (!process.env.GEMINI_API_KEY && process.env.MOCK_AI !== "1")
    return fail("The server is missing its AI key. Ask the site owner to set GEMINI_API_KEY.", 500);
  let body;
  try { body = await req.json(); } catch { return fail("Bad request"); }

  const s = body.settings || {};
  const settings = {
    count: [5, 10, 15, 20].includes(+s.count) ? +s.count : 10,
    difficulty: ["easy", "medium", "hard", "mixed"].includes(s.difficulty) ? s.difficulty : "medium",
    types: (Array.isArray(s.types) ? s.types : TYPES).filter((t) => TYPES.includes(t)),
    focus: String(s.focus || "").slice(0, 300),
  };
  if (!settings.types.length) settings.types = TYPES;

  const videoId = parseVideoId(body.url);
  let transcript = String(body.transcript || "").trim();
  if (!videoId && transcript.length < 200) return fail("Paste a YouTube link (or a transcript).");
  if (transcript.length > MAX_CHARS) transcript = transcript.slice(0, MAX_CHARS);

  const meta = videoId ? await getMeta(videoId) : {};
  const q = await generateQuiz({
    videoUrl: videoId ? `https://www.youtube.com/watch?v=${videoId}` : null,
    transcript: transcript || null,
    title: meta.title,
    ...settings,
  });
  const quiz = {
    id: newId(8),
    title: q.title,
    summary: q.summary,
    key_ideas: q.key_ideas,
    questions: q.questions,
    video: {
      id: videoId,
      title: meta.title || q.video_title || null,
      author: meta.author || null,
      thumbnail: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null,
      source: transcript ? "pasted" : "video",
    },
    settings,
    createdAt: Date.now(),
  };
  await store("quizzes").setJSON(quiz.id, quiz);
  return json({ quiz: publicQuiz(quiz) });
});
