const STORAGE_KEY = "sm_sessions";
const SETTINGS_KEY = "sm_settings";
const DEFAULT_MAX_SESSIONS = 50;
// Quota storage.local théorique (~10MB) — ordre de grandeur seulement, chrome n'expose
// pas de constante fiable cross-navigateur.
const LOCAL_QUOTA_BYTES = 10 * 1024 * 1024;

const runBtn = document.getElementById("run");
const healthEl = document.getElementById("health");
const healthPctEl = document.getElementById("health-pct");
const healthBarEl = document.getElementById("health-bar");
const healthSummaryEl = document.getElementById("health-summary");
const categoriesEl = document.getElementById("categories");
const fixActionsEl = document.getElementById("fix-actions");
const fixOrphanBtn = document.getElementById("fix-orphan-ids");
const exportBeforeFixBtn = document.getElementById("export-before-fix");

function genId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeCategory(name) {
  return { name, items: [] };
}

function addCheck(category, status, label, detail) {
  category.items.push({ status, label, detail });
}

async function runStorageChecks() {
  const cat = makeCategory("Stockage & sessions");

  try {
    const probeKey = "sm_doctor_probe";
    const probeValue = Date.now();
    await chrome.storage.local.set({ [probeKey]: probeValue });
    const readBack = await chrome.storage.local.get(probeKey);
    await chrome.storage.local.remove(probeKey);
    if (readBack[probeKey] === probeValue) {
      addCheck(cat, "pass", "chrome.storage.local accessible (lecture/écriture OK)");
    } else {
      addCheck(cat, "fail", "chrome.storage.local répond mais renvoie une valeur incohérente");
    }
  } catch (e) {
    addCheck(cat, "fail", "chrome.storage.local inaccessible", String(e.message || e));
  }

  let sessions = [];
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    sessions = data[STORAGE_KEY] || [];
    addCheck(cat, "pass", `${sessions.length} session(s) trouvée(s) en storage`);
  } catch (e) {
    addCheck(cat, "fail", "Impossible de lire la clé sm_sessions", String(e.message || e));
    return { cat, sessions };
  }

  const noId = sessions.filter((s) => !s.id);
  if (noId.length > 0) {
    addCheck(cat, "fail", `${noId.length} session(s) sans id`,
      "Rouvrir/Éditer/Supprimer/Copier liens cassent silencieusement pour celles-ci (matching par id).");
  } else {
    addCheck(cat, "pass", "Toutes les sessions ont un id");
  }

  const ids = sessions.filter((s) => s.id).map((s) => s.id);
  const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupIds.length > 0) {
    addCheck(cat, "fail", `${new Set(dupIds).size} id(s) en doublon`, dupIds.slice(0, 5).join(", "));
  } else {
    addCheck(cat, "pass", "Aucun id en doublon");
  }

  const noTabs = sessions.filter((s) => !Array.isArray(s.tabs));
  if (noTabs.length > 0) {
    addCheck(cat, "warn", `${noTabs.length} session(s) sans champ tabs (probablement legacy)`,
      "Pas de crash prévu mais pas réouvrables normalement.");
  } else {
    addCheck(cat, "pass", "Toutes les sessions ont un champ tabs");
  }

  const emptyTabs = sessions.filter((s) => Array.isArray(s.tabs) && s.tabs.length === 0);
  if (emptyTabs.length > 0) {
    addCheck(cat, "warn", `${emptyTabs.length} session(s) avec tabs vide`);
  }

  const badTabUrls = sessions.filter((s) => Array.isArray(s.tabs) && s.tabs.some((t) => !t.url));
  if (badTabUrls.length > 0) {
    addCheck(cat, "warn", `${badTabUrls.length} session(s) contenant au moins un onglet sans url`);
  } else if (sessions.length > 0) {
    addCheck(cat, "pass", "Tous les onglets stockés ont une url");
  }

  try {
    if (chrome.storage.local.getBytesInUse) {
      const bytes = await chrome.storage.local.getBytesInUse();
      const pct = ((bytes / LOCAL_QUOTA_BYTES) * 100).toFixed(1);
      const kb = (bytes / 1024).toFixed(1);
      if (bytes > LOCAL_QUOTA_BYTES * 0.8) {
        addCheck(cat, "warn", `Storage local à ${pct}% du quota estimé (~${kb} Ko)`,
          "Approche la limite ~10MB, pense à réduire maxSessions ou nettoyer.");
      } else {
        addCheck(cat, "pass", `Usage storage local : ~${kb} Ko (${pct}% du quota estimé)`);
      }
    }
  } catch (e) {
    addCheck(cat, "warn", "getBytesInUse non disponible sur ce navigateur", String(e.message || e));
  }

  try {
    const settingsData = await chrome.storage.sync.get(SETTINGS_KEY);
    const settings = settingsData[SETTINGS_KEY];
    if (!settings || typeof settings.maxSessions !== "number") {
      addCheck(cat, "warn", "Aucun réglage sm_settings trouvé, valeur par défaut utilisée",
        `Défaut : ${DEFAULT_MAX_SESSIONS}`);
    } else {
      addCheck(cat, "pass", `Réglage maxSessions = ${settings.maxSessions}`);
      if (sessions.length > settings.maxSessions) {
        addCheck(cat, "warn", `${sessions.length} sessions stockées > maxSessions (${settings.maxSessions})`,
          "Le trim ne se fait qu'à la capture suivante, pas rétroactivement.");
      }
    }
  } catch (e) {
    addCheck(cat, "fail", "chrome.storage.sync inaccessible", String(e.message || e));
  }

  return { cat, sessions, noId };
}

