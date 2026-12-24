const $app = document.getElementById("app");

/* ---------- helpers ---------- */
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtTime = (s) => {
  if (s == null) return "";
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`;
};
const ytLink = (videoId, t) => (videoId ? `https://www.youtube.com/watch?v=${videoId}${t != null ? `&t=${t}s` : ""}` : null);
const tsTag = (video, t) => {
  if (t == null) return "";
  const href = ytLink(video?.id, t);
  return href
    ? `<a class="ts" href="${href}" target="_blank" rel="noopener">▶ ${fmtTime(t)}</a>`
    : `<span class="ts">${fmtTime(t)}</span>`;
};
const toast = (msg) => {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("show"), 2200);
};
const copy = async (text) => {
  try { await navigator.clipboard.writeText(text); toast("Link copied"); }
  catch { prompt("Copy this link:", text); }
};

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "content-type": "application/json", ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const e = new Error(data.error || `Request failed (${res.status})`);
    e.code = data.code;
    throw e;
  }
  return data;
}

// Runs a request while ticking the working screen's clock.
async function withTicks(promise, onTick) {
  const started = Date.now();
  const t = setInterval(() => onTick?.(Date.now() - started), 500);
  try { return await promise; } finally { clearInterval(t); }
}

const LS = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const TYPE_NAME = {
  mcq: "Multiple choice", true_false: "True or false", fill_blank: "Fill the blank",
  short_answer: "Short answer", explain: "Explain it",
};
const TIME_LIMIT = { mcq: 30, true_false: 20, fill_blank: 40, short_answer: 120, explain: 180 };
const DUMP_LIMIT = 300;

/* ---------- router ---------- */
const memo = { quiz: {}, report: {} };

function go(path, replace) {
  history[replace ? "replaceState" : "pushState"]({}, "", path);
  route();
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-link]");
  if (!a || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  const href = a.getAttribute("href");
  go(href);
  if (href.includes("#")) setTimeout(() => document.getElementById(href.split("#")[1])?.scrollIntoView({ behavior: "smooth" }), 50);
});
window.addEventListener("popstate", route);

let cleanup = null;
function mount(html) {
  cleanup?.();
  cleanup = null;
  $app.innerHTML = `<div class="fade">${html}</div>`;
  window.scrollTo(0, 0);
}

function route() {
  const p = location.pathname;
  let m;
  if ((m = p.match(/^\/q\/([\w-]+)/))) return showIntro(m[1]);
  if ((m = p.match(/^\/r\/([\w-]+)/))) return showReport(m[1]);
  showHome();
}

/* ---------- home ---------- */
const PRESETS = {
  mixed: ["mcq", "true_false", "fill_blank", "short_answer", "explain"],
  retention: ["mcq", "true_false", "fill_blank"],
  understanding: ["short_answer", "explain"],
};
const setup = LS.get("marked.setup", { count: 10, difficulty: "medium", types: PRESETS.mixed, focus: "" });

