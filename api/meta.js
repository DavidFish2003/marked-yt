import { parseVideoId, getMeta } from "../lib/youtube.mjs";
import { json, fail } from "../lib/store.mjs";
import { handler } from "./_util.js";

export default handler(async (req) => {
  const id = parseVideoId(new URL(req.url).searchParams.get("url"));
  if (!id) return fail("That doesn't look like a YouTube link.");
  return json({ videoId: id, ...(await getMeta(id)) });
});
