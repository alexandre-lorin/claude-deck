const STORAGE_KEY = "sm_sessions";
const SETTINGS_KEY = "sm_settings";
const DEFAULT_MAX_SESSIONS = 50;

const headerSub = document.getElementById("header-sub");
const nameInput = document.getElementById("name");
const tagsEditorRoot = document.getElementById("tags-editor");
const tagSuggestionsEl = document.getElementById("tag-suggestions");
const noteInput = document.getElementById("note");
const allWindowsCheckbox = document.getElementById("all-windows");
const dupWarningEl = document.getElementById("dup-warning");
const captureBtn = document.getElementById("capture");
const captureHintEl = document.getElementById("capture-hint");
const statusEl = document.getElementById("status");
const searchInput = document.getElementById("search");
const sortSelect = document.getElementById("sort");
const historyEl = document.getElementById("history");
const optionsLink = document.getElementById("options-link");
const backupLink = document.getElementById("backup-link");
const aiTabsOpenBtn = document.getElementById("ai-tabs-open");
const aiTabsStatusEl = document.getElementById("ai-tabs-status");
const aiTabsOptionsLink = document.getElementById("ai-tabs-options-link");

const editOverlay = document.getElementById("edit-overlay");
const editName = document.getElementById("edit-name");
const editTagsEditorRoot = document.getElementById("edit-tags-editor");
const editNote = document.getElementById("edit-note");
const editCancel = document.getElementById("edit-cancel");
const editSave = document.getElementById("edit-save");

let allSessions = [];
let editingId = null;
let statusFadeTimeout = null;
let openMenuId = null;

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function genId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function slugify(str) {
  const slug = (str || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "session";
}

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

// Couleur de pastille décorative, dérivée de l'id (stable, purement cosmétique,
// aide juste à distinguer les cartes d'un coup d'oeil dans une longue liste).
function hashHue(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = str.charCodeAt(i) + ((h << 5) - h);
  }
  return Math.abs(h) % 360;
}

// setStatus : les succès s'effacent tout seuls (toast), les erreurs restent
// affichées jusqu'à la prochaine action — une erreur qui disparaît toute seule
// n'a jamais eu de sens ici.
function setStatus(msg, isError = false) {
  clearTimeout(statusFadeTimeout);
  statusEl.classList.remove("fade");
  statusEl.textContent = msg;
  statusEl.classList.toggle("error", isError);
  if (!isError && msg) {
    statusFadeTimeout = setTimeout(() => {
      statusEl.classList.add("fade");
    }, 2500);
  }
}

// ---- Éditeur de tags en chips (Gmail-style) ----
function createTagEditor(root, initial = []) {
  let tags = [...initial];
  root.innerHTML = "";
  const chipsWrap = document.createElement("div");
  chipsWrap.className = "tag-chips";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "tag-input";
  input.placeholder = tags.length ? "" : "ajouter un tag, Entrée";
  root.appendChild(chipsWrap);
  root.appendChild(input);

  function render() {
    chipsWrap.innerHTML = "";
    for (const t of tags) {
      const chip = document.createElement("span");
      chip.className = "tag-chip-editable";
      chip.textContent = t;
      const x = document.createElement("button");
      x.type = "button";
      x.className = "tag-chip-remove";
      x.textContent = "×";
      x.addEventListener("click", () => {
        tags = tags.filter((t2) => t2 !== t);
        render();
      });
      chip.appendChild(x);
      chipsWrap.appendChild(chip);
    }
  }

  function addTag(raw) {
    const t = raw.trim();
    if (!t) return;
    if (!tags.includes(t)) tags.push(t);
    render();
  }

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTag(input.value);
      input.value = "";
    } else if (e.key === "Backspace" && input.value === "" && tags.length > 0) {
      tags.pop();
      render();
    }
  });

  render();
  return {
    getTags: () => [...tags],
    setTags: (newTags) => { tags = [...newTags]; render(); },
    addTag,
  };
}

const captureTagEditor = createTagEditor(tagsEditorRoot, []);
let editTagEditor = null; // créé à l'ouverture de la modale

// ---- Favicons (cartes historique) ----
function renderFaviconRow(s) {
  if (!Array.isArray(s.tabs) || s.tabs.length === 0) return "";
  const seen = new Set();
  const unique = [];
  for (const t of s.tabs) {
    if (t.favicon && !seen.has(t.favicon)) {
      seen.add(t.favicon);
      unique.push(t.favicon);
    }
    if (unique.length >= 6) break;
  }
  if (unique.length === 0) return "";
  const remaining = s.tabs.length - unique.length;
  const imgs = unique.map((url) => `<img class="favicon-chip" src="${escapeHtml(url)}" alt="">`).join("");
  const more = remaining > 0 ? `<span class="favicon-more">+${remaining}</span>` : "";
  return `<div class="s-favicons">${imgs}${more}</div>`;
}