function showHome() {
  document.title = "Marked — test what you kept from a video";
  const papers = LS.get("marked.history", []);
  mount(`
    <section class="hero">
      <h1 class="display">You watched it.<br/>Now <em>prove</em> it.</h1>
      <p class="lede">Paste any YouTube video you've spent time with. Marked sets you a paper on it, grades your answers against what the video actually said, and shows you what stuck and what didn't.</p>
    </section>

    <form id="f" autocomplete="off">
      <div class="paste">
        <label class="label" for="url">YouTube link</label>
        <input id="url" class="field" placeholder="https://www.youtube.com/watch?v=…" inputmode="url" />
        <div id="preview" class="preview"></div>
        <div id="imported" class="share" hidden></div>
        <div id="pasteWrap" hidden style="margin-top:18px">
          <label class="label" for="tx">Transcript</label>
          <textarea id="tx" class="box" rows="7" placeholder="On YouTube: open the description, click “Show transcript”, select all the text in that panel, and paste it here."></textarea>
        </div>
        <div style="display:flex;gap:22px;flex-wrap:wrap;margin-top:12px">
          <button type="button" class="linkbtn" id="pasteToggle">Paste a transcript instead</button>
          <button type="button" class="linkbtn" id="helpToggle">Video won't load?</button>
        </div>
        <div id="help" class="help-panel" hidden>
          <p><b>Marked watches the video itself</b>, so any public YouTube video works. Private, unlisted, members-only, age-restricted and live videos can't be opened.</p>
          <p>For those, paste the transcript: on YouTube, expand the description, click <i>Show transcript</i>, select the text in that panel, copy it, and paste it here using “Paste a transcript instead”.</p>
        </div>
      </div>

      <div class="settings">
        <div class="row">
          <span class="label">Questions</span>
          <div><div class="seg" data-k="count">
            ${[5, 10, 15, 20].map((n) => `<button type="button" data-v="${n}" aria-pressed="${setup.count === n}">${n}</button>`).join("")}
          </div></div>
        </div>
        <div class="row">
          <span class="label">Difficulty</span>
          <div><div class="seg" data-k="difficulty">
            ${["easy", "medium", "hard", "mixed"].map((d) => `<button type="button" data-v="${d}" aria-pressed="${setup.difficulty === d}">${d[0].toUpperCase() + d.slice(1)}</button>`).join("")}
          </div></div>
        </div>
        <div class="row">
          <span class="label">Question style</span>
          <div>
            <div class="seg" id="presets" style="margin-bottom:12px">
              <button type="button" data-p="mixed">Mixed</button>
              <button type="button" data-p="retention">Retention</button>
              <button type="button" data-p="understanding">Understanding</button>
            </div>
            <div class="chips" id="types">
              ${Object.entries(TYPE_NAME).map(([k, v]) => `<button type="button" class="chip" data-t="${k}" aria-pressed="${setup.types.includes(k)}"><span class="tick"></span>${v}</button>`).join("")}
            </div>
            <div class="help">Retention questions check facts you can recall. Understanding questions ask you to explain ideas in your own words.</div>
          </div>
        </div>
        <div class="row">
          <label class="label" for="focus">Focus <span class="muted">(optional)</span></label>
          <div><input id="focus" class="box" maxlength="300" placeholder="e.g. the part about scaling laws" value="${esc(setup.focus)}" /></div>
        </div>
      </div>

      <div class="actions">
        <button class="btn" id="go" type="submit">Set my paper →</button>
        <span class="hint">Takes about a minute.</span>
      </div>
      <div class="err" id="err"></div>
    </form>

    <section class="method">
      <h2 class="h2">How it's marked</h2>
      <ol>
        <li><b>Questions come from the video.</b><p>Nothing you couldn't have learned from the video itself, spread from the first minute to the last.</p></li>
        <li><b>Written answers are graded on meaning.</b><p>Your wording doesn't have to match. Each answer is scored for accuracy, how many key points you hit, and how close it is to what the video said.</p></li>
        <li><b>You get two numbers that matter.</b><p>Retention, for what you can recall, and understanding, for what you can explain and apply, plus the exact moments worth rewatching.</p></li>
      </ol>
    </section>

    <section class="papers" id="papers">
      <h2 class="h2">Your papers</h2>
      ${papers.length
        ? `<ul class="paperlist">${papers.slice(0, 30).map((p) => `
          <li><a href="/r/${p.reportId}" data-link>
            <div class="pt">${esc(p.title)}</div>
            <div class="pm">${new Date(p.date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })} · ${p.mode === "dump" ? "Brain dump" : `${p.total} questions`}${p.retention != null ? ` · retention ${p.retention}` : ""}${p.understanding != null ? ` · understanding ${p.understanding}` : ""}</div>
          </a><span class="ps">${p.score}</span></li>`).join("")}</ul>`
        : `<p class="muted">Papers you take will show up here, so you can see how your recall changes over time.</p>`}
    </section>
  `);

  const f = document.getElementById("f");
  const url = document.getElementById("url");
  const preview = document.getElementById("preview");
  const pasteWrap = document.getElementById("pasteWrap");
  const err = document.getElementById("err");

  const save = () => LS.set("marked.setup", setup);
  f.querySelectorAll(".seg[data-k]").forEach((seg) =>
    seg.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const k = seg.dataset.k;
      setup[k] = k === "count" ? +b.dataset.v : b.dataset.v;
      seg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b));
      save();
    })
  );
  const syncChips = () => {
    document.querySelectorAll("#types .chip").forEach((c) => c.setAttribute("aria-pressed", setup.types.includes(c.dataset.t)));
    document.querySelectorAll("#presets button").forEach((b) => {
      const p = PRESETS[b.dataset.p];
      b.setAttribute("aria-pressed", p.length === setup.types.length && p.every((t) => setup.types.includes(t)));
    });
  };
  syncChips();
  document.getElementById("types").addEventListener("click", (e) => {
    const c = e.target.closest(".chip"); if (!c) return;
    const t = c.dataset.t;
    setup.types = setup.types.includes(t) ? setup.types.filter((x) => x !== t) : [...setup.types, t];
    if (!setup.types.length) setup.types = [t];
    syncChips(); save();
  });
  document.getElementById("presets").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    setup.types = [...PRESETS[b.dataset.p]];
    syncChips(); save();
  });
  const showPaste = (on) => {
    pasteWrap.hidden = !on;
    document.getElementById("pasteToggle").textContent = on ? "Use the video's captions instead" : "Paste a transcript instead";
  };
  document.getElementById("pasteToggle").addEventListener("click", () => {
    showPaste(pasteWrap.hidden);
    if (!pasteWrap.hidden) document.getElementById("tx").focus();
  });
  document.getElementById("helpToggle").addEventListener("click", () => {
    const h = document.getElementById("help"); h.hidden = !h.hidden;
  });

  const showVideo = (m) => {
    preview.innerHTML = `<img src="${esc(m.thumbnail || `https://i.ytimg.com/vi/${m.id || m.videoId}/hqdefault.jpg`)}" alt="" /><div><div class="t">${esc(m.title || "YouTube video")}</div><div class="a">${esc(m.author || "")}</div></div>`;
  };
  const renderImported = () => {
    const box = document.getElementById("imported");
    if (!imported) { box.hidden = true; return; }
    url.value = imported.url;
    showVideo(imported.video);
    box.hidden = false;
    box.innerHTML = `<span style="font-size:14px">Transcript loaded from YouTube (${Math.round(imported.transcript.length / 1000)}k characters). Pick your settings and set the paper.</span><button type="button" class="linkbtn" id="clearImport">Clear</button>`;
    document.getElementById("clearImport").addEventListener("click", () => { imported = null; url.value = ""; preview.innerHTML = ""; renderImported(); });
  };
  onImport = renderImported;
  renderImported();
  if (lastUrl && !imported) { url.value = lastUrl; url.dispatchEvent(new Event("input")); }

  let metaT;
  url.addEventListener("input", () => {
    clearTimeout(metaT);
    err.textContent = "";
    if (imported && url.value.trim() !== imported.url) { imported = null; renderImported(); }
    const v = url.value.trim();
    if (!v) { preview.innerHTML = ""; return; }
    metaT = setTimeout(async () => {
      try {
        const m = await api(`/api/meta?url=${encodeURIComponent(v)}`);
        if (url.value.trim() !== v) return;
        showVideo(m);
      } catch (e) {
        preview.innerHTML = `<span class="err" style="margin:0">${esc(e.message)}</span>`;
      }
    }, 350);
  });

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    setup.focus = document.getElementById("focus").value.trim();
    save();
    const link = url.value.trim();
    lastUrl = link;
    const pasted = pasteWrap.hidden ? "" : document.getElementById("tx").value.trim();
    if (!link && !pasted && !imported) { err.textContent = "Paste a YouTube link first."; url.focus(); return; }
    if (!pasteWrap.hidden && pasted.length < 200) { err.textContent = "That transcript looks too short. Copy the whole transcript panel."; return; }
    const btn = document.getElementById("go");
    btn.disabled = true;
    btn.textContent = "Setting your paper…";
    try {
      const transcript = pasted || imported?.transcript || "";
      const req = api("/api/create", { method: "POST", body: { url: link, transcript, settings: setup } });
      const title = preview.querySelector(".t")?.textContent;
      imported = null;
      const { quiz } = await working("Setting your paper", [
        transcript ? "Reading the transcript" : "Watching the video", "Finding the ideas that matter", "Writing questions", "Checking the answers against the video",
      ], { title }, (tick) => withTicks(req, tick));
      memo.quiz[quiz.id] = quiz;
      lastUrl = "";
      LS.set("marked.mine", [quiz.id, ...LS.get("marked.mine", [])].slice(0, 200));
      go(`/q/${quiz.id}`);
    } catch (e2) {
      if (!document.getElementById("f")) showHome();
      document.getElementById("err").textContent = e2.message;
      if (e2.code === "NO_TRANSCRIPT") {
        showPaste(true);
        document.getElementById("help").hidden = false;
      }
      const b = document.getElementById("go");
      b.disabled = false;
      b.textContent = "Set my paper →";
    }
  });
}

