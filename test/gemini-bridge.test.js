const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GEMINI_NEW, geminiChatUrl, inspectGemini, sendGemini, recoverGemini, manageGeminiDraft } = require('../src/gemini-bridge-adapter');
const { createLocalBridge } = require('../src/local-bridge');

const chat = GEMINI_NEW + '/fixture_123';
const prompt = 'Message fictif';
const request = { account: 'gemini-1', url: GEMINI_NEW, newChat: true, text: prompt, model:'Pro' };
const timing = { settle: 0, poll: 1, stable: 0, wait: 50, fillSettle: 0 };
const send = (wc, progress = () => {}, check = async () => {}) => sendGemini(wc, request, progress, check, timing);

function node(localName, text = '') {
  return { localName, isConnected: true, innerText: text, getClientRects: () => [1],
    querySelectorAll: () => [], querySelector: () => null, getAttribute: () => null, hasAttribute: () => false };
}

function fixture({ draft = '', busy = false, guest = false, existing = false, outcome = 'success', hiddenSend = false, actualFrenchLabel = false, pages, links = [], offeredModels = [], wrappedQuery=false } = {}) {
  const wc = new EventEmitter();
  const location = { href: existing ? chat : GEMINI_NEW };
  const input = node('div', draft), area = node('input-area'), button = node('button');
  function pair(query, reply) {
    const user = node('user-query'), answer = node('model-response');
    user.querySelectorAll = () => {const wrapper=node('div',wrappedQuery?'Interface avant '+query+' Interface après':query);if(wrappedQuery) wrapper.querySelectorAll=sel=>sel==='p.query-text-line'?query.split('\n').map(line=>node('p',line)):[];return [wrapper];};
    const message=node('message-content',reply);
    if(outcome.startsWith('image-')) message.querySelectorAll=s=>s==='img'?[{...node('img'),complete:true,naturalWidth:768,naturalHeight:512}]:[];
    answer.querySelectorAll = selector => selector === 'message-content' ? [message] : [node('button')];
    return [user, answer];
  }
  const turns = existing ? pair(prompt, 'Ancienne réponse') : [];
  let clicks = 0, fills = 0, modelName='Pro', menuOpen=false;
  const picker={...node('button'),get innerText(){return modelName;},getAttribute:k=>k==='aria-expanded'?String(menuOpen):null,click:()=>{menuOpen=!menuOpen;}};
  input.closest = () => area;
  input.focus = () => {};
  area.querySelectorAll = selector => selector.startsWith('button.send-button') && (!hiddenSend || !!input.innerText) && (!actualFrenchLabel || selector.includes('button[aria-label=\"Envoyer un message\"]')) ? [button] : [];
  const document = {
    querySelectorAll(selector) {
      if (selector.startsWith('a[href')) return guest ? [] : [node('a')];
      if (selector.startsWith('button.stop-button')) return busy ? [node('button')] : [];
      if (selector.startsWith('rich-textarea')) return [input];
      if (selector === 'button, [role="button"], [role="combobox"]') return [picker,node('button','private chat content')];
      if (selector.startsWith('button, [role="menuitem"]')) return menuOpen?offeredModels.map(model=>({...node('button',model),closest:()=>true,getAttribute:k=>k==='role'?'menuitem':null,click:()=>{modelName=model;menuOpen=false;}})):[];
      if (selector.startsWith('chat-history')) return links.map(([href, title]) => ({ ...node('a', title), href }));
      if (selector === 'user-query, model-response') return turns;
      throw new Error('Sélecteur inattendu ' + selector);
    },
    createRange(){return {selectNodeContents(){}};},
    execCommand(op, _show, text) { fills++; input.innerText = op==='delete'?'':text; return true; }
  };
  function navigate(url) {
    const event = { url, preventDefault() { this.blocked = true; } };
    wc.emit('will-navigate', event);
    if (!event.blocked) {
      location.href = url;
      wc.emit('did-navigate-in-page', {}, url, true);
    }
    return event.blocked === true;
  }
  button.click = () => {
    clicks++;
    if (outcome === 'lost-ack') throw new Error('Résultat du clic perdu');
    if (outcome === 'silent') return;
    if (outcome === 'redirect') { assert(navigate(chat + '?authuser=1')); return; }
    turns.push(...pair(['mismatch','image-wrong'].includes(outcome) ? 'Autre texte' : input.innerText, outcome.startsWith('image-')?'':'Réponse fictive'));
    input.innerText = '';
    if (outcome === 'duplicate-turn') turns.push(node('user-query'));
    navigate(chat);
  };
  const world = vm.createContext({ window: {getSelection:()=>({removeAllRanges(){},addRange(){}})}, location, document, getComputedStyle: () => ({ visibility: 'visible' }) });
  wc.getURL = () => location.href;
  const loaded = [];
  wc.loadURL = async url => {
    loaded.push(url);
    if (pages) turns.splice(0, turns.length, ...(pages.has(url) ? pair(...pages.get(url)) : []));
    location.href = url;
    wc.emit('did-navigate', {}, url);
  };
  wc.executeJavaScriptInIsolatedWorld = async (_id, [{ code }]) => vm.runInContext(code, world);
  const replaceTurn = (query, duplicate = false) => {
    turns.splice(existing ? 2 : 0, 2, ...pair(query, 'Réponse fictive'));
    if (duplicate) turns.push(...pair(query, 'Autre réponse'));
  };
  return { wc, input, navigate, loaded, replaceTurn, get clicks() { return clicks; }, get fills() { return fills; } };
}

