import { store, json, fail } from "../lib/store.mjs";
import { handler } from "./_util.js";

export default handler(async (req) => {
  const id = new URL(req.url).searchParams.get("quiz");
  if (!id) return fail("Missing quiz");
  const list = (await store("attempts").get(id)) || [];
  list.sort((a, b) => b.score - a.score || a.createdAt - b.createdAt);
  return json({ attempts: list.slice(0, 100) });
});