/* ---------- import from the "Send to Marked" bookmarklet ---------- */
let imported = null, lastUrl = "", onImport = null;


if (new URLSearchParams(location.search).get("import") === "1" && window.opener) {
  let tries = 0;
  const ping = setInterval(() => {
    if (++tries > 60 || imported) return clearInterval(ping);
    try { window.opener.postMessage("marked-ready", "*"); } catch {}
  }, 500);
  window.addEventListener("message", (e) => {
    if (!/^https:\/\/((www|m)\.)?youtube\.com$/.test(e.origin)) return;
    const d = e.data;
    if (!d || d.type !== "marked-import" || typeof d.transcript !== "string" || d.transcript.length < 50) return;
    imported = {
      url: String(d.url).slice(0, 200),
      transcript: d.transcript.slice(0, 300000),
      video: { id: d.video?.id, title: d.video?.title, author: d.video?.author, lengthSeconds: d.video?.lengthSeconds, source: "bookmarklet" },
    };
    clearInterval(ping);
    history.replaceState({}, "", "/");
    if (location.pathname === "/" && onImport) onImport();
    else go("/");
    toast("Transcript loaded");
  });
}

/* ---------- working screen ---------- */
async function working(title, steps, video, run) {
  mount(`
    <section class="working">
      <h1 class="display">${esc(title)}…</h1>
      ${video?.title ? `<p class="lede">${esc(video.title)}</p>` : ""}
      <svg class="scribble" viewBox="0 0 220 40" aria-hidden="true"><path d="M4 28 C 30 6, 44 36, 66 18 S 104 8, 118 26 S 160 30, 176 12 S 206 22, 216 16"/></svg>
      <ol class="steps">${steps.map((s, i) => `<li data-i="${i}">${esc(s)}</li>`).join("")}</ol>
      <p class="mono muted" id="elapsed" style="margin-top:24px">0:00</p>
    </section>`);
  const lis = [...document.querySelectorAll(".steps li")];
  const per = 14000;
  const tick = (ms) => {
    const k = Math.min(steps.length - 1, Math.floor(ms / per));
    lis.forEach((li, i) => { li.className = i < k ? "done" : i === k ? "on" : ""; });
    const el = document.getElementById("elapsed");
    if (el) el.textContent = fmtTime(ms / 1000);
  };
  tick(0);
  return run(tick);
}

