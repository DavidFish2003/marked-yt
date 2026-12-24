// Fetch a YouTube video's metadata and caption transcript without an API key.

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export function parseVideoId(input) {
  if (!input) return null;
  const s = String(input).trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    const host = u.hostname.replace(/^www\.|^m\.|^music\./, "");
    if (host === "youtu.be") return u.pathname.slice(1, 12) || null;
    if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
      if (u.searchParams.get("v")) return u.searchParams.get("v").slice(0, 11);
      const m = u.pathname.match(/\/(?:shorts|embed|live|v)\/([\w-]{11})/);
      if (m) return m[1];
    }
  } catch {}
  return null;
}

export async function getMeta(videoId) {
  try {
    const r = await fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}`
    );
    if (!r.ok) throw new Error();
    const j = await r.json();
    return {
      title: j.title,
      author: j.author_name,
      thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    };
  } catch {
    return { title: null, author: null, thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` };
  }
}

function decode(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function pickTrack(tracks) {
  if (!tracks?.length) return null;
  const en = (t) => /^en/.test(t.languageCode);
  const manual = (t) => t.kind !== "asr";
  return (
    tracks.find((t) => en(t) && manual(t)) ||
    tracks.find(en) ||
    tracks.find(manual) ||
    tracks[0]
  );
}

async function tracksFromInnertube(videoId) {
  const clients = [
    { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 34, ua: "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip" },
    { clientName: "IOS", clientVersion: "20.10.4", deviceModel: "iPhone16,2", ua: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)" },
    { clientName: "WEB", clientVersion: "2.20250101.00.00", ua: UA },
  ];
  for (const c of clients) {
    try {
      const { ua, ...client } = c;
      const r = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": ua },
        body: JSON.stringify({ context: { client: { ...client, hl: "en" } }, videoId }),
      });
      if (!r.ok) continue;
      const j = await r.json();
      const tracks = j?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (tracks?.length) return { tracks, ua, lengthSeconds: +j?.videoDetails?.lengthSeconds || null };
    } catch {}
  }
  return null;
}

async function tracksFromWatchPage(videoId) {
  try {
    const r = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
      headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9", cookie: "CONSENT=YES+1" },
    });
    const html = await r.text();
    const m = html.match(/"captionTracks":(\[.*?\])/);
    if (!m) return null;
    const tracks = JSON.parse(m[1]);
    const len = html.match(/"lengthSeconds":"(\d+)"/);
    return { tracks, ua: UA, lengthSeconds: len ? +len[1] : null };
  } catch {
    return null;
  }
}

function parseTimedText(body) {
  const lines = [];
  // srv3 format: <p t="ms" d="ms">...<s>..</s></p>
  for (const m of body.matchAll(/<p\s+t="(\d+)"[^>]*>([\s\S]*?)<\/p>/g)) {
    const text = decode(m[2]);
    if (text) lines.push({ t: Math.floor(+m[1] / 1000), text });
  }
  if (lines.length) return lines;
  // classic format: <text start="s" dur="s">...</text>
  for (const m of body.matchAll(/<text\s+start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g)) {
    const text = decode(m[2]);
    if (text) lines.push({ t: Math.floor(+m[1]), text });
  }
  return lines;
}

export async function getTranscript(videoId) {
  // YouTube is occasionally flaky; retry the whole lookup a few times.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 600 * attempt));
    try {
      const out = await tryTranscript(videoId);
      if (out) return out;
    } catch {}
  }
  return null;
}

async function tryTranscript(videoId) {
  const found = (await tracksFromInnertube(videoId)) || (await tracksFromWatchPage(videoId));
  if (!found) return null;
  const track = pickTrack(found.tracks);
  if (!track?.baseUrl) return null;
  const url = track.baseUrl.replace(/&fmt=[^&]*/, "");
  const r = await fetch(url, { headers: { "user-agent": found.ua } });
  if (!r.ok) return null;
  const lines = parseTimedText(await r.text());
  if (!lines.length) return null;
  return {
    lines,
    language: track.languageCode,
    autoGenerated: track.kind === "asr",
    lengthSeconds: found.lengthSeconds,
  };
}

// Group caption fragments into ~20s chunks with [mm:ss] markers for the model.
export function formatTranscript(lines) {
  const out = [];
  let cur = null;
  for (const l of lines) {
    if (!cur || l.t - cur.t >= 20) {
      if (cur) out.push(cur);
      cur = { t: l.t, text: l.text };
    } else cur.text += " " + l.text;
  }
  if (cur) out.push(cur);
  return out.map((c) => `[${fmtTime(c.t)}] ${c.text}`).join("\n");
}

export function fmtTime(s) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