test('Gemini accepte uniquement les URL exactes et le mode demandé', () => {
  assert.equal(geminiChatUrl(GEMINI_NEW, true), GEMINI_NEW);
  assert.equal(geminiChatUrl(chat), chat);
  for (const bad of [GEMINI_NEW, chat + '/', chat + '?', chat + '#', chat + '\n', chat + '?authuser=0',
    chat.replace('.com', '.com.evil.test'), chat.replace('gemini.', 'user@gemini.'),
    chat.replace('https:', 'http:'), chat.replace('.com/', '.com:443/'), chat + '%2fhidden',
    GEMINI_NEW + '/u/0', GEMINI_NEW + '/../app/fixture_123']) assert.equal(geminiChatUrl(bad), null, bad);
  assert.equal(geminiChatUrl(chat, true), null);
});

test('le précontrôle reste en lecture seule et refuse brouillon, génération ou session inconnue', async () => {
  for (const options of [{ draft: prompt }, { busy: true }, { guest: true }]) {
    const page = fixture(options);
    await assert.rejects(inspectGemini(page.wc), /Brouillon|Génération|authentifiée/);
    await assert.rejects(send(page.wc), { submission: 'not_attempted' });
    assert.equal(page.clicks, 0);
    assert.equal(page.fills, 0);
    assert.equal(page.input.innerText, options.draft || '');
  }
});

test('une modification juste avant le clic interrompt l’envoi', async () => {
  const page = fixture();
  let checks = 0;
  await assert.rejects(send(page.wc, () => {}, async () => {
    if (++checks === 2) page.input.innerText = 'Brouillon apparu';
  }), { code: 'composer_text_mismatch', submission: 'not_attempted' });
  assert.equal(page.clicks, 0);
  assert.equal(page.fills, 1);
});

test('capture uniquement un nouveau tour confirmé sur sa destination finale', async () => {
  const page = fixture();
  const recorded = [];
  const result = await send(page.wc, (_phase, details) => { if (details) recorded.push(details.url); });
  assert.deepEqual(result, { text: 'Réponse fictive', url: chat });
  assert.deepEqual(recorded, [chat]);
  assert.equal(page.clicks, 1);
  const existing = fixture({ existing: true });
  assert.deepEqual(await sendGemini(existing.wc, { ...request, url: chat, newChat: false }, () => {}, async () => {}, timing),
    { text: 'Réponse fictive', url: chat });
  assert.equal(existing.clicks, 1);
});

test('un clic ambigu, un tour concurrent ou une redirection interdite ne sont jamais rejoués', async () => {
  for (const outcome of ['lost-ack', 'silent', 'mismatch', 'duplicate-turn', 'redirect']) {
    const page = fixture({ outcome });
    await assert.rejects(send(page.wc), { code: 'uncertain', submission: 'attempted' });
    assert.equal(page.clicks, 1, outcome);
  }
});

