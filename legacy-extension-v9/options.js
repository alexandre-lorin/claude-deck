const STORAGE_KEY = "sm_sessions";
const SETTINGS_KEY = "sm_settings";
const AI_SITES_KEY = "sm_ai_sites";
const DEFAULT_MAX_SESSIONS = 50;
const DEFAULT_NOTIFY_ON_CAPTURE = true;

const DEFAULT_AI_SITES = [
  { id: "seed-claude", name: "Claude", url: "https://claude.ai", container: "Claude" },
  { id: "seed-chatgpt", name: "ChatGPT", url: "https://chatgpt.com", container: "ChatGPT" },
  { id: "seed-qwen", name: "Qwen", url: "https://chat.qwen.ai", container: "Qwen" },
  { id: "seed-kimi", name: "Kimi", url: "https://kimi.com", container: "Kimi" }
];

const versionEl = document.getElementById("version");
const maxSessionsInput = document.getElementById("max-sessions");
const maxSessionsValue = document.getElementById("max-sessions-value");
const notifyCaptureInput = document.getElementById("notify-capture");
const saveBtn = document.getElementById("save-main");
const savedEl = document.getElementById("saved");

const exportBtn = document.getElementById("export-all");
const importTrigger = document.getElementById("import-trigger");
const importFile = document.getElementById("import-file");
const importStatus = document.getElementById("import-status");

const aiSitesList = document.getElementById("ai-sites-list");
const addAiSiteBtn = document.getElementById("add-ai-site");

let aiSites = [];

function genId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

async function getStoredSessions() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  return data[STORAGE_KEY] || [];
}

async function loadSettings() {
  const manifest = chrome.runtime.getManifest();
  versionEl.textContent = `Session Manager v${manifest.version}`;

  const data = await chrome.storage.sync.get(SETTINGS_KEY);
  const settings = data[SETTINGS_KEY] || {};
  const max = settings.maxSessions ?? DEFAULT_MAX_SESSIONS;
  maxSessionsInput.value = max;
  maxSessionsValue.textContent = max;
  notifyCaptureInput.checked = settings.notifyOnCapture ?? DEFAULT_NOTIFY_ON_CAPTURE;

  await loadAiSites();
}

maxSessionsInput.addEventListener("input", () => {
  maxSessionsValue.textContent = maxSessionsInput.value;
});

saveBtn.addEventListener("click", async () => {
  const maxSessions = Number(maxSessionsInput.value);
  const notifyOnCapture = notifyCaptureInput.checked;
  if (!Number.isFinite(maxSessions) || maxSessions <= 0) {
    savedEl.textContent = "Valeur invalide.";
    savedEl.style.color = "#bf616a";
    return;
  }
  await chrome.storage.sync.set({ [SETTINGS_KEY]: { maxSessions, notifyOnCapture } });

  aiSites = collectAiSitesFromDom();
  await chrome.storage.sync.set({ [AI_SITES_KEY]: aiSites });

  savedEl.style.color = "#a3be8c";
  savedEl.textContent = "Enregistré.";
  setTimeout(() => { savedEl.textContent = ""; }, 2000);
});

// ---- Backup global (déplacé depuis le popup) ----

exportBtn.addEventListener("click", async () => {
  const sessions = await getStoredSessions();
  if (sessions.length === 0) {
    importStatus.textContent = "Rien à exporter.";
    importStatus.style.color = "#bf616a";
    return;
  }
  const payload = {
    exported_at: new Date().toISOString(),
    session_count: sessions.length,
    sessions,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  try {
    await chrome.downloads.download({
      url,
      filename: `session-manager/backup_${timestamp()}.json`,
      saveAs: false,
    });
    importStatus.style.color = "#a3be8c";
    importStatus.textContent = `Backup de ${sessions.length} session(s) exporté.`;
  } catch (err) {
    importStatus.style.color = "#bf616a";
    importStatus.textContent = "Erreur à l'export.";
  }
});

importTrigger.addEventListener("click", () => importFile.click());

importFile.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);

    const incoming = Array.isArray(parsed.sessions)
      ? parsed.sessions
      : parsed.tabs
        ? [parsed]
        : null;

    if (!incoming) {
      importStatus.style.color = "#bf616a";
      importStatus.textContent = "Fichier invalide — ni backup, ni session unique.";
      return;
    }

    const existing = await getStoredSessions();
    const existingIds = new Set(existing.map((s) => s.id));

    let added = 0;
    for (const s of incoming) {
      if (!s.id) s.id = genId();
      if (existingIds.has(s.id)) continue;
      existing.unshift(s);
      existingIds.add(s.id);
      added++;
    }

    const settingsData = await chrome.storage.sync.get(SETTINGS_KEY);
    const max = settingsData[SETTINGS_KEY]?.maxSessions ?? DEFAULT_MAX_SESSIONS;
    existing.sort((a, b) => new Date(b.captured_at) - new Date(a.captured_at));
    await chrome.storage.local.set({ [STORAGE_KEY]: existing.slice(0, max) });

    importStatus.style.color = "#a3be8c";
    importStatus.textContent = `${added} session(s) importée(s) (${incoming.length - added} doublon(s) ignoré(s)).`;
  } catch (err) {
    importStatus.style.color = "#bf616a";
    importStatus.textContent = "Erreur — fichier JSON invalide.";
  } finally {
    importFile.value = "";
  }
});

// ---- Sites IA (V9) ----

function genAiSiteId() {
  return `ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

async function loadAiSites() {
  const data = await chrome.storage.sync.get(AI_SITES_KEY);
  aiSites = Array.isArray(data[AI_SITES_KEY]) && data[AI_SITES_KEY].length > 0
    ? data[AI_SITES_KEY]
    : DEFAULT_AI_SITES;
  renderAiSites();
}

function renderAiSites() {
  aiSitesList.innerHTML = "";
  for (const site of aiSites) {
    const row = document.createElement("div");
    row.className = "ai-site-row";
    row.dataset.id = site.id;
    row.innerHTML = `
      <input type="text" class="ai-name" value="${escapeAttr(site.name)}" placeholder="Nom">
      <input type="text" class="ai-url" value="${escapeAttr(site.url)}" placeholder="https://...">
      <input type="text" class="ai-container" value="${escapeAttr(site.container)}" placeholder="Container">
      <button type="button" class="remove-btn" data-id="${site.id}">✕</button>
    `;
    aiSitesList.appendChild(row);
  }

  aiSitesList.querySelectorAll(".remove-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      aiSites = aiSites.filter((s) => s.id !== btn.dataset.id);
      renderAiSites();
    });
  });
}

function escapeAttr(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}

// Lit les valeurs actuellement affichées dans le DOM (pas `aiSites` qui
// peut être périmé si l'utilisateur a tapé sans encore sauvegardé) —
// évite de perdre une frappe en cours au moment du clic sur "Enregistrer".
function collectAiSitesFromDom() {
  const rows = aiSitesList.querySelectorAll(".ai-site-row");
  return Array.from(rows).map((row) => ({
    id: row.dataset.id,
    name: row.querySelector(".ai-name").value.trim(),
    url: row.querySelector(".ai-url").value.trim(),
    container: row.querySelector(".ai-container").value.trim()
  })).filter((s) => s.name && s.url);
}

addAiSiteBtn.addEventListener("click", () => {
  aiSites = collectAiSitesFromDom();
  aiSites.push({ id: genAiSiteId(), name: "", url: "", container: "" });
  renderAiSites();
});

document.addEventListener("DOMContentLoaded", loadSettings);
