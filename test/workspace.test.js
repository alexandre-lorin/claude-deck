const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function workspace() {
  const children = new Set();
  const css = { value: 'body { color: white }' };
  const electron = {
    app: { whenReady: () => ({ then() {} }), on() {}, getPath: () => '/test-profile' },
    ipcMain: { handle() {} }
  };
  const context = vm.createContext({
    require: name => name === 'electron' ? electron : name === 'node:fs' ? {
      readFileSync: file => file.endsWith('.css') ? css.value : '{}',
      existsSync: () => true, mkdirSync() {}, writeFileSync() {}
    } : name.startsWith('./') ? require('../src/'+name.slice(2)) : require(name),
    __dirname: path.join(__dirname, '../src'),
    setInterval, clearInterval, setTimeout, clearTimeout, children
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8'), context);
  vm.runInContext(`
    mainWindow = {
      isDestroyed: () => false,
      getContentSize: () => [1500, 930],
      webContents: { send() {} },
      contentView: {
        addChildView: view => children.add(view),
        removeChildView: view => children.delete(view)
      }
    };
    for (const surface of surfaceDefinitions) surfaces.set(surface.id, {
      surface, view: { setBounds() {}, webContents: { focus() {} } }
    });
    reconcileViews();
  `, context);
  return { run: code => vm.runInContext(code, context), children, css };
}

test('uncertain activations block a global resend and are excluded from safe retries',async()=>{
  const {run}=workspace();
  run("activationResults=[{id:'claude-1',status:'confirmed'},{id:'claude-2',status:'uncertain'}]");
  await assert.rejects(run('activateAccounts()'),/Vérifiez/);
  const state=await run('activateAccounts(true)');assert.equal(state.needsReview,true);
  assert.equal(state.results[0].status,'confirmed');assert.equal(state.results[1].status,'uncertain');
});

test('generation status ignores conversation titles and hidden stop controls', () => {
  const {run}=workspace();
  const script=run("adapterScript('claude','status')");
  const button=(label,testid='',hidden=false)=>({offsetWidth:20,textContent:'Stop activation',getAttribute:name=>name==='aria-label'?label:name==='data-testid'?testid:null,hidden});
  const status=buttons=>vm.runInNewContext(script,{document:{querySelectorAll:()=>buttons},getComputedStyle:b=>({visibility:b.hidden?'hidden':'visible'})}).generating;
  assert.equal(status([button('Ouvrir Stop activation')]),false);
  assert.equal(status([button('Stop response','chat-input-stop',true)]),false);
  assert.equal(status([button('Arrêter la réponse')]),true);
  assert.equal(status([button('','chat-input-stop')]),true);
});

test('completed activation banners cannot override the current account page',async()=>{
  const {run}=workspace();
  run(`
    const entry=surfaces.get('claude-1');
    entry.health={level:'unknown',label:'Quota inconnu',reset:''};
    entry.view.webContents={isDestroyed:()=>false,executeJavaScript:async()=>({level:'unknown',label:'Quota inconnu',reset:''})};
    activationViews.set('claude-1',{webContents:{isDestroyed:()=>false,executeJavaScript:async()=>({level:'limited',label:'Limite atteinte',reset:''})}});
    activationResults=[{id:'claude-1',status:'limited'}];
  `);
  await run("pollClaudeHealth(surfaces.get('claude-1'))");
  assert.equal(run("surfaces.get('claude-1').health.level"),'unknown');
  run("activationResults[0].status='sending'");
  await run("pollClaudeHealth(surfaces.get('claude-1'))");
  assert.equal(run("surfaces.get('claude-1').health.level"),'limited');
});
test('a stuck activation view cannot discard a real alert from the current page',async()=>{
  const {run}=workspace();
  run(`
    const entry=surfaces.get('claude-1');
    entry.view.webContents={isDestroyed:()=>false,executeJavaScript:async()=>({level:'limited',label:'Limite atteinte',reset:''})};
    activationViews.set('claude-1',{webContents:{isDestroyed:()=>false,executeJavaScript:()=>new Promise(()=>{})}});
    activationResults=[{id:'claude-1',status:'sending'}];
  `);
  await run("pollClaudeHealth(surfaces.get('claude-1'))");
  assert.equal(run("surfaces.get('claude-1').health.level"),'limited');
});
test('a late check cannot overwrite a newer network refusal',async()=>{
  const {run}=workspace();
  run(`
    let resolveHealth;
    surfaces.get('claude-1').view.webContents={isDestroyed:()=>false,executeJavaScript:()=>new Promise(resolve=>{resolveHealth=resolve;})};
  `);
  const pending=run("pollClaudeHealth(surfaces.get('claude-1'))");
  run("updateHealth(surfaces.get('claude-1'),{level:'limited',label:'Envoi limité',source:'response',observedAt:Date.now()});resolveHealth({level:'warning',label:'Limite proche'})");
  await pending;
  assert.equal(run("surfaces.get('claude-1').health.source"),'response');
});

test('switching to a hidden account preserves distinct views when opening split layout', () => {
  const { run, children } = workspace();
  run("assignSurfaceToPane(0, 'claude-2'); setLayout(2)");
  assert.deepEqual(Array.from(run('paneAssignments.slice(0, 2)')), ['claude-2', 'claude-1']);
  assert.equal(children.size, 2);
  run('setLayout(4)');
  assert.equal(children.size, 4);
});

test('a modal keeps web views hidden during resizing and layout changes', () => {
  const { run, children } = workspace();
  run('suspendViews(true); reconcileViews(); setLayout(4)');
  assert.equal(children.size, 0);
  run('suspendViews(false)');
  assert.equal(children.size, 4);
});

test('built-in accounts retain unique persistent V2 partitions', () => {
  const { run } = workspace();
  const partitions = Array.from(run('surfaceDefinitions.map(partitionFor)'));
  assert.equal(new Set(partitions).size, 8);
  assert.equal(partitions[0], 'persist:claude-deck-v2-claude-1');
  assert.equal(partitions[1], 'persist:claude-deck-v2-claude-2');
});

test('five and eight panes stay distinct when switching layouts and swapping accounts', () => {
  const { run, children } = workspace();
  run('setLayout(5)'); assert.equal(children.size, 5);
  run("assignSurfaceToPane(4, 'claude-5'); setLayout(8)");
  assert.equal(children.size, 8);
  assert.equal(run('new Set(paneAssignments).size'), 8);
  run('selectPane(7); setLayout(2)'); assert.equal(run('selectedPane'), 0);
  run('setLayout(8)'); assert.equal(children.size, 8);
});

test('capacity grows with added apps beyond eight, without an arbitrary layout limit', () => {
  const { run, children } = workspace();
  run(`for(let i=0;i<5;i++)surfaces.set('extra-'+i,{
    surface:{id:'extra-'+i,service:'custom'},view:{setBounds(){},webContents:{focus(){}}}
  });setLayout(13)`);
  assert.equal(children.size, 13);
  assert.equal(run('paneAssignments.length'), 13);
  assert.throws(() => run('setLayout(14)'));
});

test('invalid and duplicate saved assignments are normalized without losing other accounts', () => {
  const {run}=workspace();
  run("paneAssignments=['claude-2','missing','claude-2'];layoutMode=8;normalizeAssignments()");
  assert.equal(run('paneAssignments[0]'), 'claude-2');
  assert.equal(run('new Set(paneAssignments).size'),8);
});

test('concurrent CSS applications do not leave a theme behind when reverting', async () => {
  const { run, css } = workspace();
  run(`
    const inserted = new Set();
    let key = 0;
    const wc = surfaces.get('claude-1').view.webContents;
    wc.isDestroyed = () => false;
    wc.insertCSS = async () => {
      const next = String(++key);
      await Promise.resolve();
      inserted.add(next);
      return next;
    };
    wc.removeInsertedCSS = async key => { inserted.delete(key); };
  `);
  await run("Promise.all([applyCss('claude-1'), applyCss('claude-1')])");
  assert.equal(run('inserted.size'), 1);
  css.value = '';
  await run("applyCss('claude-1')");
  assert.equal(run('inserted.size'), 0);
});

test('reducing panes detaches views without losing their assignment or identity',()=>{
  const {run,children}=workspace();run('setLayout(2)');
  const first=run('surfaces.get(paneAssignments[0]).view');const assignment=run('JSON.stringify(paneAssignments)');
  assert(children.has(first));run('minimizePane(0)');assert(!children.has(first));
  assert.equal(run('paneRects()[0]'),null);assert.equal(run('JSON.stringify(paneAssignments)'),assignment);
  run('restoreSurface(paneAssignments[0])');assert(children.has(first));assert.equal(run('surfaces.get(paneAssignments[0]).view'),first);
});
test('all panes may be reduced and restored even while a modal suspends views',()=>{
  const {run,children}=workspace();run('setLayout(2);minimizePane(0);minimizePane(1)');
  assert.equal(children.size,0);assert.equal(run('paneRects().filter(Boolean).length'),0);
  run('suspendViews(true);restoreSurface(paneAssignments[1])');assert.equal(children.size,0);
  run('suspendViews(false)');assert.equal(children.size,1);
});
test('global composer is opt-in and uses matching native geometry',()=>{
  const {run}=workspace();const compact=run('shellBounds().height');assert.equal(run('composerVisible'),false);
  run('setComposer(true)');assert.equal(run('shellBounds().height'),compact-118);
  run('setComposer(false)');assert.equal(run('shellBounds().height'),compact);
  assert.equal(run('workspaceState().shellOrigin.y'),48);
});

test('dormant views load on first displayed use and are not reloaded after switching',async()=>{
 const {run}=workspace();
 run(`let starts=[]; for(const e of surfaces.values()){e.loaded=false;e.status='dormant';e.view.webContents.loadURL=async url=>{starts.push(e.surface.id);};e.view.webContents.isDestroyed=()=>false;} setLayout(1);reconcileViews();`);
 assert.deepEqual(Array.from(run('starts')),['claude-1']);
 run("assignSurfaceToPane(0,'claude-2');assignSurfaceToPane(0,'claude-1');reconcileViews()");
 assert.deepEqual(Array.from(run('starts')),['claude-1','claude-2']);
 assert.equal(run("surfaces.get('claude-2').loaded"),true);
 assert.equal(run("surfaces.get('claude-3').loaded"),false);
 const refused=await run("runAdapter('claude-3','send',{text:'TEST'})"); assert.equal(refused.ok,false);assert.match(refused.error,/veille/);
 assert.equal(run('starts.length'),2);
});
test('explicit navigation loads dormant view at the selected URL, not a second home navigation',async()=>{
 const {run}=workspace();run(`let navigations=[]; const dormant=surfaces.get('claude-3');dormant.loaded=false;dormant.view.webContents.loadURL=async url=>navigations.push(url);`);
 await run("navigateSurface(dormant,'https://claude.ai/chat/test');assignSurfaceToPane(0,'claude-3')");
 assert.deepEqual(Array.from(run('navigations')),['https://claude.ai/chat/test']);
});

test('manual profile preparation does not load, activate or duplicate accounts', async()=>{
 const {run}=workspace();
 run(`let writes=[];let created=[];safeJsonRead=()=>({customSurfaces:[],customServices:{}});saveConfig=patch=>{writes.push(patch);return patch};ensureCssFiles=()=>{};createSurface=surface=>{created.push(surface.id);surfaces.set(surface.id,{surface,status:'dormant',loaded:false,partition:partitionFor(surface),view:{webContents:{executeJavaScript(){throw Error('must never inspect manual surface')}}}})};`);
 assert.equal(run('prepareManualProfiles([7,9]).added'),2);
 assert.deepEqual(Array.from(run('created')),['manual-claude-v7','manual-claude-v9']);
 assert.equal(run('prepareManualProfiles([9,7]).added'),0);
 assert.equal(run('writes.length'),1);
 assert.equal(run("surfaces.get('manual-claude-v7').loaded"),false);
 assert.equal(run("surfaces.get('manual-claude-v7').partition"),'persist:claude-deck-v2-manual-claude-v7');
 assert.equal(run("BUILTIN_SURFACES.filter(x=>x.service==='claude').length"),5);
 assert.equal(run("surfaceDefinitions.filter(x=>x.service==='claude').length"),5);
 const denied=await run("runAdapter('manual-claude-v7','send',{text:'fixture'})");assert.equal(denied.ok,false);assert.match(denied.error,/manuelle/);
 const capture=await run("runAdapter('manual-claude-v7','capture')");assert.equal(capture.ok,false);
 assert.equal((await run("applyCss('manual-claude-v7')")).deferred,true);
 assert.throws(()=>run('prepareManualProfiles([12])'),/invalide/);
});