// ---- Jaccard (détection doublon) ----
function jaccard(a, b) {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : inter / union;
}

function findSimilarSession(urls) {
  let best = null;
  for (const s of allSessions) {
    if (!Array.isArray(s.tabs)) continue;
    const score = jaccard(urls, s.tabs.map((t) => t.url).filter(Boolean));
    if (score >= 0.6 && (!best || score > best.score)) {
      best = { session: s, score };
    }
  }
  return best;
}

function extractDomainKey(url) {
  try {
    const u = new URL(url);
    let host = u.hostname.replace(/^www\./, "");
    return host.split(".")[0];
  } catch {
    return null;
  }
}

function renderTagSuggestions(tabs) {
  const counts = new Map();
  for (const t of tabs) {
    const key = extractDomainKey(t.url || "");
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const top5 = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map((e) => e[0]);
  tagSuggestionsEl.innerHTML = top5
    .map((tag) => `<span class="tag-chip" data-tag="${escapeHtml(tag)}">+ ${escapeHtml(tag)}</span>`)
    .join("");
  tagSuggestionsEl.querySelectorAll(".tag-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      captureTagEditor.addTag(chip.dataset.tag);
    });
  });
}

async function previewCapture() {
  const queryOpts = allWindowsCheckbox.checked ? {} : { currentWindow: true };
  const tabs = await chrome.tabs.query(queryOpts);
  renderTagSuggestions(tabs);

  const windowCount = allWindowsCheckbox.checked
    ? new Set(tabs.map((t) => t.windowId)).size
    : 1;
  headerSub.textContent = `${tabs.length} onglet(s) ouvert(s)${windowCount > 1 ? ` • ${windowCount} fenêtres` : ""}`;
  captureHintEl.textContent = `${tabs.length} onglet(s) • ${windowCount} fenêtre(s)`;

  const urls = tabs.map((t) => t.url).filter(Boolean);
  const similar = findSimilarSession(urls);
  if (similar) {
    const pct = Math.round(similar.score * 100);
    dupWarningEl.textContent = `⚠ ${pct}% similaire à "${similar.session.name}" — capture quand même si c'est voulu.`;
    dupWarningEl.classList.add("show");
  } else {
    dupWarningEl.classList.remove("show");
  }
}

allWindowsCheckbox.addEventListener("change", previewCapture);
noteInput.addEventListener("focus", () => noteInput.classList.add("expanded"));
noteInput.addEventListener("blur", () => {
  if (!noteInput.value) noteInput.classList.remove("expanded");
});

