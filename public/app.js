const cards = document.getElementById("cards");
const status = document.getElementById("status");
const empty = document.getElementById("empty");
const summaries = new Map();

const stalenessEmoji = { active: "🟢", idle: "🟡", stale: "⚪" };
const verdictIcon = { safe: "✅", caution: "⚠️", "do-not-close": "🔴" };

function setStatus(text) {
  status.textContent = text;
}

function projectBasename(p) {
  if (!p) return "(unknown)";
  const parts = p.replace(/\/$/, "").split("/");
  return parts[parts.length - 1] || p;
}

function gitMetaLine(g) {
  if (!g || !g.isRepo) return "not a git repo";
  const parts = [`branch: ${g.branch || "?"}`];
  if (typeof g.uncommittedFiles === "number") parts.push(`uncommitted: ${g.uncommittedFiles}`);
  if (typeof g.unpushedCommits === "number" && g.unpushedCommits > 0) parts.push(`unpushed: ${g.unpushedCommits}`);
  return parts.join(" · ");
}

function renderCard(s) {
  const el = document.createElement("article");
  el.className = "card";
  el.dataset.id = s.sessionId;
  el.innerHTML = `
    <div class="top">
      <span class="staleness">${stalenessEmoji[s.staleness] || "⚪"}</span>
      <span class="topic">${escapeHtml(projectBasename(s.projectPath))} · ${escapeHtml(s.topic || "")}</span>
    </div>
    <div class="pct"><strong>${s.percentComplete}%</strong>${escapeHtml(s.rationale || "")}</div>
    <div class="moves">
      <div class="you"><strong>You:</strong> ${escapeHtml(s.lastUserMove || "")}</div>
      <div class="me"><strong>Me:</strong> ${escapeHtml(s.lastAssistantMove || "")}</div>
    </div>
    <div class="verdict ${s.closeVerdict}">${verdictIcon[s.closeVerdict] || ""} ${escapeHtml(s.closeReason || "")}</div>
    <div class="git-meta">${escapeHtml(gitMetaLine(s.gitState))}</div>
    <div class="actions">
      <button class="copy-btn" type="button">📋 Resume prompt</button>
    </div>
  `;
  el.querySelector(".copy-btn").addEventListener("click", () => copyResume(s.resumePrompt));
  return el;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

function verdictRank(v) {
  return { "do-not-close": 0, caution: 1, safe: 2 }[v] ?? 3;
}

function stalenessRank(s) {
  return { active: 0, idle: 1, stale: 2 }[s] ?? 3;
}

function rerender() {
  const arr = [...summaries.values()];
  arr.sort((a, b) => {
    const v = verdictRank(a.closeVerdict) - verdictRank(b.closeVerdict);
    if (v !== 0) return v;
    return stalenessRank(a.staleness) - stalenessRank(b.staleness);
  });
  cards.innerHTML = "";
  for (const s of arr) cards.appendChild(renderCard(s));
  empty.classList.toggle("hidden", arr.length > 0);
  setStatus(`${arr.length} session${arr.length === 1 ? "" : "s"} · live`);
}

async function copyResume(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast("Resume prompt copied.");
  } catch {
    showToast("Copy failed.");
  }
}

let toastTimer = null;
function showToast(text) {
  let el = document.querySelector(".toast");
  if (!el) {
    el = document.createElement("div");
    el.className = "toast";
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 1500);
}

// Initial snapshot fetch (covers cases where SSE replay is slow).
fetch("/api/sessions").then((r) => r.json()).then((arr) => {
  for (const s of arr) summaries.set(s.sessionId, s);
  rerender();
}).catch(() => setStatus("snapshot fetch failed"));

// Live updates.
const ev = new EventSource("/events");
ev.addEventListener("session-update", (e) => {
  const s = JSON.parse(e.data);
  summaries.set(s.sessionId, s);
  rerender();
});
ev.addEventListener("session-removed", (e) => {
  const { sessionId } = JSON.parse(e.data);
  summaries.delete(sessionId);
  rerender();
});
ev.onerror = () => setStatus("connection lost — retrying…");
ev.onopen = () => setStatus("connected");