async function runPermissionChecks() {
  const cat = makeCategory("Permissions & manifest");
  const required = ["tabs", "downloads", "storage", "windows", "notifications"];

  try {
    const granted = await chrome.permissions.getAll();
    const missing = required.filter((p) => !granted.permissions.includes(p));
    if (missing.length > 0) {
      addCheck(cat, "fail", `Permission(s) manquante(s) : ${missing.join(", ")}`,
        "Vérifier chrome://extensions et le manifest.json.");
    } else {
      addCheck(cat, "pass", "Toutes les permissions requises sont accordées", required.join(", "));
    }
  } catch (e) {
    addCheck(cat, "warn", "chrome.permissions.getAll indisponible", String(e.message || e));
  }

  try {
    const manifest = chrome.runtime.getManifest();
    addCheck(cat, "pass", `Manifest version ${manifest.version}, manifest_version ${manifest.manifest_version}`);
    if (!manifest.icons || !manifest.icons["48"]) {
      addCheck(cat, "fail", "Aucune icône 48px déclarée dans le manifest",
        "chrome.notifications.create peut échouer silencieusement sans icône valide.");
    }
  } catch (e) {
    addCheck(cat, "warn", "Impossible de lire le manifest", String(e.message || e));
  }

  return cat;
}

function runIconCheck() {
  const cat = makeCategory("Icônes");
  return new Promise((resolve) => {
    const img = new Image();
    const url = chrome.runtime.getURL("icons/icon48.png");
    img.onload = () => {
      if (img.naturalWidth === 48 && img.naturalHeight === 48) {
        addCheck(cat, "pass", "icons/icon48.png charge correctement (48×48)");
      } else {
        addCheck(cat, "warn", `icons/icon48.png charge mais dimensions inattendues (${img.naturalWidth}×${img.naturalHeight})`);
      }
      resolve(cat);
    };
    img.onerror = () => {
      addCheck(cat, "fail", "icons/icon48.png introuvable ou corrompue", url);
      resolve(cat);
    };
    img.src = url;
  });
}

