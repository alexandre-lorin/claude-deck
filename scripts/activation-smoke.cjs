const {_electron}=require('/tmp/deck-ui-tools/node_modules/playwright');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const project=path.resolve(__dirname,'..'),profile=fs.mkdtempSync(path.join(os.tmpdir(),'deck-activation-ui-'));let app;
const targets=Object.fromEntries([1,2,3,4,5].map(i=>['claude-'+i,'https://claude.ai/chat/00000000-0000-0000-0000-'+String(i).padStart(12,'0')]));
fs.writeFileSync(path.join(profile,'activation.json'),JSON.stringify({text:'dis yo',targets}));
function fixture(url){
 const number=Number(new URL(url).pathname.split('-').at(-1));
 if(number===4)return '<meta charset="utf-8"><div role="alert">Usage limit reached</div><form><textarea></textarea><button data-testid="chat-input-send">Send</button></form>';
 return `<!doctype html><meta charset="utf-8"><div id="messages"><div data-testid="user-message" data-turn-key="old-user">dis yo</div><div data-testid="assistant-message" data-turn-key="old-answer">yo</div></div><form onsubmit="return false"><textarea>${number===3?'Brouillon à conserver':''}</textarea><button type="button" data-testid="chat-input-send">Envoyer</button><button data-testid="chat-input-stop" style="display:none">Arrêter</button></form><script>
 const input=document.querySelector('textarea'),send=document.querySelector('[data-testid=chat-input-send]'),stop=document.querySelector('[data-testid=chat-input-stop]');
 send.onclick=()=>{fetch('https://fixture.invalid/sent?account=${number}');document.getElementById('messages').replaceChildren();const user=document.createElement('div');user.dataset.testid='user-message';user.dataset.turnKey='new-user';user.textContent=input.value;document.getElementById('messages').append(user);input.value='';stop.style.display='block';send.disabled=true;const reply=document.createElement('div');reply.dataset.testid='assistant-message';reply.dataset.turnKey='new-answer';reply.dataset.isStreaming='true';reply.textContent='y';document.getElementById('messages').append(reply);${number===5?"history.pushState({},'', '/login');":"setTimeout(()=>{reply.textContent='yo';reply.dataset.isStreaming='false';stop.style.display='none';send.disabled=false;},3500);"}};
 </script>`;
}
(async()=>{try{
 const harness=path.join(profile,'harness.cjs');
 fs.writeFileSync(harness,`const {app}=require('electron');app.setPath('userData',${JSON.stringify(profile)});app.on('browser-window-created',(_,w)=>{w.once('ready-to-show',()=>{if(!w.isDestroyed())w.hide();});w.webContents.on('render-process-gone',(_,d)=>console.error('Renderer test arrêté',d.reason));});globalThis.testSends=[];const fixture=${fixture.toString()};app.on('web-contents-created',(_,wc)=>{wc.debugger.attach('1.3');wc.debugger.on('message',(_,method,p)=>{if(method!=='Fetch.requestPaused')return;if(p.request.url.startsWith('https://fixture.invalid/sent'))globalThis.testSends.push(Number(new URL(p.request.url).searchParams.get('account')));wc.debugger.sendCommand('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(p.request.url.startsWith('https://fixture.invalid')?'ok':fixture(p.request.url)).toString('base64')}).catch(()=>{});});wc.debugger.sendCommand('Fetch.enable',{patterns:[{urlPattern:'https://*'}]}).catch(()=>{});});require(${JSON.stringify(project+'/src/main.js')});`);
 app=await _electron.launch({executablePath:project+'/node_modules/electron/dist/electron',args:[harness,'--ozone-platform=wayland']});
 let root;for(let n=0;n<100;n++){root=app.windows().find(p=>p.url().endsWith('/index.html'));if(root)break;await new Promise(r=>setTimeout(r,200));}
 assert(root);
 await root.locator('.manual-limit').first().waitFor();
 assert.equal(await root.locator('.manual-limit').count(),5);
 await root.locator('.manual-limit').first().click();
 await root.waitForFunction(()=>byId('claude-1')?.health?.source==='user');
 await root.evaluate(()=>window.deck.checkHealth('claude-1'));
 assert.equal(await root.evaluate(()=>quotaLevel(byId('claude-1'))),'limited');
 await root.reload();await root.locator('.manual-limit').first().waitFor();
 assert.equal(await root.evaluate(()=>quotaLevel(byId('claude-1'))),'limited');
 await root.locator('.manual-limit').first().click();
 await root.waitForFunction(()=>byId('claude-1')?.health?.source!=='user');
 await root.evaluate(()=>renderActivation({running:false,configured:true,text:'dis yo',needsReview:true,results:[{id:'claude-1',label:'Claude 1',engine:'rendered-v1',status:'uncertain',error:'Réponse non confirmée avant expiration'}]}));
 assert.equal(await root.locator('#activationResults').isVisible(),false);
 await root.locator('#activationDetailsBtn').click();assert.equal(await root.locator('#activationResults').isVisible(),true);
 await root.locator('#activationDetailsBtn').click();assert.equal(await root.locator('#activationResults').isVisible(),false);
 await root.evaluate(()=>renderActivation({running:false,configured:true,text:'dis yo',needsReview:false,results:[{id:'claude-1',label:'Claude 1',engine:'rendered-v1',status:'limited',error:'Limite atteinte'}]}));
 assert.equal(await root.locator('#activationResults').isVisible(),true);
 await root.evaluate(async()=>renderActivation(await window.deck.activationStatus()));
 await root.locator('#activateBtn').click();
 const waitState=async(predicate,timeout)=>{const end=Date.now()+timeout;while(Date.now()<end){const s=await root.evaluate(()=>window.deck.activationStatus());if(predicate(s))return s;await new Promise(r=>setTimeout(r,200));}throw new Error('Activation sans état attendu');};await waitState(s=>s.running&&s.results.some(r=>r.phase==='Attente de la réponse finale'),20000);
 const during=await root.evaluate(()=>window.deck.activationStatus());assert.equal(during.results.filter(r=>r.status==='confirmed').length,0);
 await waitState(s=>!s.running&&s.results.length===5,40000);
 const state=await root.evaluate(()=>window.deck.activationStatus());
 console.log('ÉTATS',JSON.stringify(state));assert.deepEqual(state.results.map(r=>r.status),['confirmed','confirmed','error','limited','uncertain']);
 assert.equal(state.needsReview,true);assert(await root.locator('#activateBtn').isDisabled());
 await assert.rejects(root.evaluate(()=>window.deck.activateAccounts()),/Vérifiez/);
 await root.evaluate(()=>window.deck.activateAccounts(true));
 const sends=await app.evaluate(()=>globalThis.testSends);assert.deepEqual(sends.sort(),[1,2,5]);
 await root.evaluate(()=>window.deck.acknowledgeActivation('claude-5','received'));
 const checked=await root.evaluate(()=>window.deck.activationStatus());assert.equal(checked.needsReview,false);assert.equal(checked.results[4].status,'confirmed');assert.equal(checked.results[4].verifiedManually,true);
 console.log('Activation validée : cinq comptes, deux confirmations finales, brouillon conservé, quota détecté, envoi incertain non rejoué et vérification manuelle.');
}finally{if(app)await app.close();fs.rmSync(profile,{recursive:true,force:true});}})().catch(error=>{console.error(error.stack);process.exitCode=1;});