test('le remplacement du tour exige le même nouveau chat et une paire unique avec le texte exact', async () => {
  for (const [query, duplicate, existing, accepted] of [
    [prompt, false, false, true], ['Autre texte', false, false, false],
    [prompt, true, false, false], [prompt, false, true, false]
  ]) {
    const page = fixture({ existing });
    const run = page.wc.executeJavaScriptInIsolatedWorld;
    let observed = 0;
    const recorded = [];
    let beforeFirstObservation;
    page.wc.executeJavaScriptInIsolatedWorld = async (...args) => {
      if (args[1][0].code.includes('})("observe",')) {
        if (++observed === 1) beforeFirstObservation = [...recorded];
        if (observed === 2) page.replaceTurn(query, duplicate);
      }
      return run(...args);
    };
    const result = sendGemini(page.wc, existing ? { ...request, url: chat, newChat: false } : request,
      (_phase, details) => { if (details) recorded.push(details.url); }, async () => {}, timing);
    if (accepted) assert.deepEqual(await result, { text: 'Réponse fictive', url: chat });
    else await assert.rejects(result, { code: 'uncertain', submission: 'attempted' });
    assert.equal(page.clicks, 1);
    assert.equal(observed, 2);
    if (!existing) assert.deepEqual(beforeFirstObservation, [chat]);
  }
});

test('la récupération cible le lien connu ou six liens récents, avec une correspondance exacte unique', async () => {
  const other = GEMINI_NEW + '/other', ignored = GEMINI_NEW + '/ignored';
  const pages = new Map([[chat, [prompt, 'Réponse fictive']], [other, ['Autre texte', 'Confidentiel']], [ignored, ['Encore autre chose', 'Ne pas exporter']]]);
  const links = [[chat, 'Mission de modélisation'], [other, 'Autre conversation'], [ignored, 'Archives'], [chat + '?x', 'Test Drive']];
  const read = (page, url) => recoverGemini(page.wc, { url, text: prompt }, { settle: 0 });
  const known = fixture({ pages, links });
  assert.equal(await read(known, chat), 'Réponse fictive');
  assert.deepEqual(known.loaded, [chat]);
  const fallback = fixture({ pages, links });
  assert.equal(await read(fallback, GEMINI_NEW), 'Réponse fictive');
  assert.deepEqual(fallback.loaded, [GEMINI_NEW, chat, other, ignored]);
  assert.equal(fallback.clicks + fallback.fills, 0);
  await assert.rejects(read(fixture({ pages, guest: true }), chat), { code: 'auth_unconfirmed' });
  const duplicate = fixture({ pages });
  const load = duplicate.wc.loadURL;
  duplicate.wc.loadURL = async url => { await load(url); duplicate.replaceTurn(prompt, true); };
  await assert.rejects(read(duplicate, chat), { code: 'ambiguous_turn' });
  await assert.rejects(read(fixture({ pages, links }), other), /introuvable/);
  pages.set(other, [prompt, 'Autre réponse']);
  await assert.rejects(read(fixture({ pages, links }), GEMINI_NEW), /ambiguë/);
  pages.set(other, ['Autre texte', 'Confidentiel']);
  const extra=GEMINI_NEW+'/four'; pages.set(extra,['Quatrième texte','Autre réponse']);
  const overflow = fixture({ pages, links: [...links, [extra, 'Other']] });
  assert.equal(await read(overflow, GEMINI_NEW), 'Réponse fictive');
  assert.deepEqual(overflow.loaded, [GEMINI_NEW, chat, other, ignored, extra]);
  assert.equal(overflow.clicks + overflow.fills, 0);
});

