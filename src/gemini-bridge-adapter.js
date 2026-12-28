const GEMINI_ACCOUNT = 'gemini-1';
const GEMINI_NEW = 'https://gemini.google.com/app';

function geminiChatUrl(url, newChat = false) {
  if (newChat) return url === GEMINI_NEW ? url : null;
  return typeof url === 'string' && /^https:\/\/gemini\.google\.com\/app\/[A-Za-z0-9_-]{1,128}(?![\s\S])/.test(url) ? url : null;
}

function geminiDom(action, url, prompt, isChatUrl) {
  if (action === 'inspect' ? location.href !== url : location.href !== url &&
      !(action === 'observe' && url === 'https://gemini.google.com/app' && isChatUrl(location.href))) {
    return { error: 'Adresse Gemini inattendue', code: 'unexpected_url' };
  }
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const all = (root, selector) => [...root.querySelectorAll(selector)];
  const shown = (root, selector) => all(root, selector).filter(visible);
  const clean = value => String(value ?? '').replace(/\r\n?/g, '\n').trim();
  const content = el => clean(el.innerText ?? el.textContent);
  // Gemini's query wrapper contains UI controls. The actual submitted text is
  // in the observed query-text-line paragraphs; compare that exact text.
  const queryText = el => {
    const lines=all(el,'p.query-text-line');
    return lines.length ? clean(lines.map(line=>String(line.innerText??line.textContent??'')).join('\n')) : content(el);
  };

  const refuse = (error, code = 'unrecognized_dom') => ({ error, code });
  const signedIn = shown(document, 'a[href^="https://accounts.google.com/SignOutOptions"], [aria-label^="Google Account:"], [aria-label^="Compte Google :"], [aria-label^="Compte Google:"]');
  if (signedIn.length !== 1) return refuse('Session Google authentifiée non confirmée', 'auth_unconfirmed');

  if (['model-status','model-menu','model-options','model-select'].includes(action)) {
    const model = value => {
      const canonical={hélium:'Helium',helium:'Helium',néon:'Neon',neon:'Neon',carbon:'Carbon',carbone:'Carbon',hydrogen:'Hydrogen',hydrogène:'Hydrogen',pro:'Pro',fast:'Fast',rapide:'Fast',thinking:'Thinking',réflexion:'Thinking','deep think':'Deep Think'};
      const names=new Set();
      for(const line of clean(value).split('\n')){
        const match=line.trim().match(/^(?:Gemini\s+)?(Helium|Hélium|Neon|Néon|Carbon|Carbone|Hydrogen|Hydrogène|Pro|Fast|Thinking|Rapide|Réflexion|Deep Think)(?:$|[\s:–·(-])/iu);
        if(match)names.add(canonical[match[1].toLowerCase()]);
      }
      return names.size===1?[...names][0]:null;
    };
    const selectors = 'button, [role="button"], [role="combobox"]';
    const picker = shown(document, selectors).filter(el => ['true','false'].includes(el.getAttribute('aria-expanded')) &&
      model(content(el) || el.getAttribute('aria-label')));
    const name=picker.length===1 ? model(content(picker[0]) || picker[0].getAttribute('aria-label')) : null;
    const controlledId=picker.length===1?picker[0].getAttribute('aria-controls'):null;
    const controlled=controlledId&&document.getElementById(controlledId);
    const entries = shown(document,'button, [role="menuitem"], [role="menuitemradio"], [role="option"], [role="button"], [role="radio"], mat-option, mat-radio-button').filter(el =>
      el!==picker[0] && model(content(el) || el.getAttribute('aria-label')) &&
      ((controlled&&controlled.contains(el))||el.closest('[role="menu"], [role="listbox"], mat-menu-panel, .mat-mdc-menu-panel, [class*="overlay-pane"]') || ['menuitem','menuitemradio','option','radio'].includes(el.getAttribute('role'))));
    const label=el=>model(content(el) || el.getAttribute('aria-label'));
    const disabled=el=>Boolean(el.disabled || el.getAttribute('aria-disabled')==='true' || el.hasAttribute('disabled') || el.hasAttribute('data-disabled'));
    const options=entries.slice(0,20).map(el=>({model:label(el),disabled:disabled(el)}));
    if(action==='model-status')return {authenticated:true,url:location.href,model:name,expanded:picker.length===1?picker[0].getAttribute('aria-expanded'):null};
    if(picker.length!==1)return refuse('Sélecteur du modèle Gemini non confirmé','model_unconfirmed');
    if(action==='model-menu'){
      if(picker[0].getAttribute('aria-expanded')==='false')picker[0].click();
      return {ok:true};
    }
    if(picker[0].getAttribute('aria-expanded')!=='true')return refuse('Menu modèle Gemini fermé','model_unconfirmed');
    if(action==='model-options'){
      const diagnostic=shown(document,'button,[role],mat-option,mat-radio-button,[aria-label]').map(el=>{
        const labels=[model(el.getAttribute('aria-label')),model(content(el))].filter(Boolean);
        return {labels:[...new Set(labels)],tag:el.localName,role:el.getAttribute('role'),disabled:disabled(el),expanded:el.getAttribute('aria-expanded')};
      }).filter(x=>x.labels.length).slice(0,30);
      return {model:name,options,diagnostic,controlledMenu:Boolean(controlled)};
    }
    const matching=entries.filter(el=>label(el)===prompt);
    if(matching.length!==1||disabled(matching[0]))return refuse('Modèle Gemini indisponible ou ambigu','model_unavailable');
    matching[0].click();
    return {ok:true};
  }

  if (action === 'recover-links') {
    const urls = new Set();
    for (const link of all(document, 'chat-history a[href], side-navigation-content a[href], bard-sidenav a[href], mat-sidenav a[href]')) {
      if (!isChatUrl(link.href) || urls.has(link.href)) continue;
      // Only a bounded set of six recent links; no conversation titles or unrelated answers are exported.
      urls.add(link.href);
      if (urls.size === 6) break;
    }
    return { urls: [...urls] };
  }

  const busy = shown(document, 'button.stop-button, button[aria-label^="Stop"], button[aria-label^="Arrêter"], [data-is-streaming="true"], model-response[aria-busy="true"]').length > 0;
  const complete = response => response && shown(response, 'button.copy-button, button[aria-label="Copy response"], button[aria-label="Copier la réponse"], button[aria-label="Copy"], button[aria-label="Copier"]').length === 1;
  const turns = all(document, 'user-query, model-response');
  if (action === 'recover-read') {
    const [user, response] = turns;
    if (turns.length !== 2 || user?.localName !== 'user-query' || response?.localName !== 'model-response') {
      // A recent but unrelated conversation can have many turns; nothing is extracted.
      if (turns.length && isChatUrl(url) && turns[0]?.localName === 'user-query') {
        const first = shown(turns[0], '.query-text');
        if (first.length === 1 && queryText(first[0]) !== prompt) return { matched: false };
      }
      return refuse('Tour Gemini non vérifiable', 'ambiguous_turn');
    }
    const queries = shown(user, '.query-text');
    if (queries.length !== 1) return refuse('Requête Gemini non vérifiable', 'ambiguous_turn');
    if (queryText(queries[0]) !== prompt) {
      const actual=content(queries[0]);
      const exact=all(queries[0],'*').filter(el=>content(el)===prompt).slice(0,5).map(el=>({tag:el.localName,role:el.getAttribute('role'),classes:(el.getAttribute('class')||'').split(/\s+/).filter(x=>/^[\w-]{1,60}$/.test(x)).slice(0,6)}));
      return { matched:false, diagnostic:{length:actual.length,expected:prompt.length,containsExact:actual.includes(prompt),exact} };
    }
    const messages = shown(response, 'message-content');
    const text = !busy && complete(response) && messages.length === 1 ? content(messages[0]) : '';
    if (!text) return refuse('Réponse Gemini non confirmée');
    return { matched: true, text: text.slice(0, 60000) };
  }
  const composers = shown(document, 'rich-textarea [contenteditable="true"][role="textbox"], rich-textarea textarea');
  if (composers.length !== 1) return refuse('Zone de saisie Gemini non reconnue');
  const input = composers[0];
  const area = input.closest('input-area-v2, input-area, chat-input, .input-area-container');
  if (!area) return refuse('Contrôles Gemini non reconnus');
  const draft = clean(input.value ?? input.innerText ?? input.textContent);
  const enriched = Boolean(input.querySelector('img, [contenteditable="false"]') ||
    shown(area, 'uploaded-file, file-preview, [data-testid="attachment-chip"], button[aria-label^="Remove file"], button[aria-label^="Supprimer le fichier"]').length);
  if (action !== 'observe' && busy) return refuse('Génération Gemini en cours', 'busy');
  if (action === 'draft-inspect' || action === 'draft-clear') {
    // Refuse attachments or non-text content rather than deleting them.
    if (enriched) return refuse('Brouillon enrichi Gemini : intervention manuelle', 'draft_enriched');
    const raw = String(input.value ?? input.innerText ?? input.textContent ?? '');
    if (raw.length > 20000) return refuse('Brouillon trop long', 'draft_too_long');
    if (action === 'draft-inspect') return { text: raw, url: location.href };
    if (raw !== prompt || !raw || !input.isConnected) return refuse('Brouillon modifié depuis inspection', 'draft_changed');
    input.focus();
    if (input.localName === 'textarea') input.select();
    else {
      const range = document.createRange();
      range.selectNodeContents(input);
      const selection = window.getSelection();
      if (!selection) return refuse('Sélection du brouillon indisponible');
      selection.removeAllRanges();
      selection.addRange(range);
    }
    if (!document.execCommand('delete', false, null)) return refuse('Effacement Gemini refusé');
    if (String(input.value ?? input.innerText ?? input.textContent ?? '').trim()) return refuse('Effacement non confirmé');
    return { cleared: true };
  }
  if (action !== 'observe' && (enriched || (action === 'submit' ? draft !== prompt : draft))) {
    if (action !== 'submit') return refuse('Brouillon Gemini présent ou modifié', 'draft_present');
    if (enriched) return refuse('Contenu enrichi avant envoi Gemini', 'composer_enriched');
    // Keep diagnostics structural: neither string, fragment, URL nor DOM content is logged.
    return refuse('Texte inséré Gemini non confirmé avant envoi ; longueur=' + draft.length +
      '/' + prompt.length + ' ; lignes=' + draft.split('\n').length + '/' + prompt.split('\n').length,
      'composer_text_mismatch');
  }
  const buttons = shown(area, 'button.send-button, button[data-testid="send-button"], button[aria-label="Send message"], button[aria-label="Send prompt"], button[aria-label="Envoyer le message"], button[aria-label="Envoyer un message"], button[aria-label="Envoyer"], button[aria-label="Envoyer la requête"]');
  if ((action === 'submit' && buttons.length !== 1) || (action !== 'observe' && action !== 'submit' && buttons.length > 1)) {
    // Diagnostic borné : uniquement les contrôles du compositeur, jamais son texte ni le compte.
    const semantic = shown(area, 'button, [role="button"]').slice(0, 20).map(el => {
      const a = el.getAttribute('aria-label') || '', t = el.getAttribute('title') || '';
      const safe = x => /^(?:send|submit|envoyer|envoi|soumettre|message|requ[eê]te)[\p{L}\s-]{0,40}$/iu.test(x) ? x : '';
      const cls = (el.getAttribute('class') || '').split(/\s+/).filter(x => /^[\w-]{1,60}$/.test(x) && /send|submit/i.test(x)).slice(0, 4);
      return { tag: el.localName, label: safe(a), title: safe(t), cls, disabled: !!el.disabled };
    });
    return refuse('Bouton Envoyer Gemini non reconnu ; correspondances=' + buttons.length + ' ; contrôles=' + JSON.stringify(semantic));
  }
  if (action !== 'observe' && (isChatUrl(url) ? turns.at(-1)?.localName !== 'model-response' ||
      !complete(turns.at(-1)) : turns.length > 0)) return refuse('État du dernier tour Gemini non confirmé');
  if (action === 'inspect') return { ok: true };

  const key = Symbol.for('deck.geminiBridge');
  if (action === 'fill') {
    window[key] = { turns, input, area, button: buttons[0], attempted: false, newChat: !isChatUrl(url) };
    input.focus();
    if (location.href !== url || !input.isConnected || clean(input.value ?? input.innerText ?? input.textContent) ||
        !document.execCommand('insertText', false, prompt)) return refuse('Saisie Gemini refusée');
    return { ok: true };
  }
  const attempt = window[key];
  if (!attempt || attempt.turns.some((node, i) => turns[i] !== node)) {
    return refuse('Historique Gemini modifié ou rechargé', 'history_changed');
  }
  const added = turns.slice(attempt.turns.length);
  if (action === 'submit') {
    const [button] = buttons;
    if (attempt.attempted || added.length || input !== attempt.input || area !== attempt.area || (attempt.button && button !== attempt.button) ||
        button.disabled || button.getAttribute('aria-disabled') === 'true' || button.hasAttribute('data-disabled')) {
      return refuse('Conditions d’envoi Gemini modifiées', 'submit_blocked');
    }
    attempt.attempted = true;
    button.click();
    return { ok: true };
  }

  if (!attempt.attempted || added.length > 2 || (added[0] && added[0].localName !== 'user-query') ||
      (added[1] && added[1].localName !== 'model-response')) {
    return refuse('Nouveau tour Gemini ambigu', 'ambiguous_turn');
  }
  const [user, response] = added;
  const queries = user ? shown(user, '.query-text') : [];
  const exactQuery = queries.length === 1 && queryText(queries[0]) === prompt;
  if (queries.length > 1 || (queries.length === 1 && !exactQuery)) {
    const sizes = queries.map(q => content(q).length);
    return refuse('Requête Gemini différente ou ambiguë ; éléments=' + queries.length +
      ' ; longueurs=' + sizes.join(',') + ' ; attendu=' + prompt.length, 'ambiguous_turn');
  }
  const sameNewChat = attempt.newChat && isChatUrl(url) && attempt.observedUrl === url && added.length === 2 && exactQuery;
  if (!sameNewChat && ((attempt.user && attempt.user !== user) || (attempt.response && attempt.response !== response))) {
    return refuse('Nouveau tour Gemini remplacé', 'ambiguous_turn');
  }
  attempt.user = user;
  attempt.response = response;
  attempt.observedUrl = location.href;
  const confirmed = exactQuery && !draft && !enriched;
  const messages = response ? shown(response, 'message-content') : [];
  return { confirmed, text: confirmed && complete(response) && !busy && messages.length === 1 ? content(messages[0]) : '', url: location.href, observation:{ exactQuery, added:added.length, busy, composerCleared:!draft&&!enriched, responseComplete:!!complete(response), imageCount:confirmed&&messages.length===1?shown(messages[0],'img').filter(i=>i.complete&&i.naturalWidth>0&&i.naturalHeight>0).length:0 } };
}

function bounded(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  })]).finally(() => clearTimeout(timer));
}