/* ---------- quiz intro ---------- */
async function showIntro(id) {
  let quiz = memo.quiz[id];
  if (!quiz) {
    mount(`<p class="muted">Loading paper…</p>`);
    try { quiz = memo.quiz[id] = await api(`/api/quiz?id=${id}`); }
    catch (e) { return mount(`<h1 class="h2">That paper doesn't exist.</h1><p class="muted">${esc(e.message)}</p><a class="btn" href="/" data-link>Make a new one</a>`); }
  }
  document.title = `${quiz.title} — Marked`;
  const mine = LS.get("marked.mine", []).includes(id);
  const shareUrl = `${location.origin}/q/${id}`;
  const v = quiz.video || {};
  const n = quiz.questions.length;
  const types = [...new Set(quiz.questions.map((q) => TYPE_NAME[q.type]))];
  const pref = LS.get("marked.take", { mode: "quiz", timed: false, name: "" });

  mount(`
    <section class="intro">
      <h1 class="display" style="font-size:46px">${esc(quiz.title)}</h1>
      ${v.title ? `<div class="vid">
          ${v.thumbnail ? `<img src="${esc(v.thumbnail)}" alt="" />` : ""}
          <div><div style="font:20px/1.25 var(--serif)">${esc(v.title)}</div><div class="muted" style="font-size:14px">${esc(v.author || "")}${v.id ? ` · <a href="${ytLink(v.id)}" target="_blank" rel="noopener">open on YouTube</a>` : ""}</div></div>
        </div>` : ""}
      <div class="facts">
        <span><b>${n}</b> questions</span>
        <span><b>${esc(quiz.settings?.difficulty || "medium")}</b> difficulty</span>
        <span>${esc(types.join(", "))}</span>
      </div>

      ${mine ? `<div class="share"><span class="muted" style="font-size:14px">Send this to anyone to test them on the same video:</span><code>${esc(shareUrl)}</code><button class="btn small ghost" id="copyShare">Copy link</button></div>` : ""}

      <div class="settings" style="margin-top:28px">
        <div class="row">
          <label class="label" for="name">Your name</label>
          <div><input id="name" class="box" maxlength="40" placeholder="So others can see your score" value="${esc(pref.name)}" /></div>
        </div>
        <div class="row">
          <span class="label">How to take it</span>
          <div>
            <div class="seg" id="mode">
              <button type="button" data-v="quiz">Questions</button>
              <button type="button" data-v="both">Brain dump, then questions</button>
              <button type="button" data-v="dump">Brain dump only</button>
            </div>
            <div class="help" id="modeHelp"></div>
          </div>
        </div>
        <div class="row">
          <span class="label">Timer</span>
          <label class="toggle"><input type="checkbox" id="timed" ${pref.timed ? "checked" : ""}/> Put each question on the clock</label>
        </div>
      </div>
      <div class="actions">
        <button class="btn" id="start">Start →</button>
        <span class="hint">No peeking at the video until you're done.</span>
      </div>
    </section>
    <section class="section" id="boardWrap"></section>
  `);

  const help = {
    quiz: `${n} questions, one at a time.`,
    both: `First write down everything you remember with no prompts (the toughest test of retention), then answer the ${n} questions.`,
    dump: "Write down everything you remember with no prompts. Graded on how many of the video's key ideas you recall.",
  };
  let mode = pref.mode;
  const modeEl = document.getElementById("mode");
  const syncMode = () => {
    modeEl.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === mode));
    document.getElementById("modeHelp").textContent = help[mode];
  };
  syncMode();
  modeEl.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { mode = b.dataset.v; syncMode(); } });
  document.getElementById("copyShare")?.addEventListener("click", () => copy(shareUrl));
  document.getElementById("start").addEventListener("click", () => {
    const name = document.getElementById("name").value.trim();
    const timed = document.getElementById("timed").checked;
    LS.set("marked.take", { mode, timed, name });
    take(quiz, { mode, timed, name });
  });
  renderBoard(id, null);
}

