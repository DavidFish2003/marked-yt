// Storage: Vercel Blob in production, in-memory for the local harness (dev.mjs).
import { put, get } from "@vercel/blob";

const mem = (globalThis.__memStores ||= new Map());
function memStore(name) {
  if (!mem.has(name)) mem.set(name, new Map());
  const m = mem.get(name);
  return {
    get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
    setJSON: async (k, v) => void m.set(k, JSON.stringify(v)),
  };
}

function blobStore(name) {
  const path = (k) => `${name}/${String(k).replace(/[^\w-]/g, "")}.json`;
  return {
    async get(k) {
      // useCache:false reads from origin, so a value we just overwrote is never stale.
      const r = await get(path(k), { access: "private", useCache: false });
      if (!r || !r.stream) return null;
      return JSON.parse(await new Response(r.stream).text());
    },
    async setJSON(k, v) {
      await put(path(k), JSON.stringify(v), {
        access: "private",
        allowOverwrite: true,
        addRandomSuffix: false,
        contentType: "application/json",
        cacheControlMaxAge: 60,
      });
    },
  };
}

export const store = (name) => (globalThis.__localDev ? memStore(name) : blobStore(name));

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export const fail = (message, status = 400, code) => json({ error: message, code }, status);

export function newId(len = 8) {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}

// Strip everything that would give answers away.
export function publicQuiz(quiz) {
  return {
    id: quiz.id,
    title: quiz.title,
    video: quiz.video,
    settings: quiz.settings,
    keyIdeaCount: quiz.key_ideas?.length || 0,
    createdAt: quiz.createdAt,
    questions: quiz.questions.map((q) => ({
      id: q.id, type: q.type, skill: q.skill, difficulty: q.difficulty, prompt: q.prompt, options: q.options,
    })),
  };
}