async function runShortcutCheck() {
  const cat = makeCategory("Raccourci clavier");
  try {
    const commands = await chrome.commands.getAll();
    const quickCapture = commands.find((c) => c.name === "quick-capture");
    if (!quickCapture) {
      addCheck(cat, "fail", "Commande quick-capture absente de chrome.commands",
        "Vérifier la clé commands dans manifest.json.");
    } else if (!quickCapture.shortcut) {
      addCheck(cat, "warn", "Aucun raccourci assigné à la capture rapide",
        "À configurer dans chrome://extensions/shortcuts — sinon la capture rapide ne se déclenche jamais.");
    } else {
      addCheck(cat, "pass", `Raccourci assigné : ${quickCapture.shortcut}`);
    }

    const openAiTabs = commands.find((c) => c.name === "open-ai-tabs");
    if (!openAiTabs) {
      addCheck(cat, "fail", "Commande open-ai-tabs absente de chrome.commands",
        "Vérifier la clé commands dans manifest.json.");
    } else if (!openAiTabs.shortcut) {
      addCheck(cat, "warn", "Aucun raccourci assigné à l'ouverture des sites IA",
        "Optionnel — le bouton du popup marche sans raccourci assigné.");
    } else {
      addCheck(cat, "pass", `Raccourci assigné : ${openAiTabs.shortcut}`);
    }
  } catch (e) {
    addCheck(cat, "warn", "chrome.commands.getAll indisponible", String(e.message || e));
  }
  return cat;
}

