const {readChat,downloadArtifact}=require('./claude-transfer-adapter');
const { app, BrowserWindow, WebContentsView, session, ipcMain, shell, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { sidebarScript } = require('./claude-sidebar');
const { floatingScript } = require('./floating-companion');
const { paneRects: computePaneRects } = require('./pane-layout');
const { chatUrl, sendActivation } = require('./activation');
const { healthScript, mergeHealth, healthFromResponse } = require('./claude-health');
const { createCommandPalette } = require('./command-palette');
const { createLocalBridge } = require('./local-bridge');
const { sendAndRead } = require('./claude-bridge-adapter');
const { GEMINI_ACCOUNT, inspectGemini, sendGemini, recoverGemini, manageGeminiDraft } = require('./gemini-bridge-adapter');
const {SERVICE_ID: MANUAL_PROFILE_SERVICE, SERVICE: MANUAL_PROFILE_DEFINITION, NUMBERS: MANUAL_PROFILE_NUMBERS, profile: manualProfile, selectedProfiles} = require('./manual-profiles');
const { createChatSearch } = require('./chat-search');
const chatSearch = createChatSearch({BrowserWindow,getAccounts:()=>[...surfaces.values()].filter(e=>e.surface.service==='claude').map(e=>({id:e.surface.id,partition:e.partition})),getCachePath:()=>path.join(app.getPath('userData'),'chat-index.json')});
const commandPalette = createCommandPalette({ BrowserWindow, ipcMain }, () => mainWindow, index => send('ui:palette-execute', index),chatSearch,async chat=>{
  const entry=surfaces.get(chat.account);if(!entry||entry.surface.service!=='claude')return;
  const loading=navigateSurface(entry,chat.url);assignSurfaceToPane(selectedPane,chat.account);await loading;
});

const SIDEBAR_W = 280;
const TOPBAR_H = 48;
const BOTTOMBAR_H = 118;
const GAP = 10;
const PANE_BORDER = 2;
const PANE_HEADER_H = 36;

const BUILTIN_SERVICES = {
  claude: { name: 'Claude', url: 'https://claude.ai/', accent: '#d97757' },
  chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/', accent: '#10a37f' },
  gemini: { name: 'Gemini', url: 'https://gemini.google.com/', accent: '#6a8dff' },
  perplexity: { name: 'Perplexity', url: 'https://www.perplexity.ai/', accent: '#4fd1c5' }
};

const BUILTIN_SURFACES = [
  ...['Claudio', 'Cladius', 'Claudimir', 'Claudovik', 'Claudéon'].map((name, i) => ({ id: `claude-${i + 1}`, service: 'claude', account: i + 1, label: `${name} (${i + 1})` })),
  { id: 'chatgpt-1', service: 'chatgpt', account: 1, label: 'ChatGPT' },
  { id: 'gemini-1', service: 'gemini', account: 1, label: 'Gemini' },
  { id: 'perplexity-1', service: 'perplexity', account: 1, label: 'Perplexity' }
];

const ADAPTER_SCRIPT = `(() => {
  const service = __SERVICE__;
  const action = __ACTION__;
  const payload = __PAYLOAD__;
  const visible = el => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden');
  const selectors = {
    claude: ['div[contenteditable="true"][data-testid*="input"]','div.ProseMirror[contenteditable="true"]','div[contenteditable="true"]'],
    chatgpt: ['#prompt-textarea','div[contenteditable="true"][data-testid="prompt-textarea"]','textarea'],
    gemini: ['div[contenteditable="true"][role="textbox"]','rich-textarea div[contenteditable="true"]','textarea'],
    perplexity: ['textarea','div[contenteditable="true"][role="textbox"]','div[contenteditable="true"]']
  };
  const findInput = () => (selectors[service] || ['textarea','div[contenteditable="true"]']).map(s => [...document.querySelectorAll(s)].find(visible)).find(Boolean);
  const setInput = (el, text) => {
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter ? setter.call(el, text) : (el.value = text);
      el.dispatchEvent(new Event('input',{bubbles:true}));
      el.dispatchEvent(new Event('change',{bubbles:true}));
    } else {
      const range=document.createRange();range.selectNodeContents(el);
      const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
      if(!document.execCommand('insertText',false,text)) return false;
    }
    return true;
  };
  const clickSend = el => {
    if(!el.isConnected || String(el.value??el.textContent??'').trim()!==String(payload?.text||'').trim())return false;
    const candidates = [
      'button[data-testid*="send"]','button[aria-label*="Send"]','button[aria-label*="send"]',
      'button[aria-label*="Submit"]','button[aria-label*="Envoyer"]','button[type="submit"]'
    ];
    let container=el.parentElement;
    while(container && container!==document.body && !container.querySelector(candidates.join(',')))container=container.parentElement;
    if(!container || container===document.body)return false;
    for (const s of candidates) {
      const b=[...container.querySelectorAll(s)].find(x=>visible(x) && !x.disabled && x.getAttribute('aria-disabled')!=='true' && !x.hasAttribute('data-disabled'));
      if (b) { b.click(); return true; }
    }
    return false;
  };
  const isGenerating = () => {
    const stop = [...document.querySelectorAll('button')].find(b => {
      if (!visible(b)) return false;
      const label=b.getAttribute('aria-label')||'';
      return b.getAttribute('data-testid')==='chat-input-stop' || /^(stop|arrêter|arreter)( |$)/i.test(label);
    });
    return !!stop;
  };
  const capture = () => {
    const roots = {
      claude: ['[data-is-streaming]','.font-claude-message','div[data-testid*="assistant"]'],
      chatgpt: ['[data-message-author-role="assistant"]'],
      gemini: ['model-response','message-content','.model-response-text'],
      perplexity: ['[data-testid="answer"]','.prose']
    };
    let nodes=[];
    for (const s of (roots[service]||[])) { const x=[...document.querySelectorAll(s)].filter(visible); if (x.length) nodes=x; }
    if (!nodes.length) nodes=[...document.querySelectorAll('main article, main .prose, article')].filter(visible);
    const texts=nodes.map(n=>(n.innerText||n.textContent||'').trim()).filter(t=>t.length>20);
    const text=texts[texts.length-1]||'';
    return {ok:!!text,text:text.slice(0,30000),generating:isGenerating()};
  };
  if (action === 'send') {
    const el=findInput(); if(!el) return {ok:false,error:'Champ de saisie introuvable'};
    if(isGenerating())return {ok:false,error:'Une réponse est déjà en cours'};
    const text=String(payload?.text||'');
    const current=String(el.value??el.textContent??'').trim();
    if(current && current!==text.trim())return {ok:false,error:'Brouillon existant conservé : aucun envoi'};
    if(el.querySelector('img,[contenteditable="false"]'))return {ok:false,error:'Brouillon enrichi conservé : aucun envoi'};
    if(current!==text.trim()&&!setInput(el,text))return {ok:false,error:'Saisie refusée par le site'};
    return new Promise(resolve=>setTimeout(()=>resolve(clickSend(el)?{ok:true}:{ok:false,error:'Bouton Envoyer indisponible ; texte conservé dans le brouillon'}),250));
  }
  if (action === 'status') return {ok:true,generating:isGenerating()};
  if (action === 'capture') return capture();
  return {ok:false,error:'Action inconnue'};
})()`;

function adapterScript(service, action, payload={}) {
  return ADAPTER_SCRIPT
    .replace('__SERVICE__', JSON.stringify(service))
    .replace('__ACTION__', JSON.stringify(action))
    .replace('__PAYLOAD__', JSON.stringify(payload));
}
async function runAdapter(surfaceId, action, payload={}) {
  const e=surfaces.get(surfaceId); if(!e) return {ok:false,error:'Surface inconnue'};
  if(e.surface.manualOnly) return {ok:false,error:'Conteneur de connexion manuelle : aucun envoi ni lecture automatique'};
  if(e.loaded===false) return {ok:false,error:'Compte en veille : affichez-le avant utilisation'};
  const geminiSend=surfaceId===GEMINI_ACCOUNT&&action==='send';
  if(geminiSend&&(geminiWorkspaceSend||localBridge?.isBusy(surfaceId))) return {ok:false,error:'Un envoi Gemini est déjà en cours'};
  if(geminiSend)geminiWorkspaceSend=true;
  try {
    const pending=e.view.webContents.executeJavaScript(adapterScript(e.surface.service, action, payload), true);
    return await (action==='status' ? within(pending,{ok:false,error:'Page sans réponse'}) : pending);
  }
  catch (error) { return {ok:false,error:error.message}; }
  finally { if(geminiSend)geminiWorkspaceSend=false; }
}
async function sendPromptTo(ids, text) {
  const clean=String(text||'').trim(); if(!clean) throw new Error('Prompt vide');
  const unique=[...new Set(ids)].filter(id=>surfaces.has(id));
  const out=[];
  for (const id of unique) {
    const e=surfaces.get(id); const result=await runAdapter(id,'send',{text:clean});
    if(result?.ok) emitSurface(e,{status:'working'});
    out.push({id,label:e.surface.label,...result});
  }
  return out;
}
async function captureResponses(ids) {
  const unique=[...new Set(ids)].filter(id=>surfaces.has(id));
  return Promise.all(unique.map(async id=>{const e=surfaces.get(id);const r=await runAdapter(id,'capture');return{id,label:e.surface.label,service:e.surface.service,...r}}));
}
let statusTimer=null, statusPolling=false;
async function within(promise, fallback, timeout=3000) {
  let timer;
  try { return await Promise.race([promise,new Promise(resolve=>{timer=setTimeout(()=>resolve(fallback),timeout);})]); }
  catch (_) { return fallback; }
  finally { clearTimeout(timer); }
}
function updateHealth(entry, observed, confirmed = false, replace = false) {
  const next = replace ? observed : entry.health?.source==='user'&&entry.health.level==='limited' ? {...entry.health,stale:false} : confirmed ? { level: 'unknown', label: 'Réponse reçue', reset: '', stale: false } : mergeHealth(entry.health, observed);
  if (JSON.stringify(entry.health) === JSON.stringify(next)) return;
  emitSurface(entry, { health: next });
  const accountHealth = Object.fromEntries([...surfaces.values()].filter(e => e.surface.service === 'claude' && e.health).map(e => [e.surface.id, e.health]));
  saveConfig({ accountHealth });
}
async function pollClaudeHealth(entry) {
    // A completed activation page may retain yesterday's banner indefinitely.
    const activating=activationResults.some(r=>r.id===entry.surface.id&&r.status==='sending');
    const views = [entry.loaded===false?null:entry.view, activating&&activationViews.get(entry.surface.id)].filter(v=>v && !v.webContents.isDestroyed());
    if(!views.length)return;
    const before=entry.health;
    const unknown={level:'unknown',label:'Quota inconnu',reset:''};
    // Time out each page independently so one hung view cannot discard a valid alert.
    const samples=await Promise.all(views.map(v=>within(v.webContents.executeJavaScript(healthScript),unknown)));
    if (entry.health!==before || !mainWindow || mainWindow.isDestroyed()) return;
    const observed = samples.find(s=>s.level==='limited') || samples.find(s=>s.level==='warning') || samples[0] || {level:'unknown',label:'Quota inconnu',reset:''};
    updateHealth(entry, observed);
}
function startStatusPolling(){
  clearInterval(statusTimer);
  statusTimer=setInterval(async()=>{
    if(statusPolling)return;
    statusPolling=true;
    try {
      // Check all five accounts, even those outside the current layout.
      await Promise.all([...surfaces.values()].filter(e=>e.surface.service==='claude').map(pollClaudeHealth));
      const visible=new Set(paneAssignments.slice(0,visiblePaneCount()));
      await Promise.all([...visible].map(async id=>{
        const e=surfaces.get(id); if(!e || e.loaded===false || e.status==='loading' || e.status==='error') return;
        const r=await runAdapter(id,'status'); if(!mainWindow)return; if(!r?.ok){if(e.activity!=='unknown')emitSurface(e,{activity:'unknown'});return;}
        const activity=r.generating?'working':e.activity==='working'?'done':e.activity||'unknown';
        if(e.activity!==activity)emitSurface(e,{activity});
        if(e.surface.service==='claude') await e.view.webContents.executeJavaScript('window.__deckPetActivity?.('+JSON.stringify(activity)+')').catch(()=>{});
        const next=r.generating?'working':'ready';
        if(e.status!==next){ const previous=e.status; emitSurface(e,{status:next}); if(previous==='working'&&next==='ready') send('surface-finished',{id,label:e.surface.label}); }
      }));
    } finally { statusPolling=false; }
  },3000);
}


let services = { ...BUILTIN_SERVICES };
let surfaceDefinitions = [...BUILTIN_SURFACES];
let mainWindow;
let localBridge;
let geminiWorkspaceSend=false;
const bridgeWindows=new Set();
function stopLocalBridge(){localBridge?.close();for(const win of bridgeWindows)if(!win.isDestroyed())win.destroy();bridgeWindows.clear();}
async function startLocalBridge(){
  const directory=path.join(app.getPath('userData'),'bridge');
  const configured=safeJsonRead(path.join(directory,'settings.json'),{}).enabled;
  const geminiEntry=surfaces.get(GEMINI_ACCOUNT);
  const hasGemini=geminiEntry?.surface.service==='gemini'&&geminiEntry.surface.account===1&&!geminiEntry.surface.custom;
  const withGeminiWindow=async run=>{
    const win=new BrowserWindow({show:false,width:1200,height:900,skipTaskbar:true,webPreferences:{session:geminiEntry.session,contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,offscreen:true}});
    bridgeWindows.add(win);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    try{return await run(win.webContents);}
    finally{bridgeWindows.delete(win);if(!win.isDestroyed())win.destroy();}
  };
  localBridge=createLocalBridge({
    directory,
    enabled:Array.isArray(configured)?configured.filter(id=>surfaces.get(id)?.surface.service==='claude'||(hasGemini&&id===GEMINI_ACCOUNT)):['claude-1'],
    accounts:()=>[...surfaces.values()].filter(e=>e.surface.service==='claude'||(hasGemini&&e===geminiEntry)).map(e=>({id:e.surface.id,label:e.surface.label})),
    gemini:hasGemini?async(request,progress)=>{
      const checkWorkspace=async()=>{
        if(!geminiEntry.loaded||geminiWorkspaceSend||['loading','working','error'].includes(geminiEntry.status)){
          throw Object.assign(new Error('Surface Gemini indisponible ou occupée'),{code:'workspace_unavailable'});
        }
        await inspectGemini(geminiEntry.view.webContents);
      };
      try{await checkWorkspace();}
      catch(error){throw Object.assign(error,{phase:'preflight',submission:'not_attempted'});}
      return withGeminiWindow(wc=>sendGemini(wc,request,progress,checkWorkspace));
    }:undefined,
    manageGeminiDraft:hasGemini?async request=>{
      if(['model-status','model-options'].includes(request.action)&&!geminiWorkspaceSend){
        // Inspect the same isolated new-chat surface used by sends, even if the workspace tab is dormant.
        return withGeminiWindow(async wc=>{
          await wc.loadURL('https://gemini.google.com/app');
          let result;
          for(let i=0;i<5;i++){
            await new Promise(resolve=>setTimeout(resolve,600));
            result=await manageGeminiDraft(wc,{action:'model-status'});
            if(result.model)break;
          }
          return request.action==='model-options'&&result.model?manageGeminiDraft(wc,request):result;
        });
      }
      if(!geminiEntry.loaded||geminiWorkspaceSend||['loading','working','error'].includes(geminiEntry.status))
        throw Object.assign(new Error('Surface Gemini indisponible ou occupée'),{code:'workspace_unavailable'});
      geminiWorkspaceSend=true;
      try{return await manageGeminiDraft(geminiEntry.view.webContents,request);}
      finally{geminiWorkspaceSend=false;}
    }:undefined,
    recoverGemini:hasGemini?request=>{
      if(geminiWorkspaceSend)throw Object.assign(new Error('Un envoi Gemini est déjà en cours'),{code:'busy'});
      return withGeminiWindow(wc=>recoverGemini(wc,request));
    }:undefined,
    search:(query,options)=>chatSearch.search(query,options),
    transfer:async(request,progress)=>{
      const entry=surfaces.get(request.account);
      if(!entry||entry.surface.service!=='claude')throw new Error('Compte Claude indisponible');
      const win=new BrowserWindow({show:false,width:1200,height:900,skipTaskbar:true,webPreferences:{session:entry.session,contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,offscreen:true}});
      bridgeWindows.add(win);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      try{return await (request.op==='read'?readChat:downloadArtifact)(win.webContents,request,progress);}
      finally{bridgeWindows.delete(win);if(!win.isDestroyed())win.destroy();}
    },
    execute:async(request,progress)=>{
      const entry=surfaces.get(request.account);
      const refused=message=>Object.assign(new Error(message),{phase:'preflight',submission:'not_attempted'});
      if(!entry||entry.surface.service!=='claude')throw refused('Compte Claude indisponible');
      if(activationRunning)throw refused('Activation globale en cours : attendre sa fin');
      if(entry.status==='working')throw refused('Génération en cours sur ce compte Claude');
      const win=new BrowserWindow({show:false,width:1200,height:900,skipTaskbar:true,webPreferences:{session:entry.session,contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,offscreen:true}});
      bridgeWindows.add(win);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      const recordUrl=(_event,url)=>progress(undefined,{url});
      win.webContents.on('did-navigate',recordUrl);win.webContents.on('did-navigate-in-page',recordUrl);
      try{return await sendAndRead(win.webContents,request,progress);}
      finally{bridgeWindows.delete(win);if(!win.isDestroyed())win.destroy();}
    }
  });
  try{await localBridge.listen();}catch(error){console.error('Pont Deck indisponible : '+error.message);}
}
let layoutMode = 1;
let selectedPane = 0;
let viewsSuspended = false;
let minimizedSurfaces = new Set();
let composerVisible = false;
let sidebarPreferences = {};
let paneAssignments = ['claude-1', 'claude-2', 'chatgpt-1', 'gemini-1'];
const surfaces = new Map();

const configPath = () => path.join(app.getPath('userData'), 'deck-v3.json'); // keep V3 storage for painless upgrades
const userCssDir = () => path.join(app.getPath('userData'), 'custom-css');
const cssPathFor = serviceId => path.join(userCssDir(), `${serviceId}.css`);

function safeJsonRead(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}
function saveConfig(patch = {}) {
  const old = safeJsonRead(configPath(), {});
  const next = { ...old, ...patch };
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2));
  return next;
}
function loadConfig() {
  const cfg = safeJsonRead(configPath(), {});
  sidebarPreferences = cfg.sidebarCollapsed || {};
  minimizedSurfaces = new Set(Array.isArray(cfg.minimizedSurfaces)?cfg.minimizedSurfaces.filter(id=>typeof id==='string'):[]);
  composerVisible = cfg.composerVisible === true;
  activationResults = Array.isArray(cfg.activationResults) ? cfg.activationResults.map(r => r.status === 'sending' || r.status === 'pending' ? {...r,status:'uncertain',error:'Opération interrompue : vérifier le chat ↗ avant de relancer'} : r) : [];
  if (cfg.customServices && typeof cfg.customServices === 'object') services = { ...BUILTIN_SERVICES, ...cfg.customServices };
  if (Array.isArray(cfg.customSurfaces)) surfaceDefinitions = [...BUILTIN_SURFACES, ...cfg.customSurfaces];
  if (Number.isSafeInteger(cfg.layoutMode) && cfg.layoutMode > 0) layoutMode = cfg.layoutMode;
  if (Array.isArray(cfg.paneAssignments)) paneAssignments = [...cfg.paneAssignments, ...paneAssignments];
  return cfg;
}
function persistWorkspaceState() { saveConfig({ layoutMode, paneAssignments, minimizedSurfaces:[...minimizedSurfaces], composerVisible }); }
function serviceForSurface(surface) { return services[surface.service]; }
function partitionFor(surface) {
  // Keep the V2 partition name so upgrades do not force every account to log in again.
  return `persist:claude-deck-v2-${surface.id}`;
}
function ensureCssFiles() {
  fs.mkdirSync(userCssDir(), { recursive: true });
  for (const [serviceId, svc] of Object.entries(services)) {
    const target = cssPathFor(serviceId);
    if (!fs.existsSync(target)) {
      const packaged = path.join(__dirname, '..', 'custom-css', `${serviceId}.css`);
      fs.writeFileSync(target, fs.existsSync(packaged) ? fs.readFileSync(packaged, 'utf8') : `/* Custom CSS for ${svc.name} */\n`, 'utf8');
    }
  }
}
function readCss(serviceId) { ensureCssFiles(); return fs.readFileSync(cssPathFor(serviceId), 'utf8'); }
function applyCss(surfaceId) {
  const entry = surfaces.get(surfaceId);
  if (!entry) return Promise.resolve({ id: surfaceId, ok: false });
  if(entry.surface.manualOnly)return Promise.resolve({id:surfaceId,ok:true,deferred:true});
  if(entry.loaded===false)return Promise.resolve({id:surfaceId,ok:true,deferred:true});
  // Navigation et bouton Appliquer peuvent arriver ensemble. Une seule insertion
  // à la fois évite de perdre une clé CSS et de laisser un ancien thème actif.
  entry.cssJob = (entry.cssJob || Promise.resolve()).then(async () => {
    const wc = entry.view.webContents;
    if (wc.isDestroyed()) return { id: surfaceId, ok: false };
    try {
      if (entry.cssKey) await wc.removeInsertedCSS(entry.cssKey).catch(() => {});
      entry.cssKey = null;
      const css = readCss(entry.surface.service);
      if (css.trim()) entry.cssKey = await wc.insertCSS(css);
      return { id: surfaceId, ok: true };
    } catch (error) {
      send('surface-state', { id: surfaceId, cssError: error.message });
      return { id: surfaceId, ok: false };
    }
  });
  return entry.cssJob;
}
async function applyCssToService(serviceId) {
  const results = await Promise.all([...surfaces.values()].filter(e => e.surface.service === serviceId).map(e => applyCss(e.surface.id)));
  return { applied: results.filter(r => r?.ok).length, failed: results.filter(r => !r?.ok).length };
}
function send(channel, payload) { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload); }
function surfaceState(entry) {
  return { id: entry.surface.id, label: entry.surface.label, service: entry.surface.service, account: entry.surface.account, status: entry.status, loaded: entry.loaded!==false, health: entry.health, title: entry.title, url: entry.url, partition: entry.partition, activity:entry.activity||'unknown', custom: Boolean(entry.surface.custom), manualOnly: Boolean(entry.surface.manualOnly), manualEmail: entry.surface.manualOnly ? entry.surface.manualEmail : undefined, sidebarCollapsed: entry.sidebarCollapsed };
}
async function applySidebar(entry) {
  if (entry.loaded===false || entry.surface.service !== 'claude' || entry.view.webContents.isDestroyed()) return;
  try { return await entry.view.webContents.executeJavaScript(sidebarScript(entry.sidebarCollapsed)); }
  catch (_) { return { supported: false }; }
}
let activationRunning = false;
let activationResults = [];
const activationViews = new Map();
const activationPath = () => path.join(app.getPath('userData'), 'activation.json');
function activationConfig() {
  const cfg = safeJsonRead(activationPath(), {});
  return { text: String(cfg.text || 'dis yo'), targets: cfg.targets || {} };
}
function activationStatus() {
  const cfg = activationConfig();
  return { running: activationRunning, results: activationResults, needsReview:activationResults.some(r=>r.status==='uncertain'), configured: BUILTIN_SURFACES.filter(s=>s.service==='claude').every(s=>{try{return !!chatUrl(cfg.targets[s.id]);}catch{return false;}}), text: cfg.text };
}
function publishActivation() { send('activation-state', activationStatus()); }
async function activateAccounts(retryFailed = false) {
  if (activationRunning) return activationStatus();
  if(!retryFailed&&activationResults.some(r=>r.status==='uncertain'))throw new Error('Vérifiez les envois sans confirmation avant de relancer les cinq comptes');
  const cfg = activationConfig();
  const targets = BUILTIN_SURFACES.filter(s => s.service === 'claude' && (!retryFailed || activationResults.some(r => r.id === s.id && ['error','limited'].includes(r.status))));
  if (!targets.length) return activationStatus();
  for (const target of targets) chatUrl(cfg.targets[target.id]);
  activationRunning = true;
  const pending = targets.map(s => ({ id:s.id, label:s.label, status:'pending',engine:'rendered-v1' }));
  activationResults = retryFailed ? activationResults.map(r => pending.find(p=>p.id===r.id)||r) : pending;
  saveConfig({activationResults});
  publishActivation();
  try {
    const runTarget=async surface => {
      const result = activationResults.find(r=>r.id===surface.id);
      let view;
      try {
        const entry = surfaces.get(surface.id);
        if(localBridge?.isBusy(surface.id))throw new Error('Une requête du pont est en cours sur ce compte');
        if (entry?.status === 'working') throw new Error('Une génération est déjà en cours sur ce compte');
        result.status='sending';publishActivation();
        // Même moteur rendu que le pont ; une vue détachée bloquait les contrôles Claude.
        view = activationViews.get(surface.id);
        if(view&&!view.webContents.isDestroyed())view.destroy();
        view = new BrowserWindow({show:false,width:1200,height:900,skipTaskbar:true,webPreferences:{session:entry.session,contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,offscreen:true}});
        view.webContents.setWindowOpenHandler(()=>({action:'deny'}));
        activationViews.set(surface.id, view);
        const confirmation = await sendActivation(view.webContents, cfg.targets[surface.id], cfg.text, progress => { Object.assign(result,progress);saveConfig({activationResults});publishActivation(); });
        updateHealth(entry, confirmation.health, confirmation.health?.level === 'unknown');
        Object.assign(result,{status:'confirmed',phase:'',time:new Date().toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})});
      } catch(error) {
        Object.assign(result,{status:['limited','uncertain'].includes(error.code)?error.code:'error',phase:'',error:error.message});
        if(error.health)updateHealth(surfaces.get(surface.id),error.health);
      }
      finally {
        if(result.status!=='uncertain'&&view){if(!view.isDestroyed())view.destroy();activationViews.delete(surface.id);}
        saveConfig({activationResults});
        publishActivation();
      }
    };
    const queue=[...targets];
    await Promise.all([0,1].map(async()=>{while(queue.length)await runTarget(queue.shift());}));
  } finally { activationRunning=false;saveConfig({activationResults});publishActivation(); }
  return activationStatus();
}
function emitSurface(entry, patch = {}) { Object.assign(entry, patch); send('surface-state', surfaceState(entry)); }
function shellBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return { x: SIDEBAR_W, y: TOPBAR_H, width: 1000, height: 700 };
  const [width, height] = mainWindow.getContentSize();
  return { x: SIDEBAR_W, y: TOPBAR_H, width: Math.max(360, width - SIDEBAR_W), height: Math.max(260, height - TOPBAR_H - (composerVisible?BOTTOMBAR_H:0)) };
}
function paneRects() {
  const visible=paneAssignments.slice(0,visiblePaneCount()).map((id,index)=>({id,index})).filter(p=>!minimizedSurfaces.has(p.id));
  const positions=computePaneRects(visible.length,shellBounds(),GAP);
  const out=Array(visiblePaneCount()).fill(null);visible.forEach((p,i)=>out[p.index]=positions[i]);return out;
}
function minimizePane(index){
  if(!Number.isInteger(index)||index<0||index>=visiblePaneCount())return;
  minimizedSurfaces.add(paneAssignments[index]);
  if(selectedPane===index){const next=paneAssignments.findIndex((id,i)=>i<visiblePaneCount()&&!minimizedSurfaces.has(id));if(next>=0)selectedPane=next;}
  persistWorkspaceState();reconcileViews();
}
function restoreSurface(id){
  if(!surfaces.has(id))return;
  minimizedSurfaces.delete(id);
  const index=paneAssignments.indexOf(id);if(index>=0&&index<visiblePaneCount())selectedPane=index;else{assignSurfaceToPane(selectedPane,id);return;}
  persistWorkspaceState();reconcileViews();
}
function setComposer(visible){composerVisible=visible===true;persistWorkspaceState();reconcileViews();return workspaceState();}
function displayedSurfaceIds(){return paneAssignments.slice(0,visiblePaneCount()).filter(id=>!minimizedSurfaces.has(id));}
const visiblePaneCount = () => layoutMode;
function normalizeAssignments() {
  const ids = [...surfaces.keys()];
  paneAssignments = [...new Set([...paneAssignments.filter(id => surfaces.has(id)), ...ids])];
  minimizedSurfaces=new Set([...minimizedSurfaces].filter(id=>surfaces.has(id)));
  layoutMode = Math.max(1, Math.min(layoutMode, ids.length || 1));
  if (selectedPane >= layoutMode) selectedPane = 0;
}
function workspaceState() {
  return { layoutMode, selectedPane, paneAssignments, minimizedSurfaces:[...minimizedSurfaces], composerVisible, shellOrigin:{x:SIDEBAR_W,y:TOPBAR_H}, paneRects: paneRects() };
}
function reconcileViews() {
  if (!mainWindow) return;
  normalizeAssignments();
  if (viewsSuspended) {
    for (const entry of surfaces.values()) {
      try { mainWindow.contentView.removeChildView(entry.view); } catch (_) {}
    }
    send('workspace-state', workspaceState());
    return;
  }
  const rects = paneRects();
  const visibleIds = new Set(displayedSurfaceIds());
  for (const entry of surfaces.values()) if (!visibleIds.has(entry.surface.id)) { try { mainWindow.contentView.removeChildView(entry.view); } catch (_) {} }
  for (let pane = 0; pane < visiblePaneCount(); pane++) {
    const entry = surfaces.get(paneAssignments[pane]); if (!entry) continue;
    const r = rects[pane]; if(!r)continue;
    ensureSurfaceLoaded(entry);
    entry.view.setBounds({ x:r.x + PANE_BORDER, y:r.y + PANE_HEADER_H, width:Math.max(1,r.width - PANE_BORDER * 2), height:Math.max(1, r.height - PANE_HEADER_H - PANE_BORDER) });
    try { mainWindow.contentView.addChildView(entry.view); } catch (_) {}
  }
  send('workspace-state', workspaceState());
}
function setLayout(mode) { if (!Number.isSafeInteger(mode) || mode < 1 || mode > surfaces.size) throw new Error('Choisissez un nombre compris entre 1 et le nombre de comptes et apps disponibles'); layoutMode = mode; if (selectedPane >= visiblePaneCount()) selectedPane = 0; persistWorkspaceState(); reconcileViews(); }
function selectPane(index) { if (!Number.isInteger(index) || index < 0 || index >= visiblePaneCount()) return; selectedPane = index; if(minimizedSurfaces.has(paneAssignments[index]))restoreSurface(paneAssignments[index]); surfaces.get(paneAssignments[index])?.view.webContents.focus(); send('workspace-state', workspaceState()); }
function assignSurfaceToPane(paneIndex, surfaceId) {
  if (!surfaces.has(surfaceId) || !Number.isInteger(paneIndex) || paneIndex < 0 || paneIndex >= visiblePaneCount()) return;
  if(minimizedSurfaces.has(surfaceId)){restoreSurface(surfaceId);const existing=paneAssignments.indexOf(surfaceId);if(existing>=0&&existing<visiblePaneCount()){selectedPane=existing;return;}}
  const otherPane = paneAssignments.findIndex((id,i) => id === surfaceId && i !== paneIndex);
  if (otherPane >= 0) paneAssignments[otherPane] = paneAssignments[paneIndex];
  paneAssignments[paneIndex] = surfaceId; selectedPane = paneIndex; persistWorkspaceState(); reconcileViews();
}
function suspendViews(suspend) {
  viewsSuspended = suspend;
  if (!mainWindow) return;
  if (suspend) for (const entry of surfaces.values()) { try { mainWindow.contentView.removeChildView(entry.view); } catch (_) {} }
  else reconcileViews();
}
const selectedEntry = () => surfaces.get(paneAssignments[selectedPane]);
function handleShortcuts(contents) {
  contents.on('before-input-event', (event,input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    if (ctrl && /^[1-5]$/.test(input.key)) { event.preventDefault(); assignSurfaceToPane(selectedPane, `claude-${input.key}`); return; }
    if (input.alt && /^[1-9]$/.test(input.key)) { event.preventDefault(); selectPane(Number(input.key)-1); return; }
    if (ctrl && input.key.toLowerCase() === 'r') { event.preventDefault(); reloadSurface(selectedEntry()); return; }
    if (ctrl && input.key.toLowerCase() === 'k') { event.preventDefault(); send('ui:open-command-palette'); }
  });
}
function configureSurface(entry) {
  if(entry.surface.service==='claude')entry.session.webRequest.onCompleted({urls:['https://claude.ai/api/*']},details=>{
    const health=healthFromResponse(details);if(health)updateHealth(entry,health);
  });
  const wc = entry.view.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if(entry.surface.manualOnly){try{const u=new URL(url);if(u.protocol!=='https:'||!['claude.ai','accounts.google.com'].includes(u.hostname))return {action:'deny'};}catch{return {action:'deny'};}}
    return {action:'allow',overrideBrowserWindowOptions:{width:720,height:820,autoHideMenuBar:true,webPreferences:{session:entry.session,contextIsolation:true,nodeIntegration:false,sandbox:true}}};
  });
  wc.on('did-start-loading', () => {if(entry.loaded!==false)emitSurface(entry,{status:'loading',activity:'unknown'});});
  wc.on('did-stop-loading', async () => { if(entry.loaded===false)return;emitSurface(entry,{status:'ready',title:wc.getTitle()||entry.surface.label,url:wc.getURL()||serviceForSurface(entry.surface).url}); await applyCss(entry.surface.id); await applySidebar(entry); if(entry.surface.service==='claude')await wc.executeJavaScript(floatingScript(entry.surface.account||1)).catch(()=>{}); });
  wc.on('page-title-updated', (_e,title) => emitSurface(entry,{title}));
  wc.on('did-navigate', (_e,url) => emitSurface(entry,{url}));
  wc.on('did-navigate-in-page', (_e,url) => emitSurface(entry,{url}));
  wc.on('render-process-gone', (_e,d) => emitSurface(entry,{status:'error',activity:'unknown',detail:d.reason}));
  handleShortcuts(wc);
}
function createSurface(surface) {
  const svc = serviceForSurface(surface); if (!svc || surfaces.has(surface.id)) return;
  const partition = partitionFor(surface), ses = session.fromPartition(partition,{cache:true});
  const view = new WebContentsView({ webPreferences:{ session:ses,contextIsolation:true,nodeIntegration:false,sandbox:true,javascript:true,webSecurity:true,spellcheck:true } });
  const entry = { surface, partition, session:ses, view, status:'dormant', loaded:false, title:surface.label, url:svc.url, cssKey:null, sidebarCollapsed: sidebarPreferences[surface.id] !== false };
  const health = safeJsonRead(configPath(), {}).accountHealth?.[surface.id];
  if (surface.service === 'claude') entry.health = health ? {...health,stale:health.source!=='user'} : {level:'unknown',label:'Quota inconnu',reset:'',stale:false};
  surfaces.set(surface.id,entry); configureSurface(entry);
}
function navigateSurface(entry,url) {
  if(!entry)return;
  entry.loaded=true; emitSurface(entry,{status:'loading',activity:'unknown'});
  return entry.view.webContents.loadURL(url);
}
function ensureSurfaceLoaded(entry) {
  if(!entry||entry.loaded!==false)return false;
  Promise.resolve(navigateSurface(entry,serviceForSurface(entry.surface).url)).catch(error=>{if(entry.view.webContents.isDestroyed?.())return;emitSurface(entry,{status:'error',detail:error.message});});
  return true;
}
function reloadSurface(entry) {if(!entry)return; if(!ensureSurfaceLoaded(entry))entry.view.webContents.reload();}
async function clearSurface(surfaceId) { const e=surfaces.get(surfaceId); if(!e)return; chatSearch.clearAccount(surfaceId); await e.session.clearStorageData(); await e.session.clearCache(); navigateSurface(e,serviceForSurface(e.surface).url); emitSurface(e,{status:'loading',title:e.surface.label,url:serviceForSurface(e.surface).url}); }
function workspacePresets() { return safeJsonRead(configPath(), {}).presets || []; }
function savePreset(name) {
  const cfg=safeJsonRead(configPath(),{}); const presets=Array.isArray(cfg.presets)?cfg.presets:[];
  const preset={ id:`preset-${Date.now()}`, name:String(name||'Workspace').trim().slice(0,50)||'Workspace', layoutMode, paneAssignments:[...paneAssignments] };
  saveConfig({presets:[...presets,preset].slice(-12)}); return preset;
}
function loadPreset(id) { const p=workspacePresets().find(x=>x.id===id); if(!p)return false; layoutMode=Number.isSafeInteger(p.layoutMode)&&p.layoutMode>0?p.layoutMode:1; paneAssignments=[...(p.paneAssignments||[]),...paneAssignments]; normalizeAssignments(); selectedPane=0; persistWorkspaceState(); reconcileViews(); return true; }
function deletePreset(id) { const p=workspacePresets().filter(x=>x.id!==id); saveConfig({presets:p}); return p; }
function sanitizeId(name) { return String(name||'web').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,32)||'web'; }
function addCustomSite({name,url}) {
  let parsed; try { parsed=new URL(url); } catch (_) { throw new Error('URL invalide'); }
  if (!['http:','https:'].includes(parsed.protocol)) throw new Error('Seules les URL http/https sont acceptées');
  const cfg=safeJsonRead(configPath(),{}); const base=sanitizeId(name||parsed.hostname); let serviceId=base, n=2;
  while(services[serviceId]) serviceId=`${base}-${n++}`;
  let surfaceId=`${serviceId}-1`, m=2; while(surfaces.has(surfaceId)) surfaceId=`${serviceId}-${m++}`;
  const service={name:String(name||parsed.hostname).trim().slice(0,50),url:parsed.href,accent:'#8b9db5',custom:true};
  const surface={id:surfaceId,service:serviceId,account:1,label:service.name,custom:true};
  services[serviceId]=service; surfaceDefinitions.push(surface);
  const customServices={...(cfg.customServices||{}),[serviceId]:service};
  const customSurfaces=[...(cfg.customSurfaces||[]),surface]; saveConfig({customServices,customSurfaces}); ensureCssFiles(); createSurface(surface);
  send('catalog-state',{services,surfaces:[...surfaces.values()].map(surfaceState),presets:workspacePresets()}); return surfaceState(surfaces.get(surfaceId));
}
// Prepare only dormant, isolated local containers. No account is created, logged
// in or enabled for automated processing by this operation.
function prepareManualProfiles(numbers) {
  const candidates=selectedProfiles(numbers);
  const cfg=safeJsonRead(configPath(),{});
  const old=Array.isArray(cfg.customSurfaces)?cfg.customSurfaces:[];
  const known=new Set([...surfaceDefinitions,...old].map(s=>s.id));
  for(const s of candidates){if(known.has(s.id)&&!surfaces.get(s.id)?.surface.manualOnly)throw new Error('Identifiant de conteneur déjà utilisé');}
  const additions=candidates.filter(s=>!known.has(s.id));
  if(additions.length){
    const customServices={...(cfg.customServices||{}),[MANUAL_PROFILE_SERVICE]:MANUAL_PROFILE_DEFINITION};
    saveConfig({customServices,customSurfaces:[...old,...additions]});
    services[MANUAL_PROFILE_SERVICE]=MANUAL_PROFILE_DEFINITION;
    surfaceDefinitions.push(...additions);
    ensureCssFiles();
    for(const s of additions)createSurface(s);
    send('catalog-state',{services,surfaces:[...surfaces.values()].map(surfaceState),presets:workspacePresets()});
  }
  return {added:additions.length,profiles:candidates.map(s=>({id:s.id,number:s.account,email:s.manualEmail,prepared:surfaces.has(s.id)}))};
}
ipcMain.handle('catalog:manual-profiles',(event)=>{
  if(event.sender!==mainWindow?.webContents)throw new Error('Action locale uniquement');
  return MANUAL_PROFILE_NUMBERS.map(number=>{const s=manualProfile(number);return {id:s.id,number,email:s.manualEmail,prepared:surfaces.get(s.id)?.surface.manualOnly===true}});
});
ipcMain.handle('catalog:prepare-manual-profiles',(event,numbers)=>{
  if(event.sender!==mainWindow?.webContents)throw new Error('Action locale uniquement');
  return prepareManualProfiles(numbers);
});
ipcMain.handle('catalog:copy-manual-email',(event,number)=>{
  if(event.sender!==mainWindow?.webContents)throw new Error('Action locale uniquement');
  const s=manualProfile(number);
  clipboard.writeText(s.manualEmail);return true;
});
function createMainWindow() {
  mainWindow=new BrowserWindow({width:1500,height:930,minWidth:1020,minHeight:680,title:'Deck V4',autoHideMenuBar:true,backgroundColor:'#0a0d12',webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  mainWindow.loadFile(path.join(__dirname,'index.html')); mainWindow.on('resize',reconcileViews); mainWindow.on('maximize',reconcileViews); mainWindow.on('unmaximize',reconcileViews); handleShortcuts(mainWindow.webContents);
  mainWindow.webContents.on('did-finish-load',()=>{ send('bootstrap',{services,surfaces:[...surfaces.values()].map(surfaceState),...workspaceState(),presets:workspacePresets()}); reconcileViews(); startStatusPolling(); });
  mainWindow.on('closed',()=>{ commandPalette.close(); chatSearch.close(); stopLocalBridge(); clearInterval(statusTimer); for(const view of activationViews.values())if(!view.webContents.isDestroyed())view.webContents.close(); activationViews.clear(); for(const e of surfaces.values()) if(!e.view.webContents.isDestroyed()) e.view.webContents.close(); mainWindow=null; });
}

ipcMain.handle('workspace:minimize',(_e,i)=>minimizePane(i));
ipcMain.handle('workspace:restore',(_e,id)=>restoreSurface(id));
ipcMain.handle('workspace:composer',(_e,visible)=>setComposer(visible));
ipcMain.handle('workspace:set-layout',(_e,m)=>setLayout(m));
ipcMain.handle('workspace:select-pane',(_e,i)=>selectPane(i));
ipcMain.handle('workspace:assign',(_e,i,id)=>assignSurfaceToPane(i,id));
ipcMain.handle('workspace:suspend-views',(_e,s)=>suspendViews(Boolean(s)));
ipcMain.handle('workspace:save-preset',(_e,name)=>savePreset(name));
ipcMain.handle('workspace:load-preset',(_e,id)=>loadPreset(id));
ipcMain.handle('workspace:delete-preset',(_e,id)=>deletePreset(id));
ipcMain.handle('workspace:list-presets',()=>workspacePresets());
ipcMain.handle('surface:mark-limit',(event,id,limited)=>{
  if(event.sender!==mainWindow?.webContents)return;
  const entry=surfaces.get(id);if(entry?.surface.service!=='claude')return;
  updateHealth(entry,limited===true?{level:'limited',label:'Limite signalée',source:'user',reset:'',stale:false,observedAt:Date.now()}:{level:'unknown',label:'Quota inconnu',reset:'',stale:false},false,true);
});
ipcMain.handle('surface:check-health',async(event,id)=>{
  if(event.sender!==mainWindow?.webContents)return;
  const entry=surfaces.get(id);if(entry?.surface.service!=='claude')return;
  await pollClaudeHealth(entry);
  return entry.health;
});
ipcMain.handle('surface:reload',(_e,id)=>reloadSurface(surfaces.get(id)));
ipcMain.handle('activation:status',()=>activationStatus());
ipcMain.handle('activation:run',(_e,retryFailed)=>activateAccounts(retryFailed===true));
ipcMain.handle('activation:acknowledge',(event,id,outcome)=>{
  if(event.sender!==mainWindow?.webContents||activationRunning||!['received','missing'].includes(outcome))return activationStatus();
  const result=activationResults.find(r=>r.id===id&&r.status==='uncertain');
  if(result){
    Object.assign(result,outcome==='received'?{status:'confirmed',engine:'rendered-v1',verifiedManually:true,error:'',time:new Date().toLocaleTimeString('fr-FR')}:{status:'error',error:'Message absent selon votre vérification : nouvel essai autorisé'});
    const view=activationViews.get(id);if(view&&!view.isDestroyed())view.destroy();activationViews.delete(id);
    saveConfig({activationResults});publishActivation();
  }
  return activationStatus();
});
ipcMain.handle('activation:open',(_e,id)=>{const entry=surfaces.get(id);const url=chatUrl(activationConfig().targets[id]);if(!entry||entry.surface.service!=='claude')return;const loading=navigateSurface(entry,url);assignSurfaceToPane(selectedPane,id);return loading});
ipcMain.handle('surface:all-sidebars',async(_e,collapsed)=>{
  const entries=[...surfaces.values()].filter(e=>e.surface.service==='claude');
  for(const e of entries){e.sidebarCollapsed=Boolean(collapsed);sidebarPreferences[e.surface.id]=e.sidebarCollapsed;}
  saveConfig({sidebarCollapsed:sidebarPreferences});
  await Promise.all(entries.map(async e=>{await applySidebar(e);emitSurface(e)}));
  return {count:entries.length,collapsed:Boolean(collapsed)};
});
ipcMain.handle('surface:toggle-sidebar',async(_e,id)=>{
  const entry=surfaces.get(id);
  if (!entry || entry.surface.service!=='claude') throw new Error('Panneau Claude requis');
  entry.sidebarCollapsed=!entry.sidebarCollapsed;
  sidebarPreferences[id]=entry.sidebarCollapsed;
  saveConfig({sidebarCollapsed:sidebarPreferences});
  const result=await applySidebar(entry);
  emitSurface(entry);
  return result;
});
ipcMain.handle('surface:home',(_e,id)=>{const x=surfaces.get(id);if(x)return navigateSurface(x,serviceForSurface(x.surface).url)});
ipcMain.handle('surface:back',(_e,id)=>{const n=surfaces.get(id)?.view.webContents.navigationHistory;if(n?.canGoBack())n.goBack()});
ipcMain.handle('surface:forward',(_e,id)=>{const n=surfaces.get(id)?.view.webContents.navigationHistory;if(n?.canGoForward())n.goForward()});
ipcMain.handle('surface:navigate',(_e,id,url)=>{const x=surfaces.get(id);if(!x)return;let u=String(url||'').trim();if(!/^https?:\/\//i.test(u))u=`https://${u}`;return navigateSurface(x,u)});
ipcMain.handle('surface:clear',(_e,id)=>clearSurface(id));
ipcMain.handle('surface:open-external',(_e,id)=>{const u=surfaces.get(id)?.view.webContents.getURL();if(u)return shell.openExternal(u)});
ipcMain.handle('catalog:add-site',(_e,payload)=>addCustomSite(payload||{}));
ipcMain.handle('css:get',(_e,id)=>({serviceId:id,css:readCss(id),path:cssPathFor(id)}));
ipcMain.handle('css:preset',(_e,id)=>{
  if (id !== 'claude') throw new Error('Aucun thème intégré pour ce service');
  return fs.readFileSync(path.join(__dirname, '..', 'custom-css', 'claude.css'), 'utf8');
});
ipcMain.handle('css:save',async(_e,id,css)=>{if(!services[id])throw new Error('Unknown service');ensureCssFiles();fs.writeFileSync(cssPathFor(id),String(css??''),'utf8');const result=await applyCssToService(id);return{ok:result.failed===0,...result,path:cssPathFor(id)}});
ipcMain.handle('prompt:send-active',(_e,text)=>sendPromptTo([paneAssignments[selectedPane]],text));
ipcMain.handle('prompt:broadcast-visible',(_e,text)=>sendPromptTo(displayedSurfaceIds(),text));
ipcMain.handle('prompt:send-targets',(_e,ids,text)=>sendPromptTo(Array.isArray(ids)?ids:[],text));
ipcMain.handle('responses:capture-visible',()=>captureResponses(displayedSurfaceIds()));
ipcMain.handle('responses:capture-targets',(_e,ids)=>captureResponses(Array.isArray(ids)?ids:[]));
ipcMain.handle('external:open',(_e,url)=>shell.openExternal(url));

app.whenReady().then(()=>{loadConfig();ensureCssFiles();for(const s of surfaceDefinitions)createSurface(s);normalizeAssignments();createMainWindow();startLocalBridge().catch(error=>console.error('Pont Deck : '+error.message));app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0)createMainWindow()})});
app.on('before-quit',()=>{chatSearch.close();stopLocalBridge();});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()});
