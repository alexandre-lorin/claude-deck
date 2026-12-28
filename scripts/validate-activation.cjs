// Every HTTPS request is intercepted in temporary sessions. No real account is used.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {healthScript}=require('../src/claude-health');
const project = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-activation-'));
const targets = Object.fromEntries([1, 2, 3, 4, 5].map(i => ['claude-' + i, `https://claude.ai/chat/00000000-0000-0000-0000-00000000000${i}`]));
fs.writeFileSync(path.join(profile, 'activation.json'), JSON.stringify({ text: 'dis yo', targets }));
// Optional actual TipTap/ProseMirror editor, installed only in the temporary test tools.
const richEditor = process.env.DECK_TEST_RICH_EDITOR === '1';
const bundle = richEditor ? require('esbuild').buildSync({
  stdin: { contents: "import {Editor} from '@tiptap/core'; import StarterKit from '@tiptap/starter-kit'; window.makeEditor=element=>new Editor({element,extensions:[StarterKit],content:'<p></p>'});", resolveDir: path.dirname(require.resolve('@tiptap/core')) },
  bundle: true, write: false, format: 'iife', platform: 'browser', nodePaths: (process.env.NODE_PATH || '').split(path.delimiter)
}).outputFiles[0].text : '';
const fixture = `<!doctype html><html><head><meta charset="utf-8"><title>Test activation local</title>
<style>[contenteditable]{min-height:40px}</style></head><body><main><div id="history"><div data-testid="user-message">Message ancien</div><div data-testid="assistant-message">Réponse ancienne</div></div><div id="editor"><div class="ProseMirror" contenteditable="true" role="textbox"></div></div>
<button data-testid="chat-input-send" disabled>Envoyer</button></main>
<button aria-label="Ouvrir Stop activation">Stop activation</button>
<script src="/__deck-test-editor.js"></script><script>
const mode=__MODE__,account=__ACCOUNT__;
const root=document.querySelector('#editor'),button=document.querySelector('button');
let editor;
if(window.makeEditor){root.replaceChildren();editor=window.makeEditor(root);}
const input=root.querySelector('[contenteditable]');
// Real Claude keeps an enabled native send button inside a hidden toolbar.
if(account===1)button.style.visibility='hidden';
window.fixtureRead=()=>editor?editor.getText():input.textContent;
const write=text=>editor?editor.commands.setContent(text?'<p>'+text+'</p>':'<p></p>'):input.textContent=text;
const update=()=>button.disabled=!window.fixtureRead().trim()||(mode==='disabled'&&account===4);
window.fixtureWrite=text=>{write(text);update();};
if(editor)editor.on('update',update);else input.addEventListener('input',update);
if(mode==='limited'&&account===5){const alert=document.createElement('div');alert.role='alert';alert.textContent='5-hour limit reached - resets 4:30 PM';document.body.append(alert);}
if(mode==='draft'&&account===3)write('Brouillon fictif à préserver');
if(mode==='resume'&&account===1)write('dis yodis yo');
if(mode==='resume'&&account===2)write('dis yo');
if(mode==='late-draft'&&account===3)setTimeout(()=>{write('Brouillon fictif à préserver');update();},200);
// Account 4 exercises the label fallback; the other accounts use Claude's actual test id.
if(account===4){button.removeAttribute('data-testid');button.setAttribute('aria-label','Envoyer le message (Entrée)');}
update();
button.addEventListener('click',async()=>{
  button.disabled=true;const text=window.fixtureRead();
  await fetch('/__deck-test-submit',{method:'POST',body:JSON.stringify({text,path:location.pathname})});write('');
  if(mode==='silent'&&account===1)return; // A cleared composer alone must never confirm activation.
  if(mode==='reject'&&account===2){const alert=document.createElement('div');alert.role='alert';alert.textContent='Usage limit reached';document.body.append(alert);return;}
  const user=document.createElement('div');user.dataset.testid='user-message';user.textContent=text;document.querySelector('#history').append(user);
  setTimeout(()=>{const response=document.createElement('div');response.dataset.testid='assistant-message';response.textContent='yo';document.querySelector('#history').append(response);},150);
});
</script></body></html>`;
async function registerFixtures({ session }, { html, bundle }) {
      globalThis.deckTestSubmissions = []; globalThis.deckTestMode = 'normal';
      for (const id of ['chatgpt-1', 'gemini-1', 'perplexity-1']) {
        session.fromPartition('persist:claude-deck-v2-' + id).protocol.handle('https', () => new Response('<html><body>Service fictif</body></html>', {headers:{'Content-Type':'text/html'}}));
      }
      for (let i = 1; i <= 5; i++) {
        const ses = session.fromPartition(`persist:claude-deck-v2-claude-${i}`);
        await ses.protocol.handle('https', async request => {
          const pathname = new URL(request.url).pathname;
          if (pathname === '/__deck-test-editor.js') return new Response(bundle, { headers: { 'Content-Type': 'text/javascript' } });
          if (pathname === '/__deck-test-submit') {
            globalThis.deckTestSubmissions.push({ account: i, ...JSON.parse(await request.text()) });
            return new Response('ok');
          }
          if (globalThis.deckTestMode === 'redirect' && i === 2 && pathname.startsWith('/chat/')) return Response.redirect('https://claude.ai/login');
          return new Response(html.replace('__MODE__', JSON.stringify(globalThis.deckTestMode)).replace('__ACCOUNT__', String(i)), { headers: { 'Content-Type': 'text/html' } });
        });
      }
}