async function runAiSitesCheck() {
  const cat = makeCategory("Sites IA");

  const containerSupport = typeof browser !== "undefined" && !!browser.contextualIdentities;
  if (containerSupport) {
    addCheck(cat, "pass", "API contextualIdentities disponible (Firefox) — containers actifs");
  } else {
    addCheck(cat, "warn", "API contextualIdentities indisponible sur ce navigateur",
      "Normal sur Chrome/Brave/Edge (pas de concept de container) — les sites s'ouvriront en onglets simples, sans isolation.");
  }

  try {
    const data = await chrome.storage.sync.get("sm_ai_sites");
    const sites = data.sm_ai_sites;
    if (!Array.isArray(sites) || sites.length === 0) {
      addCheck(cat, "warn", "Aucun site IA configuré en storage",
        "Les 4 sites par défaut (Claude/ChatGPT/Qwen/Kimi) seront écrits au premier clic sur \"Ouvrir mes sites IA\".");
    } else {
      const invalid = sites.filter((s) => !s.name || !/^https?:\/\//.test(s.url || ""));
      if (invalid.length > 0) {
        addCheck(cat, "fail", `${invalid.length} site(s) IA mal configuré(s) (nom ou URL manquant/invalide)`,
          "À corriger dans Options → Sites IA.");
      } else {
        addCheck(cat, "pass", `${sites.length} site(s) IA configuré(s)`,
          sites.map((s) => s.name).join(", "));
      }
      const noContainer = sites.filter((s) => !s.container);
      if (containerSupport && noContainer.length > 0) {
        addCheck(cat, "warn", `${noContainer.length} site(s) sans container défini`,
          "S'ouvriront sans isolation même si l'API containers est disponible.");
      }
    }
  } catch (e) {
    addCheck(cat, "warn", "Lecture de sm_ai_sites impossible", String(e.message || e));
  }

  return cat;
}

function worstStatus(items) {
  if (items.some((i) => i.status === "fail")) return "fail";
  if (items.some((i) => i.status === "warn")) return "warn";
  return "pass";
}

function categorySummary(items) {
  const fails = items.filter((i) => i.status === "fail").length;
  const warns = items.filter((i) => i.status === "warn").length;
  if (fails > 0 && warns > 0) return `${fails} problème(s) bloquant(s), ${warns} avertissement(s)`;
  if (fails > 0) return `${fails} problème(s) bloquant(s)`;
  if (warns > 0) return `${warns} avertissement(s)`;
  return "Fonctionnel";
}

function renderCategory(cat) {
  const status = worstStatus(cat.items);
  const div = document.createElement("div");
  div.className = "category";
  div.innerHTML = `
    <div class="category-head">
      <div class="category-dot ${status}"></div>
      <div class="category-name">${cat.name}</div>
      <div class="category-summary">${categorySummary(cat.items)}</div>
      <div class="category-chevron">▶</div>
    </div>
    <div class="category-detail">
      ${cat.items.map((it) => `
        <div class="check ${it.status}">
          <div class="icon">${it.status === "pass" ? "✔" : it.status === "warn" ? "⚠" : "✘"}</div>
          <div>
            <div class="label">${it.label}</div>
            ${it.detail ? `<div class="detail">${it.detail}</div>` : ""}
          </div>
        </div>
      `).join("")}
    </div>
  `;
  div.querySelector(".category-head").addEventListener("click", () => {
    div.classList.toggle("open");
  });
  // Ouvre par défaut les catégories qui ont un problème — l'utilisateur n'a pas à
  // cliquer pour voir ce qui compte, seules les catégories "Fonctionnel" restent repliées.
  if (status !== "pass") div.classList.add("open");
  return div;
}

function renderHealth(allItems) {
  const total = allItems.length;
  const pass = allItems.filter((i) => i.status === "pass").length;
  const warns = allItems.filter((i) => i.status === "warn").length;
  const fails = allItems.filter((i) => i.status === "fail").length;
  const pct = total > 0 ? Math.round((pass / total) * 100) : 0;

  const cls = fails > 0 ? "fail" : warns > 0 ? "warn" : "ok";
  healthEl.classList.add("show");
  healthPctEl.textContent = `${pct}%`;
  healthPctEl.className = `health-pct ${cls}`;
  healthBarEl.className = `health-bar-fill ${cls}`;
  healthBarEl.style.width = `${pct}%`;

  if (fails > 0) {
    healthSummaryEl.textContent = `${fails} problème(s) bloquant(s), ${warns} avertissement(s), ${pass} check(s) OK sur ${total}.`;
  } else if (warns > 0) {
    healthSummaryEl.textContent = `Rien de bloquant, ${warns} point(s) à surveiller. ${pass} check(s) OK sur ${total}.`;
  } else {
    healthSummaryEl.textContent = `Tout est vert. ${pass} check(s) OK sur ${total}.`;
  }
}

async function runDiagnostic() {
  runBtn.disabled = true;
  runBtn.textContent = "Diagnostic en cours...";
  categoriesEl.innerHTML = "";
  healthEl.classList.remove("show");
  fixActionsEl.classList.remove("show");

  const storageResult = await runStorageChecks();
  const permCat = await runPermissionChecks();
  const iconCat = await runIconCheck();
  const shortcutCat = await runShortcutCheck();
  const aiSitesCat = await runAiSitesCheck();

  const categories = [storageResult.cat, permCat, iconCat, shortcutCat, aiSitesCat];
  const allItems = categories.flatMap((c) => c.items);

  renderHealth(allItems);
  categories.forEach((cat) => categoriesEl.appendChild(renderCategory(cat)));

  if (storageResult.noId && storageResult.noId.length > 0) {
    fixActionsEl.classList.add("show");
  }

  runBtn.disabled = false;
  runBtn.textContent = "Relancer le diagnostic";
}

fixOrphanBtn.addEventListener("click", async () => {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const sessions = data[STORAGE_KEY] || [];
  let fixed = 0;
  for (const s of sessions) {
    if (!s.id) { s.id = genId(); fixed++; }
  }
  await chrome.storage.local.set({ [STORAGE_KEY]: sessions });
  fixOrphanBtn.textContent = `${fixed} session(s) réparée(s)`;
  fixOrphanBtn.disabled = true;
  setTimeout(runDiagnostic, 800);
});

exportBeforeFixBtn.addEventListener("click", async () => {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const sessions = data[STORAGE_KEY] || [];
  const blob = new Blob([JSON.stringify(sessions, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
  await chrome.downloads.download({
    url,
    filename: `session-manager/backup-doctor_${stamp}.json`,
    saveAs: false,
  });
  exportBeforeFixBtn.textContent = "Backup exporté ✓";
});

runBtn.addEventListener("click", runDiagnostic);
document.addEventListener("DOMContentLoaded", runDiagnostic);
