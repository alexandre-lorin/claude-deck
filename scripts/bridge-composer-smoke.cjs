// Isolated Electron regression test. The Claude URL is served by an in-memory fixture.
const {app, BrowserWindow, session} = require('electron');
const {mkdtempSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const assert = require('node:assert/strict');
const {composerAction} = require('../src/claude-composer');
const {sendAndRead} = require('../src/claude-bridge-adapter');
const {createLocalBridge} = require('../src/local-bridge');
const execFile = require('node:util').promisify(require('node:child_process').execFile);


const profile = mkdtempSync(join(tmpdir(), 'deck-composer-fixture-'));
app.setPath('userData', profile);
const url = 'https://claude.ai/chat/11111111-1111-1111-1111-111111111111';
const prompt = 'Première ligne 🧪\n\n    code indenté';
let mode = 'ok', win, bridge;
const fixture = mode => `<!doctype html><meta charset="utf-8">
  <main><div class="ProseMirror" contenteditable="true"><p>${mode === 'draft' ? 'Mon brouillon' : '<br>'}</p></div>
  <button data-testid="chat-input-send">Send</button></main>
  <script>
    window.counts = { paste: 0, send: 0 };
    const mode = ${JSON.stringify(mode)};
    const editor = document.querySelector('.ProseMirror');
    window.nativeInsert = document.execCommand.bind(document);
    window.execCalls = 0;
    document.execCommand = (...args) => mode.startsWith('recover-native') && ++window.execCalls > 2 ? window.nativeInsert(...args) : false;
    if (mode === 'transient' || mode === 'late-draft') {
      setTimeout(() => { editor.querySelector('p').textContent = 'Brouillon temporaire de la fixture'; }, 300);
      if (mode === 'transient') setTimeout(() => { editor.querySelector('p').replaceChildren(document.createElement('br')); }, 1100);
    }

    editor.addEventListener('paste', event => {
      counts.paste++;
      if (mode.startsWith('recover-native')) {
        if (mode === 'recover-native-foreign') setTimeout(() => { editor.querySelector('p').textContent = 'Brouillon étranger fictif'; },100);
        return;
      }
      event.preventDefault();
      if (mode === 'ignored') return;
      const text = event.clipboardData.getData('text/plain');
      const insert = () => editor.replaceChildren(...(mode === 'altered' ? 'Texte tronqué' : text).split('\\n').map(line => {
        const p = document.createElement('p');
        if (line) p.textContent = line;
        else p.append(document.createElement('br'));
        return p;
      }));
      if (mode === 'delayed-paste') setTimeout(insert,1100); else insert();
    });
    document.querySelector('button').onclick = () => {
      counts.send++;
      for (const [role, text] of [['user', [...editor.children].map(p => p.textContent).join('\\n')], ['assistant', 'Réponse de la fixture']]) {
        const node = document.createElement('div');
        node.dataset.testid = role + '-message';
        node.textContent = text;
        document.querySelector('main').append(node);
      }
    };
  </script>`;

app.whenReady().then(async () => {
  const ses = session.fromPartition('fixture-composer');
  await ses.protocol.handle('https', request => request.url === url
    ? new Response(fixture(mode), {headers:{'content-type':'text/html; charset=utf-8'}})
    : new Response('', {status:404}));
  win = new BrowserWindow({show:false, webPreferences:{session:ses,contextIsolation:true,nodeIntegration:false,sandbox:true,offscreen:true,backgroundThrottling:false}});
  const wc = win.webContents;
  const run = name => wc.executeJavaScript(`(${composerAction})(${JSON.stringify(name)},${JSON.stringify(url)},${JSON.stringify(prompt)})`);
  const counts = () => wc.executeJavaScript('window.counts');
  const result = await sendAndRead(wc, {url,text:prompt});
  assert.equal(result.text,'Réponse de la fixture');
  assert.deepEqual(await counts(), {paste:1,send:1});
  mode = 'transient';
  bridge = createLocalBridge({
    directory:join(profile,'bridge'),
    accounts:()=>['claude-1','claude-4','claude-5'].map(id=>({id,label:'Compte fictif'})),
    enabled:['claude-1','claude-4','claude-5'],
    search:()=>[],
    execute:(request,progress)=>sendAndRead(wc,request,progress),
  });
  const socket = await bridge.listen();
  const cli = async (...args) => JSON.parse((await execFile('node',
    [join(__dirname,'deck-bridge.cjs'),...args],
    {env:{...process.env,DECK_BRIDGE_SOCKET:socket},timeout:15000})).stdout);
  const command = ['send','--chat',url,'--text',prompt,'--id','fixture-transient','--wait'];
  const afterHydration = await cli(...command);
  assert.equal(afterHydration.status, 'done');
  assert.equal(afterHydration.response, 'Réponse de la fixture');
  assert.deepEqual(await counts(), {paste:1,send:1});
  assert.equal((await cli(...command)).id, afterHydration.id);
  assert.deepEqual(await counts(), {paste:1,send:1});
  mode = 'late-draft';
  await assert.rejects(sendAndRead(wc,{url,text:prompt}), error =>
    error.code === 'draft_changed' && error.submission === 'not_attempted');
  assert.equal(await wc.executeJavaScript('document.querySelector(".ProseMirror").textContent'), 'Brouillon temporaire de la fixture');
  assert.deepEqual(await counts(), {paste:0,send:0});

  for (const caseName of ['draft','altered','ignored']) {
    mode = caseName;
    await wc.loadURL(url);
    const prepared = await run('prepare');
    if (mode === 'draft') {
      assert.equal(prepared.code,'draft_present');
      assert.equal(await wc.executeJavaScript('document.querySelector(".ProseMirror").textContent'),'Mon brouillon');
      assert.deepEqual(await counts(), {paste:0,send:0});
      continue;
    }
    assert.equal(prepared.ready,true);
    assert.equal((await run('fill')).ready,false);
    assert.equal((await run('fill')).code,mode === 'altered' ? 'composer_text_mismatch' : 'composer_edit_pending');
    assert.equal((await run('submit')).ready,false);
    assert.deepEqual(await counts(), {paste:1,send:0});
  }
  const terminalJob = async (...args) => {
    try { return await cli(...args); }
    catch (error) { if (error.code !== 2) throw error; return JSON.parse(error.stdout); }
  };
  for (const account of ['claude-4','claude-5']) {
    mode = 'ignored';
    const job = await terminalJob('send','--account',account,'--chat',url,'--text',prompt,'--id','fixture-pending-'+account,'--wait');
    assert.equal(job.status,'error');
    assert.equal(job.phase,'fill');
    assert.equal(job.submission,'not_attempted');
    assert.equal(job.diagnosticCode,'composer_edit_pending');
    assert.deepEqual(await counts(),{paste:1,send:0});
    assert.equal(await wc.executeJavaScript('document.querySelector(".ProseMirror").textContent'),'');
    console.log(JSON.stringify({fixture:'paste-ignored',account,status:job.status,phase:job.phase,submission:job.submission,diagnosticCode:job.diagnosticCode,counts:await counts()}));
  }
  mode = 'recover-native';
  const recovery = await terminalJob('send','--chat',url,'--text',prompt,'--id','fixture-native-recovery','--wait');
  if (recovery.status !== 'done') {
    const probe = await wc.executeJavaScript(`(() => {const accepted=window.nativeInsert('insertText',false,${JSON.stringify(prompt)});return {accepted,empty:!document.querySelector('.ProseMirror').textContent,execCalls:window.execCalls};})()`,true);
    console.log(JSON.stringify({fixture:'native-recovery-before-fix',status:recovery.status,phase:recovery.phase,submission:recovery.submission,diagnosticCode:recovery.diagnosticCode,counts:await counts(),nativeProbe:probe}));
  }
  assert.equal(recovery.status,'done',JSON.stringify(recovery));
  assert.equal(recovery.response,'Réponse de la fixture');
  assert.equal((await counts()).send,1);
  console.log(JSON.stringify({fixture:'native-recovery',status:recovery.status,counts:await counts()}));
  mode = 'delayed-paste';
  const delayed = await terminalJob('send','--chat',url,'--text',prompt,'--id','fixture-delayed-paste','--wait');
  assert.equal(delayed.status,'done');assert.deepEqual(await counts(),{paste:1,send:1});
  console.log(JSON.stringify({fixture:'accepted-delayed-paste',status:delayed.status,counts:await counts()}));
  mode = 'recover-native-foreign';
  const foreign = await terminalJob('send','--chat',url,'--text',prompt,'--id','fixture-foreign-after-paste','--wait');
  assert.equal(foreign.status,'error');assert.equal(foreign.diagnosticCode,'composer_text_mismatch');assert.equal(foreign.submission,'not_attempted');
  assert.equal(await wc.executeJavaScript('document.querySelector(".ProseMirror").textContent'),'Brouillon étranger fictif');
  assert.deepEqual(await counts(),{paste:1,send:0});
  console.log(JSON.stringify({fixture:'foreign-draft-after-unclaimed-paste',status:foreign.status,diagnosticCode:foreign.diagnosticCode,submission:foreign.submission,counts:await counts()}));
  console.log('PASS: offscreen Electron, exact multiline send once, transient editor recovery, preserved persistent draft, no send on unverified text.');
}).then(() => finish(0), error => { console.error(error); finish(1); });

function finish(code) {
  bridge?.close();
  if (win && !win.isDestroyed()) win.destroy();
  try { rmSync(profile,{recursive:true,force:true}); } catch {}
  app.exit(code);
}
