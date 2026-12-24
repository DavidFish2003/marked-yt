import { store, json, fail } from "../lib/store.mjs";
import { handler } from "./_util.js";

export default handler(async (req) => {
  const id = new URL(req.url).searchParams.get("id");
  const r = id && (await store("reports").get(id));
  if (!r) return fail("Report not found", 404);
  return json(r);
});
