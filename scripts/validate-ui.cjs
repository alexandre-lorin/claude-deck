// Exécution : NODE_PATH=/tmp/deck-ui-tools/node_modules node scripts/validate-ui.cjs
// Playwright est installé hors du projet. Profil et pages entièrement fictifs.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const project = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-ui-'));
const fixture = `<!doctype html><html><head><title>Validation locale</title><style>
body{margin:0;display:flex;height:100vh;background:#eee;color:#222;font:16px serif}
aside{width:220px;flex-shrink:0}nav{height:100vh;width:220px;display:flex;flex-direction:column;gap:20px}
main{flex:1;padding:12px;min-width:0}button{padding:4px}button[aria-label="Microphone"]{background:transparent}
</style></head><body><aside><nav aria-label="Sidebar"><a href="/new">Nouveau</a><a href="/recents">Historique</a><a href="/projects">Projets</a></nav></aside>
<main><h1>Page de contrôle</h1><div contenteditable="true">Saisie fictive</div><button aria-label="Microphone"><svg width="20" height="20"></svg></button></main></body></html>`;
const pause = ms => new Promise(r => setTimeout(r, ms));
async function inspect(app, id = 1) {
  return app.evaluate(async ({webContents}, id) => webContents.fromId(id).executeJavaScript(`({
    sidebar:document.querySelector('nav').getBoundingClientRect().width,
    mainLeft:document.querySelector('main').getBoundingClientRect().left,
    editor:document.querySelector('[contenteditable]').getBoundingClientRect().width,
    editorBackground:getComputedStyle(document.querySelector('[contenteditable]')).backgroundColor,
    micro:document.querySelector('[aria-label="Microphone"]').getBoundingClientRect().width,
    font:getComputedStyle(document.querySelector('h1')).fontFamily,
    background:getComputedStyle(document.body).backgroundColor
  })`), id);
}
async function shell(app) {
  for (let i = 0; i < 150; i++) {
    const win = app.windows().find(w => w.url().startsWith('file:'));
    if (win) { win.setDefaultTimeout(10000); await win.waitForSelector('.surface'); return win; }
    await pause(100);
  }
  throw new Error('Shell absent');
}
(async () => {
  let app;
  try {
    const options = {executablePath:path.join(project,'node_modules/electron/dist/electron'), args:[project, '--user-data-dir='+profile, '--ozone-platform=wayland']};
    app = await _electron.launch(options);
    await app.context().route(/^https?:/, r => r.fulfill({contentType:'text/html', body:fixture}));
    const win = await shell(app);
    await pause(5000);
    await app.evaluate(async ({webContents}) => {
      for (const w of webContents.getAllWebContents().filter(w => w.id <= 5)) {
        w.stop();
        await w.loadURL('https://claude.ai/deck-validation').catch(() => {});
      }
    });
    await win.evaluate(() => window.deck.setLayout(2));
    await pause(500);
    for (let id=1; id<=5; id++) {
      await win.evaluate(id=>window.deck.assignSurface(0, `claude-${id}`),id);
      await pause(150);
      const state = await inspect(app,id);
      assert.equal(state.sidebar,0);
      assert.equal(state.mainLeft,0);
      assert(state.editor>0 && state.micro>0);
      assert.match(state.font,/JetBrains Mono/);
      assert.equal(state.editorBackground,'rgba(0, 0, 0, 0)');
    }
    await win.evaluate(async()=>{await window.deck.assignSurface(0,'claude-1');await window.deck.assignSurface(1,'claude-2');});
    console.log('OK : cinq menus repliés, colonnes libérées, JetBrains Mono, saisie et micro visibles.');
    await win.locator('.pane-sidebar-toggle').first().click();
    await pause(250);
    assert.equal((await inspect(app)).sidebar,220);
    assert.equal((await inspect(app)).mainLeft,220);
    assert.equal((await inspect(app,2)).sidebar,0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'deck-v3.json'))).sidebarCollapsed['claude-1'],false);
    console.log('OK : réouverture indépendante et préférence enregistrée.');
    await win.locator('.pane-sidebar-toggle').first().click(); await pause(250);
    assert.equal((await inspect(app)).sidebar,0);
    await app.evaluate(async ({webContents}) => webContents.fromId(1).executeJavaScript(`(()=>{
      const old=document.querySelector('aside'),replacement=old.cloneNode(true);
      replacement.removeAttribute('data-deck-sidebar-target');old.replaceWith(replacement);
    })()`));
    await pause(400); assert.equal((await inspect(app)).sidebar,0);
    console.log('OK : repli conservé après remplacement dynamique du menu.');
    const controls=await win.locator('.pane-sidebar-toggle').evaluateAll(els=>els.map(e=>({top:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom})));
    const bounds=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.filter(v=>v.webContents?.getURL().startsWith('https:')).map(v=>v.getBounds()));
    assert(controls.every(c=>c.top>=48 && bounds.some(b=>c.bottom<=b.y&&c.bottom>=b.y-12)));
    await win.locator('#allMenusBtn').click();await pause(250);
    for(let id=1;id<=5;id++){await win.evaluate(id=>window.deck.assignSurface(0,`claude-${id}`),id);await pause(100);assert.equal((await inspect(app,id)).sidebar,220);}
    await win.locator('#allMenusBtn').click();await pause(250);
    for(let id=1;id<=5;id++){await win.evaluate(id=>window.deck.assignSurface(0,`claude-${id}`),id);await pause(100);assert.equal((await inspect(app,id)).sidebar,0);}
    console.log('OK : menus ouverts puis repliés ensemble sur les cinq comptes.');
    await win.locator('#cssBtn').click();
    assert.equal(await win.locator('#cssAdvanced').evaluate(e=>e.open),false);
    await win.locator('#nativeThemeBtn').click(); await win.locator('#saveCss').click();
    await win.waitForSelector('#cssModal.hidden',{state:'attached'}); await pause(250);
    assert.equal((await inspect(app)).background,'rgb(238, 238, 238)');
    assert.equal((await inspect(app)).sidebar,0);
    console.log('OK : retour au CSS natif indépendant du repli du menu.');
    await win.locator('#cssBtn').click(); await win.locator('#deckThemeBtn').click(); await win.locator('#saveCss').click();
    await win.waitForSelector('#cssModal.hidden',{state:'attached'});
    for(const count of [5,8]){
      await win.locator('#paneCount').fill(String(count));await win.locator('#paneCount').press('Tab');await pause(200);
      assert.equal(await win.locator('.pane-frame').count(),count);
      const native=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.filter(v=>v.webContents?.getURL().startsWith('https:')).map(v=>v.getBounds()));
      assert.equal(native.length,count);
      const frames=await win.locator('.pane-frame').evaluateAll(els=>els.map(e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,border:getComputedStyle(e).borderLeftWidth};}));
      for(const f of frames){assert.equal(f.border,'2px');assert(native.some(v=>v.x===f.x+2&&v.y===f.y+36&&v.width===f.width-4&&v.height===f.height-38));}
    }
    const saved=await win.evaluate(()=>window.deck.savePreset('Test huit panneaux'));
    await win.evaluate(()=>window.deck.setLayout(1));await win.evaluate(id=>window.deck.loadPreset(id),saved.id);
    assert.equal(await win.locator('.pane-frame').count(),8);
    console.log('OK : grilles 5/8, bordures hors des vues natives, preset de 8 restauré.');
    await win.screenshot({path:path.join(profile,'grid-eight.png'),timeout:8000});
    await win.setViewportSize({width:1020,height:680});
    assert.equal(await win.locator('footer.bottom').isVisible(),false);
    await win.locator('#composerToggle').click();
    await win.waitForFunction(()=>!document.querySelector('footer.bottom').hidden);
    assert(await win.locator('#compareBtn').isVisible());
    await win.screenshot({path:path.join(profile,'shell.png'),timeout:8000});
    console.log('OK : réglages et commandes visibles. Profil fictif : '+profile);
  } finally { if(app) await app.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