async function dom(wc, action, url, prompt = '') {
  const script = `(${geminiDom})(${JSON.stringify(action)},${JSON.stringify(url)},${JSON.stringify(prompt)},(${geminiChatUrl}))`;
  let result;
  try { result = await bounded(wc.executeJavaScriptInIsolatedWorld(1001, [{ code: script }], (action === 'fill' || action === 'draft-clear')), 5000, 'Page Gemini sans réponse'); }
  catch { throw new Error('Exécution des contrôles Gemini interrompue'); }
  if (result?.error) throw Object.assign(new Error(result.error), { code: result.code, refused: true });
  if (!result) throw new Error('Contrôles Gemini indisponibles');
  return result;
}

async function inspectGemini(wc) {
  const url = wc.getURL();
  if (!geminiChatUrl(url, url === GEMINI_NEW)) throw new Error('Surface Gemini hors de l’espace de travail autorisé');
  await dom(wc, 'inspect', url);
}

async function manageGeminiDraft(wc, { action, url, text }) {
  const current = wc.getURL();
  if (!geminiChatUrl(current, current === GEMINI_NEW) || (url && url !== current))
    throw new Error('Surface Gemini hors de l’espace de travail autorisé ou modifiée');
  if (action === 'inspect') return dom(wc, 'draft-inspect', current);
  if (action === 'model-status') return dom(wc, 'model-status', current);
  if (action === 'model-options') {
    await dom(wc,'model-menu',current);
    await new Promise(resolve=>setTimeout(resolve,300));
    return dom(wc,'model-options',current);
  }
  if (action !== 'clear' || typeof text !== 'string' || !text || url !== current)
    throw new Error('Effacement Gemini non confirmé');
  const result = await dom(wc, 'draft-clear', current, text);
  const after = await dom(wc, 'draft-inspect', current);
  if (!result.cleared || after.text.trim() || wc.getURL() !== current) throw new Error('Effacement Gemini non vérifié');
  return result;
}

