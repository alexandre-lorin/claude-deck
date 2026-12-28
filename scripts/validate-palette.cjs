const {_electron}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const project=path.resolve(__dirname,'..'),profile=fs.mkdtempSync(path.join(os.tmpdir(),'deck-palette-'));
const {healthScript}=require('../src/claude-health');
const bootstrap=path.join(profile,'bootstrap.cjs');
fs.writeFileSync(path.join(profile,'deck-v3.json'),JSON.stringify({layoutMode:6}));
fs.writeFileSync(bootstrap,`const {app,session}=require('electron');app.setPath('userData',${JSON.stringify(profile)});app.whenReady().then(()=>{
for(const id of ['claude-1','claude-2','claude-3','claude-4','claude-5','chatgpt-1','gemini-1','perplexity-1'])session.fromPartition('persist:claude-deck-v2-'+id).protocol.handle('https',request=>request.url.endsWith('/completion')||request.url.endsWith('/telemetry')?new Response('Refus fictif',{status:429}):new Response('<!doctype html><html><body style="background:#235;color:white"><main>Page fictive visible<div contenteditable="true"></div></main></body></html>',{headers:{'Content-Type':'text/html'}}));
require(${JSON.stringify(path.join(project,'src/main.js'))});});`);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const pressClosing=async(page,key)=>{await page.keyboard.press(key).catch(error=>{if(!page.isClosed())throw error;});};
(async()=>{let app;try{
 app=await _electron.launch({executablePath:path.join(project,'node_modules/electron/dist/electron'),args:[bootstrap,'--ozone-platform=wayland']});
 let win;for(let i=0;i<100;i++){win=app.windows().find(w=>w.url().endsWith('/index.html'));if(win)break;await pause(100);}
 await win.waitForSelector('.surface');
 const views=()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html')).contentView.children.filter(v=>v.webContents).map(v=>({id:v.webContents.id,bounds:v.getBounds()})));
 const before=await views();assert.equal(before.length,6);
 const palette=async()=>{for(let i=0;i<100;i++){const w=app.windows().find(w=>w.url().endsWith('/palette.html'));if(w){await w.waitForSelector('#search');return w;}await pause(100);}throw Error('Palette absente');};
 await win.locator('#commandBtn').click();let p=await palette();
 const during=await views();assert.deepEqual(during.map(v=>v.id),before.map(v=>v.id),'Opening the palette must keep all six native views attached');assert(during.every(v=>v.bounds.width>0&&v.bounds.height>0));
 await p.locator('#search').fill('Claude 5');await pressClosing(p,'Enter');
 await win.waitForFunction(()=>document.querySelector('.pane-select b')?.textContent==='Claude 5');
 assert.equal((await views()).length,6);
 await win.keyboard.press('Control+k');p=await palette();await pressClosing(p,'Escape');
 await win.waitForTimeout(150);assert.equal((await views()).length,6);
 await win.locator('#commandBtn').click();p=await palette();
 await p.locator('#search').fill('Modifier le CSS');await pressClosing(p,'Enter');
 await win.locator('#cssModal:not(.hidden)').waitFor();assert.equal((await views()).length,0);
 await win.locator('[data-close="cssModal"]').click();assert.equal((await views()).length,6);
 console.log('OK : six pages conservées pendant la palette native, recherche, commande, Ctrl+K, Échap et transition vers les réglages.');
 await win.locator('.pane-quota').first().click();
 assert.equal(await win.locator('.surface.quota-limited').count(),0,'Checking a quota must never create a manual red limit');
 const inspect=html=>app.evaluate(async({webContents},{html,script})=>{
  const wc=webContents.fromId(1);
  await wc.executeJavaScript('document.body.innerHTML='+JSON.stringify(html));
  return wc.executeJavaScript(script);
 },{html,script:healthScript});
 assert.equal((await inspect('<div role="alert" style="display:contents"><span>You are out of messages</span></div>')).level,'limited');
 assert.equal((await inspect('<div hidden><div role="alert" style="display:contents">Usage limit reached</div></div>')).level,'unknown');
 assert.equal((await inspect('<main><textarea hidden></textarea><section>'+ '<div>'.repeat(8)+'<div contenteditable="true" class="ProseMirror">Brouillon fictif</div>'+'</div>'.repeat(8)+'<aside>Il ne vous reste plus de messages</aside></section></main>')).level,'limited');
 assert.equal((await inspect('<div data-testid="assistant-message"><div role="alert">Usage limit reached</div></div><div role="alert">10 messages left</div>')).level,'unknown');
 await inspect('<main>Page fictive<div contenteditable="true"></div></main>');
 console.log('OK : badge sans signalement accidentel, notices imbriquées et display:contents détectées, messages et avis cachés exclus.');
 await win.evaluate(()=>window.deck.markLimit('claude-1',true));
 await win.locator('.surface[data-surface-id="claude-1"].quota-limited').waitFor();
 assert.match(await win.locator('.surface[data-surface-id="claude-1"]').innerText(),/Limite signalée/);
 await pause(3300);
 assert.match(await win.locator('.surface[data-surface-id="claude-1"]').innerText(),/Limite signalée/);
 await win.evaluate(()=>window.deck.markLimit('claude-1',false));
 await win.locator('.surface[data-surface-id="claude-1"].quota-unknown').waitFor();
 assert.match(await win.locator('.surface[data-surface-id="claude-1"]').innerText(),/Quota inconnu/);
 assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'deck-v3.json'))).accountHealth['claude-1'].level,'unknown');
 console.log('OK : signalement explicite mémorisé, distinct du quota inconnu, effacement réversible.');
 await app.evaluate(async({webContents})=>webContents.fromId(1).executeJavaScript(`fetch('/api/test/telemetry',{method:'POST'}).then(r=>r.status)`));
 await pause(200);assert.match(await win.locator('.surface[data-surface-id="claude-1"]').innerText(),/Quota inconnu/);
 await app.evaluate(async({webContents})=>webContents.fromId(1).executeJavaScript(`fetch('/api/test/completion',{method:'POST'}).then(r=>r.status)`));
 await win.locator('.surface[data-surface-id="claude-1"].quota-limited').waitFor();
 assert.match(await win.locator('.surface[data-surface-id="claude-1"]').innerText(),/Envoi limité/);
 console.log('OK : refus 429 observé sur un envoi fictif, aucun faux signal sur la télémétrie.');

 for(let i=1;i<=5;i++)await win.evaluate(id=>window.deck.markLimit(id,true),`claude-${i}`);
 await app.close();app=null;
 app=await _electron.launch({executablePath:path.join(project,'node_modules/electron/dist/electron'),args:[bootstrap,'--ozone-platform=wayland']});
 for(let i=0;i<100;i++){win=app.windows().find(w=>w.url().endsWith('/index.html'));if(win)break;await pause(100);}
 await win.waitForSelector('.surface');await pause(3500);
 for(let i=1;i<=5;i++){
  assert.match(await win.locator(`.surface[data-surface-id="claude-${i}"].quota-unknown`).innerText(),/Quota non vérifié/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'deck-v3.json'))).accountHealth[`claude-${i}`].source,'user');
 }
 console.log('OK : historique conservé après redémarrage, cinq badges neutres sans confirmation actuelle.');

}finally{if(app)await app.close();}})().catch(e=>{console.error(e);process.exitCode=1});
