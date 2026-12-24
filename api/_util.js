// Shared helper: wrap a handler so unexpected errors return JSON instead of a crash page.
import { fail } from "../lib/store.mjs";
export const handler = (fn) => ({
  async fetch(req) {
    try { return await fn(req); }
    catch (err) {
      console.error(err);
      return fail(err?.message || "Something went wrong.", err?.code === "RATE_LIMIT" ? 429 : 500, err?.code);
    }
  },
});
