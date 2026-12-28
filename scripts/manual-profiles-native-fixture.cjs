'use strict';
// Dedicated Electron test entry point, always temporary userData; remote requests
// are rejected/intercepted before loading, not sent against any provider.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'deck-manual-native-'));
app.setPath('userData',profile);app.disableHardwareAcceleration();
const fixture='<!doctype html><title>Login fictif</title><textarea aria-label="Message"></textarea>';
app.on('session-created',s=>{
  s.protocol.handle('https',()=>new Response(fixture,{headers:{'Content-Type':'text/html'}})).catch(()=>{});
  s.webRequest.onBeforeRequest({urls:['http://*/*']},(_details,cb)=>cb({cancel:true}));
});
let started=false;
app.on('browser-window-created',(_,win)=>{
 win.webContents.on('did-finish-load',async()=>{
  if(started||!win.webContents.getURL().endsWith('/index.html'))return;started=true;
  try{
   const output=await win.webContents.executeJavaScript(`(async()=>{
    const wait=async(f)=>{for(let i=0;i<100;i++){if(await f())return;await new Promise(r=>setTimeout(r,50))}throw Error('état non observé')};
    const check=(x,m)=>{if(!x)throw Error(m)};
    await wait(()=>!!document.querySelector('#manualProfilesBtn'));
    check((await window.deck.manualProfiles()).every(p=>!p.prepared),'initial');
    document.querySelector('#manualProfilesBtn').click();
    await wait(()=>document.querySelectorAll('#manualProfileList .manual-profile-row').length===5);
    const emails=[...document.querySelectorAll('#manualProfileList label span')].map(e=>e.textContent);
    [8,10,11].forEach(n=>document.querySelector('#manualProfileList input[value="'+n+'"]').checked=false);
    document.querySelector('#prepareManualProfiles').click();
    await wait(async()=> (await window.deck.manualProfiles()).filter(x=>x.prepared).length===2);
    check((await window.deck.prepareManualProfiles([7,9])).added===0,'idempotence');
    await wait(()=>document.querySelector('#manualProfileList .manual-profile-row button[aria-label^="Copier"]')&&[...document.querySelectorAll('#manualProfileList .manual-profile-row button')].some(b=>b.textContent==='Ouvrir'));
    [...document.querySelectorAll('#manualProfileList .manual-profile-row button')].find(b=>b.textContent==='Ouvrir').click();
    await wait(()=>document.querySelector('#activeName').textContent.includes('V7'));
    const refused=await window.deck.sendActive('fixture-only-not-sent');check(refused[0].ok===false&&refused[0].error.includes('manuelle'),'automatic send refused');
    const capture=await window.deck.captureVisible();check(capture[0].ok===false,'capture refused');
    document.querySelector('#manualProfilesBtn').click();
    await wait(()=>document.querySelectorAll('#manualProfileList input:not(:disabled)').length===3);
    document.querySelector('#prepareManualProfiles').click();
    await wait(async()=>(await window.deck.manualProfiles()).every(p=>p.prepared));
    return {emails,profiles:await window.deck.manualProfiles(),refused:refused[0].error,capture:capture[0].error};
  })()`);
   assert.deepEqual(output.emails,[7,8,9,10,11].map(n=>`demo-v${n}@example.invalid`));
   assert.equal(output.profiles.length,5);const cfg=JSON.parse(fs.readFileSync(profile+'/deck-v3.json','utf8'));assert.equal(new Set(cfg.customSurfaces.map(s=>s.id)).size,5);assert(cfg.customSurfaces.every(s=>s.manualOnly&&s.service!=='claude'&&!('password' in s)));
   console.log(JSON.stringify({status:'PASS-native-fixture',profiles:output.profiles.length,selectedFirst:2,manualSendBlocked:true,captureBlocked:true,profile}));
   app.exit(0);
  }catch(error){console.error(error);app.exit(1)}
 });
});
setTimeout(()=>{console.error('Timeout du test fixture');app.exit(1)},30000).unref();
require('../src/main.js');
