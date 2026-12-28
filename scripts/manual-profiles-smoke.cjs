const {_electron}=require('/tmp/deck-ui-tools/node_modules/playwright');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const project=path.resolve(__dirname,'..'),profile=fs.mkdtempSync(path.join(os.tmpdir(),'deck-manual-test-'));let app;
const fixture='<!doctype html><title>Login fictif</title><textarea aria-label="Message"></textarea>';
(async()=>{try{
 const harness=profile+'/main.cjs';
 fs.writeFileSync(harness,`const {app}=require('electron');app.disableHardwareAcceleration();app.setPath('userData',${JSON.stringify(profile)});app.on('browser-window-created',(_,w)=>{w.once('ready-to-show',()=>{if(!w.isDestroyed())w.hide();});});app.on('web-contents-created',(_,wc)=>{wc.debugger.attach('1.3');wc.debugger.on('message',(_,method,p)=>{if(method==='Fetch.requestPaused')wc.debugger.sendCommand('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html'}],body:Buffer.from(${JSON.stringify(fixture)}).toString('base64')}).catch(()=>{});});wc.debugger.sendCommand('Fetch.enable',{patterns:[{urlPattern:'https://*'}]}).catch(()=>{});});require(${JSON.stringify(project+'/src/main.js')});`);
 app=await _electron.launch({executablePath:project+'/node_modules/electron/dist/electron',args:[harness,'--ozone-platform=wayland','--disable-gpu','--disable-features=Vulkan'],timeout:35000});
 let win;for(let i=0;i<60;i++){win=app.windows().find(p=>p.url().endsWith('/index.html'));if(win)break;await new Promise(r=>setTimeout(r,100))}assert(win);win.setDefaultTimeout(12000);
 await win.locator('#manualProfilesBtn').waitFor();
 assert.equal(await win.evaluate(()=>window.deck.manualProfiles().then(p=>p.filter(x=>x.prepared).length)),0);
 await win.locator('#manualProfilesBtn').click();
 await win.locator('#manualProfileList .manual-profile-row').last().waitFor();
 const labels=await win.locator('#manualProfileList label span').allTextContents();
 assert.deepEqual(labels,[7,8,9,10,11].map(n=>`demo-v${n}@example.invalid`));
 // Prepare only V7 and V9 first. Other accounts must remain absent.
 for(const n of [8,10,11])await win.locator(`#manualProfileList input[value="${n}"]`).uncheck();
 await win.locator('#prepareManualProfiles').click();
 await win.waitForFunction(()=>window.deck.manualProfiles().then(p=>p.filter(x=>x.prepared).length===2));
 const result=await win.evaluate(()=>window.deck.prepareManualProfiles([7,9]));assert.equal(result.added,0);
 const config=JSON.parse(fs.readFileSync(profile+'/deck-v3.json','utf8'));
 assert.deepEqual(config.customSurfaces.map(s=>s.id),['manual-claude-v7','manual-claude-v9']);
 assert(config.customSurfaces.every(s=>s.manualOnly&&s.service!=='claude'&&!('password' in s)));
 // Open only one through the real modal. No prompt API may run in it.
 await win.locator('.manual-profile-row').first().getByRole('button',{name:'Ouvrir'}).click();
 const refused=await win.evaluate(()=>window.deck.sendActive('fixture-only-not-sent'));
 assert.equal(refused[0].ok,false);assert.match(refused[0].error,/manuelle/);
 const capture=await win.evaluate(()=>window.deck.captureVisible());assert.equal(capture[0].ok,false);
 await win.locator('#manualProfilesBtn').click();
 await win.locator('#manualProfileList .manual-profile-row').last().waitFor();
 await win.locator('#prep'+'areManualProfiles').click();
 await win.waitForFunction(()=>window.deck.manualProfiles().then(p=>p.every(x=>x.prepared)));
 const final=JSON.parse(fs.readFileSync(profile+'/deck-v3.json','utf8'));
 assert.equal(new Set(final.customSurfaces.map(x=>x.id)).size,5);
 console.log('Electron isolé : 5 aliases exacts, sélection partielle, sauvegarde sans doublon, accès manuel, envoi/capture refusés.');
}finally{if(app)await app.close();/* garde le profil de test pour audit; aucun compte réel */}})().catch(e=>{console.error(e);process.exitCode=1});