captureBtn.addEventListener("click", async () => {
  captureBtn.disabled = true;
  setStatus("Capture en cours...");

  try {
    const queryOpts = allWindowsCheckbox.checked ? {} : { currentWindow: true };
    const rawTabs = await chrome.tabs.query(queryOpts);

    const tabs = rawTabs.map((t) => ({
      index: t.index,
      windowId: t.windowId,
      title: t.title || "",
      url: t.url || "",
      favicon: t.favIconUrl || "",
      pinned: !!t.pinned,
      active: !!t.active,
    }));

    const name = nameInput.value.trim() || `Session ${new Date().toLocaleString("fr-FR")}`;
    const tags = captureTagEditor.getTags();
    const note = noteInput.value.trim();

    const session = {
      id: genId(),
      name,
      tags,
      note,
      captured_at: new Date().toISOString(),
      tab_count: tabs.length,
      multi_window: allWindowsCheckbox.checked,
      tabs,
    };

    const data = await chrome.storage.local.get(STORAGE_KEY);
    let sessions = data[STORAGE_KEY] || [];
    sessions.unshift(session);

    const settingsData = await chrome.storage.sync.get(SETTINGS_KEY);
    const maxSessions = settingsData[SETTINGS_KEY]?.maxSessions ?? DEFAULT_MAX_SESSIONS;
    if (sessions.length > maxSessions) sessions = sessions.slice(0, maxSessions);

    await chrome.storage.local.set({ [STORAGE_KEY]: sessions });

    const blob = new Blob([JSON.stringify(session, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    await chrome.downloads.download({
      url,
      filename: `session-manager/${slugify(name)}_${timestamp()}.json`,
      saveAs: false,
    });

    setStatus(`✓ "${name}" sauvegardée (${tabs.length} onglet(s)).`);
    nameInput.value = "";
    captureTagEditor.setTags([]);
    noteInput.value = "";
    noteInput.classList.remove("expanded");

    await loadHistory();
    await previewCapture();
  } catch (e) {
    setStatus(`Erreur : ${e.message || e}`, true);
  } finally {
    captureBtn.disabled = false;
  }
});

// ---- Historique ----
function filterAndSort() {
  const query = searchInput.value.trim().toLowerCase();
  let list = allSessions;
  if (query) {
    list = list.filter((s) => {
      const inName = s.name.toLowerCase().includes(query);
      const inTags = (s.tags || []).some((t) => t.toLowerCase().includes(query));
      const inNote = (s.note || "").toLowerCase().includes(query);
      return inName || inTags || inNote;
    });
  }
  const mode = sortSelect.value;
  list = [...list].sort((a, b) => {
    if (mode === "date_asc") return new Date(a.captured_at) - new Date(b.captured_at);
    if (mode === "name") return a.name.localeCompare(b.name, "fr");
    if (mode === "tabs") return (b.tab_count || 0) - (a.tab_count || 0);
    return new Date(b.captured_at) - new Date(a.captured_at); // date_desc, défaut
  });
  return list;
}

function renderHistory() {
  const filtered = filterAndSort();
  historyEl.innerHTML = "";

  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.id = "history-empty";
    empty.textContent = allSessions.length === 0
      ? "Aucune session capturée pour l'instant."
      : "Aucun résultat.";
    historyEl.appendChild(empty);
    return;
  }

  for (const s of filtered.slice(0, 20)) {
    const div = document.createElement("div");
    div.className = "s-card";
    div.dataset.id = s.id || "";
    const date = new Date(s.captured_at).toLocaleString("fr-FR", {
      day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"
    });
    const hue = hashHue(s.id || s.name || "x");
    const faviconsHtml = renderFaviconRow(s);
    div.innerHTML = `
      <div class="s-card-top">
        <div class="s-dot" style="background:hsl(${hue},55%,55%)"></div>
        <div class="s-name" title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</div>
        <button class="s-menu-btn" data-id="${s.id || ""}">⋮</button>
      </div>
      <div class="s-meta">${date} — ${s.tab_count} onglet(s)</div>
      ${s.tags && s.tags.length ? `<div class="s-tags">${s.tags.map((t) => "#" + escapeHtml(t)).join(" ")}</div>` : ""}
      ${faviconsHtml}
      <div class="s-actions">
        <button class="s-open" data-id="${s.id || ""}">▶ Ouvrir</button>
      </div>
      <div class="s-menu" data-id="${s.id || ""}">
        <button data-action="copy" data-id="${s.id || ""}">📋 Copier liens</button>
        <button data-action="edit" data-id="${s.id || ""}">✏ Modifier</button>
        <button data-action="export" data-id="${s.id || ""}">📤 Exporter cette session</button>
        <button data-action="delete" data-id="${s.id || ""}">🗑 Supprimer</button>
      </div>
    `;
    historyEl.appendChild(div);
  }

  historyEl.querySelectorAll(".favicon-chip").forEach((img) => {
    img.addEventListener("error", () => { img.style.display = "none"; }, { once: true });
  });

  historyEl.querySelectorAll(".s-open").forEach((b) => {
    b.addEventListener("click", () => reopenSession(b.dataset.id));
  });

  historyEl.querySelectorAll(".s-menu-btn").forEach((b) => {
    b.addEventListener("click", () => toggleMenu(b.dataset.id));
  });

  historyEl.querySelectorAll(".s-menu button").forEach((b) => {
    b.addEventListener("click", () => handleMenuAction(b.dataset.action, b.dataset.id));
  });
}

// Menu inline (pas de dropdown flottant) : à l'intérieur de la carte, sous la ligne
// d'actions — évite tout bug de clipping/z-index dans #history qui a overflow-y:auto.
function toggleMenu(id) {
  const wasOpen = openMenuId === id;
  historyEl.querySelectorAll(".s-menu").forEach((m) => m.classList.remove("open"));
  openMenuId = wasOpen ? null : id;
  if (!wasOpen) {
    const menu = historyEl.querySelector(`.s-menu[data-id="${CSS.escape(id)}"]`);
    if (menu) menu.classList.add("open");
  }
}

function handleMenuAction(action, id) {
  if (action === "copy") copySessionLinks(id);
  else if (action === "edit") openEditModal(id);
  else if (action === "export") exportSingleSession(id);
  else if (action === "delete") handleDelete(id);
  if (action !== "edit") toggleMenu(id); // referme le menu, sauf edit qui ouvre une modale par-dessus
}

async function loadHistory() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  allSessions = data[STORAGE_KEY] || [];
  renderHistory();
}

searchInput.addEventListener("input", renderHistory);
sortSelect.addEventListener("change", renderHistory);

async function reopenSession(id) {
  const session = allSessions.find((s) => s.id === id);
  if (!session || !Array.isArray(session.tabs)) {
    setStatus("Session introuvable ou sans onglets (format ancien ?).", true);
    return;
  }
  const urls = session.tabs.map((t) => t.url).filter(Boolean);
  if (urls.length === 0) {
    setStatus("Aucune URL valide dans cette session.", true);
    return;
  }
  await chrome.windows.create({ url: urls });
  setStatus(`Session "${session.name}" rouverte (${urls.length} onglet(s)).`);
}

async function copySessionLinks(id) {
  const session = allSessions.find((s) => s.id === id);
  if (!session || !Array.isArray(session.tabs)) {
    setStatus("Session introuvable.", true);
    return;
  }
  const urls = session.tabs.map((t) => t.url).filter(Boolean);
  await navigator.clipboard.writeText(urls.join("\n"));
  setStatus(`${urls.length} lien(s) copié(s).`);
}

async function exportSingleSession(id) {
  const session = allSessions.find((s) => s.id === id);
  if (!session) {
    setStatus("Session introuvable.", true);
    return;
  }
  const blob = new Blob([JSON.stringify(session, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  await chrome.downloads.download({
    url,
    filename: `session-manager/${slugify(session.name)}_export_${timestamp()}.json`,
    saveAs: false,
  });
  setStatus(`Session "${session.name}" exportée.`);
}

async function handleDelete(id) {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  let sessions = data[STORAGE_KEY] || [];
  sessions = sessions.filter((s) => s.id !== id);
  await chrome.storage.local.set({ [STORAGE_KEY]: sessions });
  setStatus("Session supprimée.");
  await loadHistory();
}

function openEditModal(id) {
  const session = allSessions.find((s) => s.id === id);
  if (!session) {
    setStatus("Session introuvable.", true);
    return;
  }
  editingId = id;
  editName.value = session.name;
  editNote.value = session.note || "";
  editTagEditor = createTagEditor(editTagsEditorRoot, session.tags || []);
  editOverlay.classList.add("open");
}

editCancel.addEventListener("click", () => editOverlay.classList.remove("open"));
editOverlay.addEventListener("click", (e) => {
  if (e.target === editOverlay) editOverlay.classList.remove("open");
});

editSave.addEventListener("click", async () => {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  let sessions = data[STORAGE_KEY] || [];
  sessions = sessions.map((s) => {
    if (s.id !== editingId) return s;
    return {
      ...s,
      name: editName.value.trim() || s.name,
      tags: editTagEditor ? editTagEditor.getTags() : s.tags,
      note: editNote.value.trim(),
    };
  });
  await chrome.storage.local.set({ [STORAGE_KEY]: sessions });
  editOverlay.classList.remove("open");
  setStatus("Session modifiée.");
  await loadHistory();
});

// ---- Liens footer ----
optionsLink.addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});
backupLink.addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});
aiTabsOptionsLink.addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

// ---- Ouverture des sites IA (V9) ----
// Envoie un message au service worker plutôt que de dupliquer la logique
// ici — background.js reste la seule source de vérité pour openAiTabs(),
// utilisée aussi bien par le raccourci clavier que par ce bouton.
aiTabsOpenBtn.addEventListener("click", async () => {
  aiTabsOpenBtn.disabled = true;
  aiTabsStatusEl.textContent = "Ouverture en cours...";
  try {
    await chrome.runtime.sendMessage({ action: "open-ai-tabs" });
    aiTabsStatusEl.textContent = "Fait — vérifie les nouveaux onglets.";
  } catch (err) {
    aiTabsStatusEl.textContent = "Erreur — voir la console.";
    console.error("open-ai-tabs message failed:", err);
  } finally {
    aiTabsOpenBtn.disabled = false;
    setTimeout(() => { aiTabsStatusEl.textContent = ""; }, 3000);
  }
});

// ---- Init ----
(async function init() {
  await loadHistory();
  await previewCapture();
})();