test('recover-gemini vérifie le journal historique et le hash du message via le socket, en lecture seule', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-recover-'));
  const file = path.join(directory, 'jobs.json');
  const { createHash } = require('node:crypto');
  const hash = payload => createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const original = { account: request.account, url: GEMINI_NEW, text: prompt, newChat: true };
  const job = { id: 'existing-id', account: request.account, hash: hash(original), url: chat, status: 'uncertain', submission: 'attempted' };
  fs.writeFileSync(file, JSON.stringify([job,
    { ...job, id: 'no-attempt', submission: 'not_attempted' },
    { ...job, id: 'no-confirmed-attempt', submission: undefined },
    { ...job, id: 'done', status: 'done' },
    { ...job, id: 'old-chat', hash: hash({ ...original, url: chat, newChat: false }) },
    { ...job, id: 'invalid-url', url: chat + '?extra' }, { ...job,id:'unknown-chat',url:GEMINI_NEW }
  ]));
  let calls = 0;
  const bridge = createLocalBridge({ directory, enabled: [request.account],
    gemini: () => assert.fail('Envoi rejoué'),
    recoverGemini: async options => {
      calls++;
      assert.deepEqual(options, { url: chat, text: prompt });
      assert(bridge.isBusy(request.account));
      return 'Réponse fictive';
    }
  });
  t.after(() => { bridge.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  await bridge.listen();
  const before = fs.readFileSync(file, 'utf8');
  const recover = { op: 'recover-gemini', id: job.id, account: request.account, text: prompt };
  await assert.rejects(bridge.dispatch({...recover,chat:GEMINI_NEW+'/other'}),{code:'unexpected_url'});
  await assert.rejects(bridge.dispatch({...recover,id:'unknown-chat',chat:'https://example.com/'}),{code:'unexpected_url'});
  for (const change of [{ text: prompt + ' ' }, { account: 'gemini-2' }, ...[
    'other-id', 'no-attempt', 'no-confirmed-attempt', 'done', 'old-chat', 'invalid-url'
  ].map(id => ({ id }))]) await assert.rejects(bridge.dispatch({ ...recover, ...change }));
  assert.equal(calls, 0);
  const viaCli = await promisify(execFile)(process.execPath, ['-e',
    'require("./scripts/deck-bridge.cjs").request(JSON.parse(process.argv[1])).then(console.log, error => { console.error(error.message); process.exitCode = 1; })',
    JSON.stringify(recover)], { cwd: path.join(__dirname, '..'), env: { ...process.env, DECK_BRIDGE_SOCKET: bridge.socketPath } });
  assert.equal(viaCli.stdout.trim(), 'Réponse fictive');
  assert.equal(calls, 1);
  assert.equal(await bridge.dispatch({...recover,id:'unknown-chat',chat}),'Réponse fictive');
  assert.equal(calls,2);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('le CLI choisit Gemini et le pont verrouille, journalise et déduplique sans accès externe', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-bridge-'));
  let release, calls = 0;
  const options = { directory, enabled: ['gemini-1'], accounts: () => [{ id: 'gemini-1' }],
    execute: () => assert.fail('Adaptateur Claude appelé'), transfer: () => assert.fail('Transfert appelé'),
    gemini: async req => { assert.deepEqual(req, request); calls++; await new Promise(resolve => { release = resolve; });
      throw Object.assign(new Error('Confirmation absente'), { code: 'uncertain' }); } };
  const bridge = createLocalBridge(options);
  t.after(() => { bridge.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  await bridge.listen();
  const viaCli = await promisify(execFile)(process.execPath, [path.join(__dirname, '../scripts/deck-bridge.cjs'),
    'send', '--new', '--account', 'gemini-1', '--model', 'Pro', '--text', prompt, '--id', 'test-1'],
  { env: { ...process.env, DECK_BRIDGE_SOCKET: bridge.socketPath } });
  assert.equal(JSON.parse(viaCli.stdout).url, GEMINI_NEW);
  const job = { op: 'send', id: 'test-1', ...request };
  assert.equal(bridge.dispatch(job).id, 'test-1');
  assert.throws(() => bridge.dispatch({ ...job, id: 'test-2' }), { code: 'busy' });
  assert.throws(() => bridge.dispatch({ ...job, text: 'Différent' }), /autre message/);
  assert.throws(() => bridge.dispatch({ ...job, account: 'gemini-2' }), /activé/);
  assert.throws(() => bridge.dispatch({ ...job, url: chat + '?x', newChat: false }), /invalide/);
  for (const op of ['read', 'download']) assert.throws(() => bridge.dispatch({ ...job, op }), /indisponibles/);
  assert.deepEqual(bridge.dispatch({ op: 'status' }).providers.gemini.capabilities, ['send']);
  assert.equal(calls, 1);
  release();
  await new Promise(resolve => setImmediate(resolve));
  const restarted = createLocalBridge({ ...options, gemini: () => assert.fail('Envoi rejoué') });
  t.after(() => restarted.close());
  assert.equal(restarted.dispatch(job).status, 'uncertain');
  assert(!fs.readFileSync(path.join(directory, 'jobs.json'), 'utf8').includes(prompt));
});

test('Gemini est désactivé par défaut et le journal refuse une destination finale différente', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-final-'));
  const send = { ...request, op: 'send', url: chat, newChat: false, id: 'existing' };
  const options = { directory, accounts: () => [], gemini: async (_req, progress) => {
    progress('waiting', { url: chat + '?tracking=1' });
    return { text: 'À écarter', url: GEMINI_NEW + '/another' };
  } };
  const disabled = createLocalBridge(options);
  assert.equal(disabled.dispatch({ op: 'status' }).providers.gemini.enabled, false);
  assert.throws(() => disabled.dispatch(send), /activé/);
  disabled.close();
  const enabled = createLocalBridge({ ...options, enabled: ['gemini-1'] });
  t.after(() => { enabled.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const job = enabled.dispatch(send);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(job.status, 'uncertain');
  assert.equal(job.url, chat);
  assert.equal(job.response, undefined);
});

// Gemini may hide the Send button until text exists. Never click an unrecognized or duplicate control.
test('la saisie peut précéder le bouton Envoyer, qui reste unique et vérifié avant clic', async () => {
 const page=fixture({hiddenSend:true});
 await inspectGemini(page.wc);
 const result=await send(page.wc);
 assert.equal(page.clicks,1);assert.equal(result.text,'Réponse fictive');
});

 test('Gemini accepte le libellé français exact observé « Envoyer un message »', async () => {
 const page = fixture({ actualFrenchLabel: true, hiddenSend: true });
 const result = await send(page.wc);
 assert.equal(result.text, 'Réponse fictive');
 assert.equal(page.clicks, 1);
 });

test('draft management inspects without mutation and only clears the exact approved text',async()=>{
  const page=fixture({draft:'Texte temporaire'});
  const before=await manageGeminiDraft(page.wc,{action:'inspect'});
  assert.equal(before.text,'Texte temporaire');assert.equal(page.fills,0);
  await assert.rejects(manageGeminiDraft(page.wc,{action:'clear',url:before.url,text:'Autre'}),{code:'draft_changed'});
  assert.equal(page.input.innerText,'Texte temporaire');
  assert.equal((await manageGeminiDraft(page.wc,{action:'clear',...before})).cleared,true);
  assert.equal(page.input.innerText,'');assert.equal(page.clicks,0);
  await assert.rejects(manageGeminiDraft(fixture({draft:prompt,busy:true}).wc,{action:'inspect'}),{code:'busy'});
  await assert.rejects(manageGeminiDraft(fixture({draft:prompt,guest:true}).wc,{action:'inspect'}),{code:'auth_unconfirmed'});
});
test('draft command requires exact hash and privately backs up original text; no send',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'gemini-draft-'));
  let current='Texte de travail';let clears=0;
  const bridge=createLocalBridge({directory,enabled:['gemini-1'],accounts:()=>[],search:()=>[],execute:()=>assert.fail('send interdit'),
    manageGeminiDraft:async({action,url,text})=>action==='inspect'?{url:GEMINI_NEW,text:current}:(assert.equal(text,current),assert.equal(url,GEMINI_NEW),clears++,current='',{cleared:true})});
  t.after(()=>{bridge.close();fs.rmSync(directory,{recursive:true,force:true});});
  const inspect={op:'gemini-draft-inspect',account:'gemini-1'};
  const clear={op:'gemini-draft-clear',account:'gemini-1'};
  const before=await bridge.dispatch(inspect);
  await assert.rejects(bridge.dispatch({...clear,sha256:'bad'}),{code:'draft_changed'});
  current='Brouillon différent';
  await assert.rejects(bridge.dispatch({...clear,sha256:before.sha256}),{code:'draft_changed'});
  current=before.text;assert.equal(clears,0);
  const result=await bridge.dispatch({...clear,sha256:before.sha256});
  assert.equal(result.cleared,true);assert.equal(clears,1);
  const file=path.join(directory,'draft-backups',result.backup);
  assert.equal(fs.statSync(file).mode&0o777,0o600);
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).text,before.text);
  await assert.rejects(bridge.dispatch({...clear,sha256:before.sha256}),{code:'draft_changed'});
});

