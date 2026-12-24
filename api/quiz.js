import { store, json, fail, publicQuiz } from "../lib/store.mjs";
import { handler } from "./_util.js";

export default handler(async (req) => {
  const id = new URL(req.url).searchParams.get("id");
  const quiz = id && (await store("quizzes").get(id));
  if (!quiz) return fail("Quiz not found", 404);
  return json(publicQuiz(quiz));
});