async function sendGemini(wc, { url, text, newChat, model }, progress, checkWorkspace, timing = {}) {
  const { settle = 1000, poll = 500, stable = 2000, wait = 180000, fillSettle = 800 } = timing;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const prompt = text.replace(/\r\n?/g, '\n').trim();
  let phase = 'loading', attempted = false, navigatedAway = false, chat = newChat ? null : url, recordError;
  const allows = target => target === (chat ?? url) || (attempted && !chat && Boolean(geminiChatUrl(target)));
  const noteNavigation = target => {
    if (navigatedAway) return;
    if (!allows(target)) navigatedAway = true;
    else if (attempted && !chat && geminiChatUrl(target)) {
      chat = target;
      try { progress(undefined, { url: chat }); }
      catch (error) { recordError = error; }
    }
  };
  const guard = (event, legacyUrl) => {
    if (!allows(event.url ?? legacyUrl)) {
      navigatedAway = true;
      event.preventDefault();
    }
  };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', (event, target, _inPlace, isMainFrame) => {
    if (event.isMainFrame ?? isMainFrame ?? true) guard(event, target);
  });
  wc.on('did-navigate', (_event, target) => noteNavigation(target));
  wc.on('did-navigate-in-page', (_event, target, isMainFrame) => {
    if (isMainFrame) noteNavigation(target);
  });
  const verifyUrl = () => {
    noteNavigation(wc.getURL());
    if (navigatedAway) throw new Error('La destination Gemini a changé');
    if (recordError) throw recordError;
  };
  try {
    if (!geminiChatUrl(url, newChat) || !prompt) throw new Error('Requête Gemini invalide');
    progress(phase);
    try { await bounded(wc.loadURL(url), 30000, 'Chargement Gemini expiré'); }
    catch { throw new Error('Chargement de la destination Gemini interrompu'); }
    await pause(settle);
    verifyUrl();
    phase = 'preflight';
    await dom(wc, 'inspect', url);
    if(model){
      const mode=await dom(wc,'model-status',url);
      if(mode.model!==model){
        await dom(wc,'model-menu',url);
        await pause(fillSettle);
        await dom(wc,'model-select',url,model);
        await pause(fillSettle);
      }
      const selected=await dom(wc,'model-status',url);
      if(selected.model!==model || selected.expanded!=='false')throw Object.assign(new Error('Modèle Gemini demandé non confirmé'),{code:'model_unconfirmed'});
    }
    await checkWorkspace();
    verifyUrl();
    phase = 'fill';
    await dom(wc, 'fill', url, prompt);
    await pause(fillSettle); // rendu différé du bouton, sans clic ni retry
    await checkWorkspace();
    verifyUrl();
    if(model){
      const selected=await dom(wc,'model-status',url);
      if(selected.model!==model || selected.expanded!=='false')throw Object.assign(new Error('Modèle Gemini modifié avant envoi'),{code:'model_unconfirmed'});
    }
    phase = 'submit';
    progress('sending');
    attempted = true;
    try { await dom(wc, 'submit', url, prompt); }
    catch (error) {
      if (error.refused && !(newChat && chat)) attempted = false;
      throw error;
    }
    phase = 'waiting';
    progress(phase);
    const deadline = Date.now() + wait;
    let previous = '', stableSince = 0, lastObservation, confirmedNewTurn = false;
    let imageCount = 0, imageSince = 0;
    while (Date.now() < deadline) {
      verifyUrl();
      const state = await dom(wc, 'observe', chat ?? url, prompt);
      lastObservation=state.observation;
      verifyUrl();
      const confirmedNew = Boolean(newChat && chat && geminiChatUrl(chat) &&
        state.url === chat && state.confirmed && state.observation?.exactQuery &&
        state.observation.composerCleared);
      if (confirmedNew && !confirmedNewTurn) {
        confirmedNewTurn = true;
        progress('waiting_confirmed');
      }
      const observation = state.observation;
      const count = confirmedNew && !state.text && observation.added === 2 &&
        observation.responseComplete && !observation.busy ? observation.imageCount : 0;
      if (count > 0 && count === imageCount && Date.now() - imageSince >= stable) {
        // Observation only: no URL, bytes or file. Never return a successful text or asset.
        throw Object.assign(new Error('Envoi Gemini confirmé ; image visible, fichier non récupéré'),
          { responseObservation: 'image_visible_not_retrieved' });
      }
      if (count !== imageCount) { imageCount = count; imageSince = Date.now(); }
      if (state.confirmed && chat && state.url === chat) {
        if (state.text && state.text === previous && Date.now() - stableSince >= stable) {
          return { text: state.text.slice(0, 60000), url: chat };
        }
      }
      const sample = state.confirmed && state.url === chat ? state.text : '';
      if (sample !== previous) {
        previous = sample;
        stableSince = Date.now();
      }
      await pause(poll);
    }
    throw new Error('Délai Gemini expiré avant confirmation ; observation='+JSON.stringify(lastObservation??{}));
  } catch (error) {
    error.phase = phase;
    error.submission = attempted ? 'attempted' : 'not_attempted';
    if (attempted) {
      error.code = 'uncertain';
      error.message += ' ; vérifier le chat avant tout nouvel envoi';
    }
    throw error;
  }
}

