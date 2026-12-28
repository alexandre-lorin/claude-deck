const STORAGE_KEY = "sm_sessions";
const SETTINGS_KEY = "sm_settings";
const AI_SITES_KEY = "sm_ai_sites";
const DEFAULT_MAX_SESSIONS = 50;

// Seed par défaut, écrit une seule fois si sm_ai_sites est vide (jamais
// réécrit après, pour ne pas effacer les modifications de l'utilisateur).
// URLs vérifiées août 2026. `container` = nom du container Firefox
// (créé automatiquement s'il n'existe pas encore, voir ensureContainer()).
const DEFAULT_AI_SITES = [
  { id: "seed-claude", name: "Claude", url: "https://claude.ai", container: "Claude" },
  { id: "seed-chatgpt", name: "ChatGPT", url: "https://chatgpt.com", container: "ChatGPT" },
  { id: "seed-qwen", name: "Qwen", url: "https://chat.qwen.ai", container: "Qwen" },
  { id: "seed-kimi", name: "Kimi", url: "https://kimi.com", container: "Kimi" }
];

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

function slugify(str) {
  return str
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "session";
}

function genId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function getSettings() {
  const data = await chrome.storage.sync.get(SETTINGS_KEY);
  return data[SETTINGS_KEY] || {};
}

async function quickCapture() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const capturedAt = new Date().toISOString();
  const name = `Capture rapide — ${timestamp()}`;

  const session = {
    id: genId(),
    name,
    tags: ["capture-rapide"],
    note: "",
    captured_at: capturedAt,
    tab_count: tabs.length,
    // windowId/favicon ajoutés (v0.8) pour aligner la structure sur la capture normale —
    // avant ça, les sessions "capture rapide" n'affichaient jamais de favicon dans l'historique.
    tabs: tabs.map((t) => ({
      index: t.index,
      windowId: t.windowId,
      title: t.title || "",
      url: t.url || "",
      favicon: t.favIconUrl || "",
      pinned: t.pinned,
      active: t.active
    }))
  };

  // Fichier JSON téléchargé — même comportement que la capture manuelle, pour rester cohérent.
  const json = JSON.stringify(session, null, 2);
  const dataUrl = `data:application/json;base64,${btoa(unescape(encodeURIComponent(json)))}`;
  await chrome.downloads.download({
    url: dataUrl,
    filename: `session-manager/${slugify(name)}_${timestamp()}.json`,
    saveAs: false
  });

  const data = await chrome.storage.local.get(STORAGE_KEY);
  const sessions = data[STORAGE_KEY] || [];
  sessions.unshift(session);
  const settings = await getSettings();
  const max = settings.maxSessions || DEFAULT_MAX_SESSIONS;
  await chrome.storage.local.set({ [STORAGE_KEY]: sessions.slice(0, max) });

  // notifyOnCapture par défaut true si jamais réglé (réglage ajouté en v0.8, absent
  // des anciens sm_settings tant que l'utilisateur n'a pas rouvert la page Options).
  const notifyOnCapture = settings.notifyOnCapture ?? true;
  if (notifyOnCapture) {
    chrome.notifications.create({
      type: "basic",
      iconUrl: "icons/icon48.png",
      title: "Session Manager",
      message: `${tabs.length} onglet(s) capturé(s) — ${name}`
    });
  }
}

chrome.commands.onCommand.addListener((command) => {
  if (command === "quick-capture") {
    quickCapture().catch((err) => console.error("Quick capture failed:", err));
  }
  if (command === "open-ai-tabs") {
    openAiTabs().catch((err) => console.error("Open AI tabs failed:", err));
  }
});

// Le popup ne peut pas appeler openAiTabs() directement (contexte JS
// séparé du service worker) — passe par un message runtime, même
// mécanisme standard MV3 que pour toute communication popup ↔ background.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.action === "open-ai-tabs") {
    openAiTabs()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true; // réponse asynchrone, garde le canal de message ouvert
  }
});

// ---- Ouverture des sites IA dans leurs containers (V9) ----

async function getAiSites() {
  const data = await chrome.storage.sync.get(AI_SITES_KEY);
  const sites = data[AI_SITES_KEY];
  if (Array.isArray(sites) && sites.length > 0) return sites;
  // Premier lancement : écrit le seed par défaut une seule fois.
  await chrome.storage.sync.set({ [AI_SITES_KEY]: DEFAULT_AI_SITES });
  return DEFAULT_AI_SITES;
}

// `browser.contextualIdentities` est une API Firefox uniquement — absente
// sur Chrome/Brave/Edge (pas de concept de container côté navigateur). On
// détecte sa disponibilité plutôt que de supposer le navigateur d'après
// autre chose, pour que le même code marche (en dégradé, sans container)
// sur toutes les cibles listées dans le README.
function hasContainerSupport() {
  return typeof browser !== "undefined" && !!browser.contextualIdentities;
}

// Trouve un container existant par nom exact, ou le crée. La recherche par
// nom (pas par id stocké) est volontaire : ça permet à l'utilisateur de
// réutiliser un container déjà créé manuellement dans about:preferences,
// sans que l'extension ait besoin de connaître son id à l'avance.
async function ensureContainer(name) {
  const existing = await browser.contextualIdentities.query({ name });
  if (existing.length > 0) return existing[0].cookieStoreId;

  // Couleur/icône choisies arbitrairement (rotation simple), purement
  // cosmétique — Firefox n'impose rien de particulier ici.
  const colors = ["blue", "turquoise", "green", "yellow", "orange", "red", "pink", "purple"];
  const color = colors[Math.abs(hashCode(name)) % colors.length];

  const created = await browser.contextualIdentities.create({
    name,
    color,
    icon: "fingerprint"
  });
  return created.cookieStoreId;
}

function hashCode(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

async function openAiTabs() {
  const sites = await getAiSites();
  if (sites.length === 0) {
    chrome.notifications.create({
      type: "basic",
      iconUrl: "icons/icon48.png",
      title: "Session Manager",
      message: "Aucun site IA configuré — ajoute-en dans Options."
    });
    return;
  }

  const containerSupport = hasContainerSupport();
  let opened = 0;

  for (const site of sites) {
    try {
      if (containerSupport && site.container) {
        const cookieStoreId = await ensureContainer(site.container);
        await chrome.tabs.create({ url: site.url, cookieStoreId });
      } else {
        // Chrome/Brave/Edge, ou site sans container configuré : onglet
        // simple, pas d'isolation — dégradation assumée, pas un bug.
        await chrome.tabs.create({ url: site.url });
      }
      opened++;
    } catch (err) {
      console.error(`Échec ouverture ${site.name}:`, err);
    }
  }

  chrome.notifications.create({
    type: "basic",
    iconUrl: "icons/icon48.png",
    title: "Session Manager",
    message: containerSupport
      ? `${opened} onglet(s) IA ouvert(s), chacun dans son container.`
      : `${opened} onglet(s) IA ouvert(s) (containers indisponibles sur ce navigateur).`
  });
}