test('le statut du modèle est en lecture seule et ne divulgue pas les textes non pertinents', async () => {
  const page=fixture();
  const result=await manageGeminiDraft(page.wc,{action:'model-status'});
  assert.equal(result.authenticated,true);
  assert.equal(result.model,'Pro');
  assert.equal(result.expanded,'false');
  assert.equal(page.clicks+page.fills,0);
  await assert.rejects(manageGeminiDraft(fixture({guest:true}).wc,{action:'model-status'}),{code:'auth_unconfirmed'});
});

test('un modèle non confirmé ne déclenche aucun clic d’envoi ni saisie',async()=>{
 const page=fixture();
 await assert.rejects(sendGemini(page.wc,{...request,model:'Neon'},()=>{},async()=>{},timing),{submission:'not_attempted'});
 assert.equal(page.clicks+page.fills,0);
});

test('le modèle demandé est choisi puis confirmé avant le seul clic de soumission',async()=>{
 const page=fixture({offeredModels:['Neon','Helium']});
 const result=await sendGemini(page.wc,{...request,model:'Neon'},()=>{},async()=>{},timing);
 assert.equal(result.text,'Réponse fictive');
 assert.equal(page.clicks,1);
 assert.equal(page.fills,1);
 assert.equal((await manageGeminiDraft(page.wc,{action:'model-status'})).model,'Neon');
});