async function renderBoard(quizId, myReportId) {
  const wrap = document.getElementById("boardWrap");
  if (!wrap) return;
  try {
    const { attempts } = await api(`/api/attempts?quiz=${quizId}`);
    if (!attempts.length || !document.body.contains(wrap)) return;
    wrap.innerHTML = `
      <h2 class="h2">Who else took this paper</h2>
      <div class="sub">${attempts.length} attempt${attempts.length > 1 ? "s" : ""} so far</div>
      <table class="board"><thead><tr><th></th><th>Name</th><th>Score</th><th>Retention</th><th>Understanding</th></tr></thead>
      <tbody>${attempts.map((a, i) => `<tr class="${a.reportId === myReportId ? "me" : ""}">
        <td class="n">${i + 1}</td><td>${esc(a.name)}</td><td class="n">${a.score}</td>
        <td class="n">${a.retention ?? "–"}</td><td class="n">${a.understanding ?? "–"}</td></tr>`).join("")}</tbody></table>`;
  } catch {}
}

/* ---------- taking the quiz ---------- */
function take(quiz, { mode, timed, name }) {
  const st = {
    phase: mode === "quiz" ? "quiz" : "dump",
    idx: 0, answers: {}, times: {}, brainDump: null,
    started: Date.now(), qStarted: Date.now(),
  };
  const qs = quiz.questions;
  let timerId = null, keyHandler = null;

  const stopTimer = () => { clearInterval(timerId); timerId = null; };
  const startTimer = (limit, onEnd) => {
    stopTimer();
    if (!timed) return;
    const end = Date.now() + limit * 1000;
    const el = document.getElementById("timer");
    const upd = () => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      if (el) { el.textContent = fmtTime(left); el.classList.toggle("low", left <= 10); }
      if (left <= 0) { stopTimer(); onEnd(); }
    };
    upd();
    timerId = setInterval(upd, 250);
  };
  const setKeys = (fn) => {
    if (keyHandler) document.removeEventListener("keydown", keyHandler);
    keyHandler = fn;
    if (fn) document.addEventListener("keydown", fn);
  };
  const beforeUnload = (e) => { e.preventDefault(); e.returnValue = ""; };
  window.addEventListener("beforeunload", beforeUnload);
  const teardown = () => { stopTimer(); setKeys(null); window.removeEventListener("beforeunload", beforeUnload); };

  function renderDump() {
    mount(`
      <section class="dump">
        <div class="qbar"><span>Brain dump</span><span class="timer" id="timer"></span></div>
        <div class="qnum">Before any questions</div>
        <h1 class="qprompt">Write down everything you remember from the video.</h1>
        <p class="muted" style="margin-top:-14px">Main ideas, arguments, examples, names, numbers. Bullet points are fine. Don't look anything up.</p>
        <textarea id="dump" class="box" placeholder="Start anywhere…"></textarea>
        <div class="qnav">
          <span class="hint"><span id="wc">0</span> words</span>
          <button class="btn" id="next">${mode === "dump" ? "Hand it in" : "On to the questions →"}</button>
        </div>
      </section>`);
    cleanup = teardown;
    const ta = document.getElementById("dump");
    ta.focus();
    ta.addEventListener("input", () => { document.getElementById("wc").textContent = (ta.value.trim().match(/\S+/g) || []).length; });
    const done = () => {
      st.brainDump = ta.value;
      if (mode === "dump") return submit();
      st.phase = "quiz"; st.qStarted = Date.now(); renderQ();
    };
    document.getElementById("next").addEventListener("click", done);
    startTimer(DUMP_LIMIT, done);
  }

  function renderQ() {
    const q = qs[st.idx];
    const a = st.answers[q.id];
    const last = st.idx === qs.length - 1;
    let body = "";
    if (q.type === "mcq") {
      body = `<div class="opts">${(q.options || []).map((o, i) => `<button type="button" class="opt" data-i="${i}" aria-pressed="${a === i}"><span class="k">${"ABCD"[i]}</span><span>${esc(o)}</span></button>`).join("")}</div>`;
    } else if (q.type === "true_false") {
      body = `<div class="tf"><button type="button" class="opt" data-b="true" aria-pressed="${a === true}">True</button><button type="button" class="opt" data-b="false" aria-pressed="${a === false}">False</button></div>`;
    } else if (q.type === "fill_blank") {
      body = `<input id="txt" class="field" placeholder="Your answer" value="${esc(a || "")}" />`;
    } else {
      body = `<textarea id="txt" class="box" rows="${q.type === "explain" ? 8 : 4}" placeholder="${q.type === "explain" ? "Explain it as if to a friend who hasn't seen the video." : "A sentence or two."}">${esc(a || "")}</textarea>`;
    }
    const hint = q.type === "mcq" ? `<span class="kbd">A</span>–<span class="kbd">D</span> to choose · <span class="kbd">Enter</span> next`
      : q.type === "true_false" ? `<span class="kbd">T</span> / <span class="kbd">F</span> · <span class="kbd">Enter</span> next`
      : q.type === "fill_blank" ? `<span class="kbd">Enter</span> next` : `<span class="kbd">Ctrl</span>+<span class="kbd">Enter</span> next`;

    mount(`
      <section>
        <div class="qbar">
          <div class="ticks">${qs.map((x, i) => `<i class="${i === st.idx ? "c" : st.answers[x.id] !== undefined && st.answers[x.id] !== "" ? "d" : ""}"></i>`).join("")}</div>
          <span class="timer" id="timer"></span>
        </div>
        <div class="qnum">${st.idx + 1}.</div>
        <div class="qtype">${TYPE_NAME[q.type]} · ${q.skill}</div>
        <h1 class="qprompt">${esc(q.prompt)}</h1>
        ${body}
        <div class="qnav">
          <div style="display:flex;gap:16px;align-items:center">
            ${st.idx > 0 && !timed ? `<button class="linkbtn" id="prev">← Back</button>` : ""}
            <span class="hint">${hint}</span>
          </div>
          <div style="display:flex;gap:14px;align-items:center">
            <button class="linkbtn" id="skip">${last ? "" : "Skip"}</button>
            <button class="btn" id="next">${last ? "Hand it in" : "Next →"}</button>
          </div>
        </div>
      </section>`);
    cleanup = teardown;

    const txt = document.getElementById("txt");
    txt?.focus();
    const record = () => {
      if (txt) st.answers[q.id] = txt.value;
      st.times[q.id] = (st.times[q.id] || 0) + Math.round((Date.now() - st.qStarted) / 1000);
      st.qStarted = Date.now();
    };
    const move = (d) => {
      record();
      if (st.idx + d >= qs.length) return submit();
      st.idx = Math.max(0, st.idx + d);
      renderQ();
    };
    const pick = (el) => {
      $app.querySelectorAll(".opt").forEach((o) => o.setAttribute("aria-pressed", o === el));
      st.answers[q.id] = el.dataset.i !== undefined ? +el.dataset.i : el.dataset.b === "true";
    };
    $app.querySelectorAll(".opt").forEach((el) => el.addEventListener("click", () => pick(el)));
    document.getElementById("next").addEventListener("click", () => move(1));
    document.getElementById("prev")?.addEventListener("click", () => move(-1));
    const skip = document.getElementById("skip");
    if (last) skip.remove(); else skip.addEventListener("click", () => { if (!txt) delete st.answers[q.id]; else txt.value = ""; move(1); });

    setKeys((e) => {
      const inText = e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT";
      if (e.key === "Enter" && (!inText || e.target.tagName === "INPUT" || e.ctrlKey || e.metaKey)) { e.preventDefault(); move(1); return; }
      if (inText) return;
      const opts = [...$app.querySelectorAll(".opt")];
      if (q.type === "mcq") {
        const i = "abcd".indexOf(e.key.toLowerCase()) >= 0 ? "abcd".indexOf(e.key.toLowerCase()) : "1234".indexOf(e.key);
        if (i >= 0 && opts[i]) pick(opts[i]);
      } else if (q.type === "true_false") {
        if (e.key.toLowerCase() === "t") pick(opts[0]);
        if (e.key.toLowerCase() === "f") pick(opts[1]);
      }
    });
    startTimer(TIME_LIMIT[q.type] || 60, () => move(1));
  }

  async function submit() {
    teardown();
    const totalSeconds = Math.round((Date.now() - st.started) / 1000);
    try {
      const req = api("/api/submit", {
        method: "POST",
        body: { quizId: quiz.id, name, mode, answers: mode === "dump" ? {} : st.answers, times: st.times, brainDump: st.brainDump, totalSeconds },
      });
      const { report } = await working("Marking your paper", [
        "Checking your answers", "Comparing what you wrote with the video", "Adding up the marks",
      ], quiz.video, (tick) => withTicks(req, tick));
      memo.report[report.id] = report;
      const hist = LS.get("marked.history", []);
      hist.unshift({
        reportId: report.id, quizId: quiz.id, title: report.quiz.video?.title || report.quiz.title,
        score: report.score, retention: report.retention, understanding: report.understanding,
        total: report.total, mode, date: report.createdAt,
      });
      LS.set("marked.history", hist.slice(0, 200));
      LS.set("marked.myReports", [report.id, ...LS.get("marked.myReports", [])].slice(0, 300));
      go(`/r/${report.id}`);
    } catch (e) {
      mount(`<h1 class="h2">Marking failed</h1><p class="err">${esc(e.message)}</p><p class="muted">Your answers are still here. Try again:</p><button class="btn" id="retry">Hand it in again</button>`);
      document.getElementById("retry").addEventListener("click", submit);
    }
  }

  st.phase === "dump" ? renderDump() : renderQ();
}