async function recoverGemini(wc, { url, text }, { wait = 30000, settle = 1400 } = {}) {
  if (url !== GEMINI_NEW && !geminiChatUrl(url)) throw new Error('Destination Gemini invalide');
  const prompt = text.replace(/\r\n?/g, '\n').trim();
  const deadline = Date.now() + wait;
  let expected, changed = false;
  const note = target => { if (target !== expected) changed = true; };
  const guard = (event, legacyUrl) => {
    note(event.url ?? legacyUrl);
    if (changed) event.preventDefault();
  };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', (event, target, _inPlace, isMainFrame) => {
    if (event.isMainFrame ?? isMainFrame ?? true) guard(event, target);
  });
  wc.on('did-navigate', (_event, target) => note(target));
  wc.on('did-navigate-in-page', (_event, target, isMainFrame) => { if (isMainFrame) note(target); });
  const timeout = 'Délai de récupération Gemini expiré';
  async function read(target, action) {
    expected = target;
    const verify = () => {
      if (changed || wc.getURL() !== target) throw new Error('Destination Gemini non confirmée');
    };
    await bounded((async () => {
      try { await wc.loadURL(target); }
      catch { throw new Error('Chargement Gemini interrompu'); }
      verify();
      await new Promise(resolve => setTimeout(resolve, settle));
    })(), Math.max(0, deadline - Date.now()), timeout);
    verify();
    const result = await bounded(dom(wc, action, target, action === 'recover-read' ? prompt : ''),
      Math.max(0, deadline - Date.now()), timeout);
    verify();
    return result;
  }
  const urls = url === GEMINI_NEW ? (await read(url, 'recover-links')).urls : [url];
  if (!Array.isArray(urls) || urls.length > 6 || !urls.every(target => geminiChatUrl(target))) {
    throw new Error('Candidats Gemini non confirmés');
  }
  let answer;
  const diagnostics=[];
  for (const target of urls) {
    const result = await read(target, 'recover-read');
    if (!result.matched) { if(result.diagnostic)diagnostics.push(result.diagnostic);continue; }
    if (answer !== undefined) throw new Error('Récupération Gemini ambiguë');
    answer = result.text;
  }
  if (!answer) throw new Error('Réponse Gemini introuvable ; candidats='+urls.length+' ; diagnostics='+JSON.stringify(diagnostics));
  return answer;
}

module.exports = { GEMINI_ACCOUNT, GEMINI_NEW, geminiChatUrl, inspectGemini, sendGemini, recoverGemini, manageGeminiDraft };