test('la requête exacte est extraite des paragraphes Gemini et non des contrôles du wrapper',async()=>{
 const page=fixture({wrappedQuery:true});
 assert.equal((await send(page.wc)).text,'Réponse fictive');
 assert.equal(page.clicks,1);
 const mismatch=fixture({wrappedQuery:true,outcome:'mismatch'});
 await assert.rejects(send(mismatch.wc),{submission:'attempted',code:'uncertain'});
 assert.equal(mismatch.clicks,1);
 const pages=new Map([[chat,[prompt,'Réponse exacte']]]);
 assert.equal(await recoverGemini(fixture({wrappedQuery:true,pages}).wc,{url:chat,text:prompt},{settle:0}),'Réponse exacte');
});

test('image seule : un envoi prouvé, aucun fichier livré, jamais de rejeu', async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-study-image-'));
  const page=fixture({outcome:'image-ok'});
  const opts={directory,enabled:[request.account],accounts:()=>[],gemini:(req,progress)=>sendGemini(page.wc,req,progress,async()=>{},timing)};
  const b=createLocalBridge(opts);t.after(()=>{b.close();fs.rmSync(directory,{recursive:true,force:true});});
  const job={op:'send',id:'only-image',...request};
  b.dispatch(job);for(let n=0;n<100;n++){if(b.dispatch({op:'job',id:job.id}).finishedAt)break;await new Promise(r=>setTimeout(r,5));}
  const out=b.dispatch({op:'job',id:job.id});
  assert.equal(out.url,chat);assert.equal(out.status,'uncertain');assert.equal(out.confirmation,'matched_user_turn');
  assert.equal(out.responseObservation,'image_visible_not_retrieved');assert.equal(out.submission,'attempted');
  assert.equal(out.response,undefined);assert.equal(out.result,undefined);assert.equal(out.artifacts,undefined);
  assert.equal(b.dispatch(job).id,job.id);assert.equal(page.clicks,1);
  const reopened=createLocalBridge({...opts,gemini:()=>assert.fail('replayed')});
  try {const saved=reopened.dispatch(job);assert.equal(saved.confirmation,'matched_user_turn');
    assert.equal(saved.responseObservation,'image_visible_not_retrieved');assert.equal(saved.status,'uncertain');
  } finally {reopened.close();}
});
test('image sous un autre prompt : aucune confirmation, aucun fichier',async()=>{
  const page=fixture({outcome:'image-wrong'}),phases=[];
  await assert.rejects(send(page.wc,p=>phases.push(p)),e=>e.code==='uncertain'&&!e.responseObservation);
  assert(!phases.includes('waiting_confirmed'));assert.equal(page.clicks,1);
});
test('diagnostic avant clic sans extrait de brouillon ni prompt',async()=>{
  for(const enriched of [true,false]){
    const page=fixture();let checks=0;
    await assert.rejects(send(page.wc,()=>{},async()=>{
      if(++checks===2){page.input.innerText='SECRET';if(enriched)page.input.querySelector=()=>node('img');}
    }),e=>e.submission==='not_attempted'&&e.code===(enriched?'composer_enriched':'composer_text_mismatch')&&
       !e.message.includes('SECRET')&&!e.message.includes(prompt)&&(enriched||e.message.includes('longueur=6/')));
    assert.equal(page.clicks,0);
  }
});

test('le journal Gemini ne peut marquer livré un résultat vide',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-study-empty-'));
  const b=createLocalBridge({directory,accounts:()=>[],enabled:[request.account],gemini:async()=>({url:chat,text:'  '})});
  t.after(()=>{b.close();fs.rmSync(directory,{recursive:true,force:true});});
  b.dispatch({op:'send',id:'empty',...request});await new Promise(r=>setImmediate(r));
  const out=b.dispatch({op:'job',id:'empty'});assert.equal(out.status,'uncertain');assert.equal(out.response,undefined);assert.equal(out.confirmation,undefined);
});