/* ---------- report ---------- */
function verdictLine(s) {
  if (s >= 85) return "Excellent. This one stuck.";
  if (s >= 70) return "Solid, with a few gaps.";
  if (s >= 50) return "About half of it stuck.";
  if (s >= 25) return "Most of it slipped away.";
  return "Time for a rewatch.";
}
const markFor = (v) => (v === "correct" ? `<span class="mark ok">✓</span>` : v === "partial" ? `<span class="mark part">~</span>` : `<span class="mark no">✗</span>`);

async function showReport(id) {
  let r = memo.report[id];
  if (!r) {
    mount(`<p class="muted">Loading report…</p>`);
    try { r = memo.report[id] = await api(`/api/report?id=${id}`); }
    catch (e) { return mount(`<h1 class="h2">Report not found.</h1><p class="muted">${esc(e.message)}</p><a class="btn" href="/" data-link>Home</a>`); }
  }
  const v = r.quiz.video || {};
  const mineReport = LS.get("marked.myReports", []).includes(id);
  document.title = `${r.score}/100 on ${v.title || r.quiz.title} — Marked`;

  const metric = (val, label, desc) => `
    <div class="metric">
      <div class="v">${val == null ? "–" : val}<small>${val == null ? "" : "/100"}</small></div>
      <div class="l">${label}</div><div class="d">${desc}</div>
    </div>`;

  const answerText = (x) => {
    if (x.answer === null || x.answer === undefined || x.answer === "") return `<span class="blank">No answer</span>`;
    if (x.type === "mcq") return esc(x.options?.[x.answer] ?? "");
    if (x.type === "true_false") return x.answer ? "True" : "False";
    return esc(x.answer);
  };
  const correctText = (x) => {
    if (x.type === "mcq") return esc(x.options?.[x.correct_index] ?? "");
    if (x.type === "true_false") return x.correct_bool ? "True" : "False";
    if (x.type === "fill_blank") return esc((x.accepted_answers || [x.model_answer]).join(" / "));
    return esc(x.model_answer);
  };

  const dump = r.brainDump;
  mount(`
    <section>
      <div class="rhead">
        <div>
          <div class="muted" style="font-size:14px">${esc(r.name)} · ${new Date(r.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}${r.totalSeconds ? ` · ${fmtTime(r.totalSeconds)}` : ""}</div>
          <h1 class="display" style="font-size:44px;margin-top:8px">${esc(v.title || r.quiz.title)}</h1>
          <div class="verdict">${verdictLine(r.score)}</div>
        </div>
        <div class="score" aria-label="Score ${r.score} out of 100">
          <svg viewBox="0 0 168 150" aria-hidden="true"><path d="M92 10 C 40 6, 8 40, 12 82 C 16 126, 70 146, 112 136 C 152 126, 164 86, 152 52 C 142 24, 110 6, 70 14"/></svg>
          <span class="n">${r.score}</span><span class="of">/100</span>
        </div>
      </div>

      <div class="metrics">
        ${metric(r.retention, "Retention", "Facts, terms and examples you could recall" + (dump ? ", including your brain dump." : "."))}
        ${metric(r.understanding, "Understanding", "How well you explained and applied the ideas.")}
      </div>
      ${r.total ? `<p class="muted" style="font-size:14px">${r.correct} of ${r.total} fully correct.</p>` : ""}

      ${Object.keys(r.byType || {}).length > 1 ? `
      <div class="section">
        <h2 class="h2">By question type</h2>
        <div class="bars">${Object.entries(r.byType).map(([k, s]) => `
          <div class="bar"><span>${TYPE_NAME[k]}</span><div class="track"><div class="fill" style="width:${s}%"></div></div><span class="pct">${s}</span></div>`).join("")}</div>
      </div>` : ""}

      ${r.rewatch?.length ? `
      <div class="section">
        <h2 class="h2">Worth a rewatch</h2>
        <div class="sub">The moments behind what you missed, in video order.</div>
        <ul class="rewatch">${r.rewatch.map((w) => `<li>${tsTag(v, w.timestamp) || "<span></span>"}<span>${esc(w.label)}</span></li>`).join("")}</ul>
      </div>` : ""}

      ${dump ? `
      <div class="section">
        <h2 class="h2">Brain dump</h2>
        <div class="sub">You recalled ${dump.coverage}% of the key ideas. Accuracy of what you wrote: ${dump.accuracy}%.</div>
        <ul class="ideas">${dump.ideas.map((d) => `
          <li>${markFor(d.status === "recalled" ? "correct" : d.status)}<div><div>${esc(d.idea)} ${tsTag(v, d.timestamp)}</div><div class="note">${esc(d.note)}</div></div></li>`).join("")}</ul>
        ${dump.misconceptions?.length ? `<div class="pen" style="margin-top:20px">Careful: ${dump.misconceptions.map(esc).join(" · ")}</div>` : ""}
        <div class="pen">${esc(dump.feedback)}</div>
      </div>` : ""}

      ${r.results?.length ? `
      <div class="section">
        <h2 class="h2">Your answers</h2>
        <div class="review">${r.results.map((x, i) => {
          const open = x.type === "short_answer" || x.type === "explain" || (x.type === "fill_blank" && x.feedback);
          return `
          <div class="ritem">
            ${markFor(x.verdict)}
            <div>
              <div class="q">${i + 1}. ${esc(x.prompt)}</div>
              <div class="meta"><span>${TYPE_NAME[x.type]}</span><span>${x.skill}</span>${x.seconds != null ? `<span>${x.seconds}s</span>` : ""}<span class="mono">${x.score}/100</span>${tsTag(v, x.timestamp)}</div>
              <div class="ans">
                <div><span class="who">You</span><span class="yours ${x.verdict === "incorrect" && x.type !== "short_answer" && x.type !== "explain" ? "wrong" : ""}">${answerText(x)}</span></div>
                ${x.verdict !== "correct" || open ? `<div><span class="who">${open ? "A strong answer" : "Answer"}</span>${correctText(x)}</div>` : ""}
              </div>
              ${open && x.accuracy != null ? `<div class="subs"><span>Accuracy <b>${x.accuracy}</b></span><span>Key points <b>${x.completeness}</b></span><span>Closeness to the video <b>${x.similarity}</b></span></div>` : ""}
              ${x.feedback ? `<div class="pen">${esc(x.feedback)}</div>` : ""}
              ${x.missed_points?.length && x.verdict !== "correct" ? `<div class="explain">Missed: ${x.missed_points.map(esc).join("; ")}</div>` : ""}
              ${!open && x.explanation ? `<div class="explain">${esc(x.explanation)}</div>` : ""}
              ${x.source_quote ? `<div class="quote">“${esc(x.source_quote)}”</div>` : ""}
            </div>
          </div>`;
        }).join("")}</div>
      </div>` : ""}

      <div class="ractions">
        <a class="btn" href="/q/${r.quizId}" data-link>Retake this paper</a>
        <button class="btn ghost" id="shareQuiz">Challenge someone</button>
        ${mineReport ? `<button class="btn ghost" id="shareReport">Share my result</button>` : ""}
        <button class="btn ghost" onclick="window.print()">Print</button>
        <a class="btn ghost" href="/" data-link>New paper</a>
      </div>
    </section>
    <section class="section" id="boardWrap"></section>
  `);
  document.getElementById("shareQuiz").addEventListener("click", () => copy(`${location.origin}/q/${r.quizId}`));
  document.getElementById("shareReport")?.addEventListener("click", () => copy(`${location.origin}/r/${r.id}`));
  renderBoard(r.quizId, r.id);
}

route();
