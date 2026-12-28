const {chromium}=require('/tmp/deck-ui-tools/node_modules/playwright');
const assert=require('node:assert/strict'),path=require('node:path');
const {NUMBERS,profile}=require('../src/manual-profiles');
(async()=>{let b;try{
 b=await chromium.launch({headless:true,executablePath:process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-linux64/chrome-headless-shell',args:['--disable-gpu']});
 const p=await b.newPage({viewport:{width:1440,height:900}});
 await p.route('http://**/*',r=>r.abort());await p.route('https://**/*',r=>r.abort());
 await p.addInitScript(profiles=>{
  const prepared=new Set(),handlers={},record={assignments:[],copies:[]};
  const deck={manualProfiles:async()=>profiles.map(x=>({...x,prepared:prepared.has(x.id)})),
    prepareManualProfiles:async n=>{let added=0;n.forEach(v=>{const x=profiles.find(p=>p.number===v);if(x&&!prepared.has(x.id)){prepared.add(x.id);added++}});return{added}},
    copyManualEmail:async n=>{record.copies.push(n);return true},
    suspendViews:async()=>{},assignSurface:async(i,id)=>record.assignments.push(id),
    activationStatus:async()=>({running:false,results:[],configured:false}),onActivationState:()=>{}};
  window.fixtureRecord=record;
  window.deck=new Proxy(deck,{get(t,k){if(k in t)return t[k];if(String(k).startsWith('on'))return cb=>{handlers[k]=cb};return async()=>{}}});
 },NUMBERS.map(n=>{const x=profile(n);return {id:x.id,email:x.manualEmail,number:n}}));
 await p.goto('file://'+path.resolve(__dirname,'../src/index.html'));
 await p.locator('#manualProfilesBtn').click();await p.locator('.manual-profile-row').last().waitFor();
 assert.deepEqual(await p.locator('.manual-profile-row label span').allTextContents(),NUMBERS.map(n=>profile(n).manualEmail));
 for(const n of [8,10,11]) await p.locator(`#manualProfileList input[value="${n}"]`).uncheck();
 await p.locator('#prepareManualProfiles').click();await p.waitForFunction(()=>document.querySelectorAll('#manualProfileList input:disabled').length===2);
 await p.locator('#manualProfileList .manual-profile-row').first().getByRole('button',{name:'Copier '+profile(7).manualEmail}).click();
 assert.deepEqual(await p.evaluate(()=>fixtureRecord.copies),[7]);
 await p.locator('#manualSelectAll').click();await p.locator('#prepareManualProfiles').click();await p.waitForFunction(()=>document.querySelectorAll('#manualProfileList input:disabled').length===5);
 await p.screenshot({path:path.resolve(__dirname,'../docs/opus-20261226/panneau-profils-test.png')});
 await p.locator('#manualProfileList .manual-profile-row').first().getByRole('button',{name:'Ouvrir'}).click();await p.waitForFunction(()=>fixtureRecord.assignments.length===1);
 assert.deepEqual(await p.evaluate(()=>fixtureRecord.assignments),['manual-claude-v7']);console.log('PASS renderer fixture : 5 adresses, sélection partielle, copie, ouverture ciblée, aucun réseau.');
 }finally{if(b)await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