const bootstrap = path.join(profile, 'bootstrap.cjs');
fs.writeFileSync(bootstrap, `const {app,session}=require('electron'); app.setPath('userData',${JSON.stringify(profile)}); app.whenReady().then(async()=>{await (${registerFixtures.toString()})({session},${JSON.stringify({html:fixture,bundle})});require(${JSON.stringify(path.join(project,'src/main.js'))});});`);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  let app;
  try {
    app = await _electron.launch({ executablePath: path.join(project, 'node_modules/electron/dist/electron'), args: [bootstrap, '--user-data-dir=' + profile, '--ozone-platform=wayland'] });
    let win;
    for (let i = 0; i < 150; i++) { win = app.windows().find(w => w.url().startsWith('file:')); if (win) break; await pause(100); }
    assert(win, 'Shell window available');
    win.setDefaultTimeout(15000);
    await win.waitForSelector('.surface');
    await app.evaluate(async ({ webContents }) => {
      const views = [1, 2, 3, 4, 5].map(i => webContents.fromId(i));
      views.forEach(w => w.stop());
      await Promise.all(views.map(async (w, i) => {
        await w.loadURL('about:blank');
        await w.loadURL(`https://claude.ai/current-${i + 1}`);
      }));
    });
    await win.evaluate(() => window.deck.setLayout(2));
    const before = await app.evaluate(({ webContents }) => [1, 2, 3, 4, 5].map(i => webContents.fromId(i).getURL()));
    const observed = await app.evaluate(async({webContents}, script)=>{
      const wc=webContents.fromId(1);
      await wc.executeJavaScript(`(()=>{
        const quote=document.createElement('div');quote.role='alert';quote.textContent='Usage limit reached';document.querySelector('[data-testid="assistant-message"]').append(quote);
        const hidden=document.createElement('div');hidden.role='alert';hidden.style.display='none';hidden.textContent='Usage limit reached';document.body.append(hidden);
      })()`);
      const ignored=await wc.executeJavaScript(script);
      await wc.executeJavaScript(`document.querySelector('#editor').insertAdjacentHTML('afterbegin','<div id="quota-test-notice">Vous avez utilisé 75 % de votre limite hebdomadaire.</div>')`);
      const warning=await wc.executeJavaScript(script);
      await wc.executeJavaScript(`document.querySelector('#quota-test-notice').remove()`);
      return {ignored,warning};
    },healthScript);
    assert.equal(observed.ignored.level,'unknown');assert.equal(observed.warning.level,'warning');
    await app.evaluate(async({webContents})=>webContents.fromId(5).executeJavaScript(`(()=>{const n=document.createElement('div');n.id='quota-test';n.role='alert';n.textContent='Limite de 5 heures atteinte — réinitialisation à 11:30';document.body.append(n)})()`));
    await win.locator('.surface[data-surface-id="claude-5"].quota-limited').waitFor();
    await app.evaluate(async({webContents})=>webContents.fromId(5).executeJavaScript(`document.querySelector('#quota-test').textContent='Approaching 5-hour limit'`));
    await win.locator('.surface[data-surface-id="claude-5"].quota-warning').waitFor();
    await app.evaluate(async({webContents})=>webContents.fromId(5).executeJavaScript(`document.querySelector('#quota-test').remove()`));
    console.log('OK : surveillance passive du compte masqué, avertissement orange, citations et alertes cachées ignorées.');

    const checkSent = async excluded => {
      const sent = await app.evaluate(() => globalThis.deckTestSubmissions);
      assert.equal(sent.length, 5 - excluded.length);
      for (let i = 1; i <= 5; i++) {
        const one = sent.filter(s => s.account === i);
        if (excluded.includes(i)) { assert.equal(one.length, 0); continue; }
        assert.equal(one.length, 1); assert.equal(one[0].text, 'dis yo'); assert.equal(one[0].path, new URL(targets['claude-' + i]).pathname);
      }
    };
    const run = async mode => {
      await app.evaluate((_, mode) => { globalThis.deckTestMode = mode; globalThis.deckTestSubmissions = []; }, mode);
      await win.evaluate(() => window.deck.activateAccounts());
      return win.evaluate(() => window.deck.activationStatus());
    };
    await win.evaluate(() => Promise.all([window.deck.activateAccounts(), window.deck.activateAccounts()]));
    let status = await win.evaluate(() => window.deck.activationStatus());
    assert(status.results.every(r => r.status === 'confirmed'), JSON.stringify(status.results));
    await checkSent([]);
    assert.deepEqual(await app.evaluate(({ webContents }) => [1, 2, 3, 4, 5].map(i => webContents.fromId(i).getURL())), before);
    console.log('OK : 5 envois exacts, partitions isolées, comptes masqués, double clic neutralisé, vues affichées conservées.');
    status = await run('resume');
    assert(status.results.every(r => r.status === 'confirmed'), JSON.stringify(status.results));
    await checkSent([]);
    console.log('OK : reprise de dis yo et réduction de dis yodis yo à un seul message.');
    for (const mode of ['draft', 'late-draft']) {
      status = await run(mode);
      assert.match(status.results.find(r => r.id === 'claude-3').error, /brouillon/i);
      await checkSent([3]);
      const draft = await app.evaluate(async ({ webContents }, url) => {
        const wc = webContents.getAllWebContents().find(w => w.getURL() === url);
        return wc.executeJavaScript('window.fixtureRead()');
      }, targets['claude-3']);
      assert.equal(draft, 'Brouillon fictif à préserver');
    }
    console.log('OK : brouillon personnel et restauration tardive préservés sans envoi.');
    status = await run('disabled');
    assert.match(status.results.find(r => r.id === 'claude-4').error, /désactivé/);
    await checkSent([4]);
    status = await run('redirect');
    assert.match(status.results.find(r => r.id === 'claude-2').error, /connexion/);
    await checkSent([2]);
    console.log('OK : bouton désactivé et connexion manquante identifiés sans envoi pour le compte concerné.');
    status = await run('limited');
    assert.equal(status.results.find(r=>r.id==='claude-5').status,'limited');
    await checkSent([5]);
    await win.locator('.surface[data-surface-id="claude-5"].quota-limited').waitFor();
    assert.match(await win.locator('.surface[data-surface-id="claude-5"]').innerText(),/Limite atteinte/);
    await win.evaluate(()=>window.deck.assignSurface(0,'claude-5'));
    await win.locator('.pane-frame.quota-limited .quota-badge.limited').waitFor();
    assert.match(await win.locator('#quotaSummary').innerText(),/1 compte/);
    const badge = await win.locator('.pane-frame.quota-limited .quota-badge.limited').boundingBox();
    assert(badge.width>100, 'Limit badge text must be visible in the pane header');
    await win.screenshot({path:'/tmp/deck-limits-validation.png'});
    // Once the fake account is unblocked, retry only that account, not the four confirmed ones.
    await app.evaluate(()=>{globalThis.deckTestMode='normal';globalThis.deckTestSubmissions=[]});
    await win.evaluate(()=>window.deck.activateAccounts(true));
    assert.deepEqual((await app.evaluate(()=>globalThis.deckTestSubmissions)).map(s=>s.account),[5]);
    await win.locator('.surface[data-surface-id="claude-5"].quota-unknown').waitFor();
    status=await run('reject');
    assert.equal(status.results.find(r=>r.id==='claude-2').status,'limited');
    status=await run('silent');
    assert.equal(status.results.find(r=>r.id==='claude-1').status,'uncertain');
    assert(!status.results.some(r=>r.id==='claude-1'&&r.status==='confirmed'));
    await app.evaluate(()=>{globalThis.deckTestSubmissions=[]});
    await win.evaluate(()=>window.deck.activateAccounts(true));
    assert.equal((await app.evaluate(()=>globalThis.deckTestSubmissions)).length,0);
    console.log('OK : limites avant/après clic, compte masqué rouge, badge panneau, reprise sélective et absence de fausse confirmation.');
    const saved = JSON.parse(fs.readFileSync(path.join(profile,'deck-v3.json'),'utf8'));
    assert.equal(saved.activationResults.find(r=>r.id==='claude-1').status,'uncertain');
    assert.equal(saved.activationResults.filter(r=>r.status==='confirmed').length,4);
    console.log('OK : résultats conservés dans le profil, sans données de conversation.');
    // Exercise the ordinary global prompt too, without touching real services.
    await win.evaluate(()=>window.deck.assignSurface(0,'claude-4'));
    await app.evaluate(async({webContents})=>{globalThis.deckTestSubmissions=[];await webContents.fromId(4).executeJavaScript('window.fixtureWrite("Brouillon à préserver")');});
    let prompts=await win.evaluate(()=>window.deck.sendActive('Nouveau prompt fictif'));
    assert.equal(prompts[0].ok,false);assert.match(prompts[0].error,/Brouillon/);
    assert.equal(await app.evaluate(async({webContents})=>webContents.fromId(4).executeJavaScript('window.fixtureRead()')),'Brouillon à préserver');
    assert.equal((await app.evaluate(()=>globalThis.deckTestSubmissions)).length,0);
    await app.evaluate(async({webContents})=>webContents.fromId(4).executeJavaScript('window.fixtureWrite("")'));
    prompts=await win.evaluate(()=>window.deck.sendActive('Nouveau prompt fictif'));
    assert.equal(prompts[0].ok,true);
    await pause(300);
    const globalSent=await app.evaluate(()=>globalThis.deckTestSubmissions);
    assert.equal(globalSent.length,1);assert.equal(globalSent[0].text,'Nouveau prompt fictif');
    await win.evaluate(()=>window.deck.assignSurface(0,'claude-1'));
    await app.evaluate(async({webContents})=>webContents.fromId(1).executeJavaScript('window.fixtureWrite("")'));
    prompts=await win.evaluate(()=>window.deck.sendActive('Autre prompt fictif'));
    assert.equal(prompts[0].ok,false);assert.match(prompts[0].error,/Bouton Envoyer indisponible/);
    assert.equal((await app.evaluate(()=>globalThis.deckTestSubmissions)).length,1);
    console.log('OK : prompt global compatible TipTap, brouillon préservé et aucun faux succès sans bouton Envoyer.');
    console.log(richEditor ? 'Éditeur réel TipTap/ProseMirror validé.' : 'Éditeur HTML validé.');
  } finally { if (app) await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
