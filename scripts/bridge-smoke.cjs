const {_electron}=require(process.env.PLAYWRIGHT_MODULE||'/tmp/deck-ui-tools/node_modules/playwright');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const project=path.resolve(__dirname,'..');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'deck-bridge-ui-'));let app;
function fixture(url){return `<!doctype html><meta charset="utf-8"><div id="messages"><div data-testid="assistant-message">Ancienne réponse à ignorer</div></div><form onsubmit="return false">${url.endsWith("000000000001")?'<textarea></textarea>':'<div class="ProseMirror" contenteditable="true" role="textbox"></div>'}<button type="button" data-testid="chat-input-send">Envoyer</button><button data-testid="chat-input-stop" style="display:none">Arrêter</button></form><script>
if(document.querySelector('[contenteditable]')){const original=document.execCommand.bind(document);let calls=0;document.execCommand=(...args)=>++calls<=2?false:original(...args);}
if(location.pathname.endsWith('000000000003'))document.querySelector('[contenteditable]').textContent='Brouillon privé fictif';
if(location.pathname.endsWith('000000000004')){const notice=document.createElement('div');notice.setAttribute('role','alert');notice.textContent='Weekly usage limit reached';document.body.append(notice);}
const input=document.querySelector('textarea,[contenteditable=true]'),send=document.querySelector('[data-testid=chat-input-send]'),stop=document.querySelector('[data-testid=chat-input-stop]');
send.onclick=()=>{const user=document.createElement('div');user.dataset.testid='user-message';if(input.tagName==='TEXTAREA'){user.textContent=input.value;input.value='';}else{user.append(...[...input.childNodes].map(n=>n.cloneNode(true)));input.replaceChildren();}document.getElementById('messages').append(user);stop.style.display='block';send.disabled=true;const reply=document.createElement('div');reply.dataset.testid='assistant-message';reply.textContent='Début';document.getElementById('messages').append(reply);if(location.pathname==='/new')history.pushState({},'', '/chat/00000000-0000-0000-0000-000000000099');setTimeout(()=>{reply.textContent='DECK_BRIDGE_OK — réponse finale';stop.style.display='none';send.disabled=false;},1000);};
</script>`;}
(async()=>{try{
 const harness=path.join(profile,'harness.cjs');
 fs.writeFileSync(harness,`const {app}=require('electron');app.setPath('userData',${JSON.stringify(profile)});app.on('browser-window-created',(_,w)=>{w.once('ready-to-show',()=>{if(!w.isDestroyed())w.hide();});w.webContents.on('render-process-gone',(_,d)=>console.error('Renderer test arrêté',d.reason));});const fixture=${fixture.toString()};app.on('web-contents-created',(_,wc)=>{wc.debugger.attach('1.3');wc.debugger.on('message',(_,method,p)=>{if(method==='Fetch.requestPaused')wc.debugger.sendCommand('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(fixture(p.request.url)).toString('base64')}).catch(()=>{});});wc.debugger.sendCommand('Fetch.enable',{patterns:[{urlPattern:'https://*'}]}).catch(()=>{});});require(${JSON.stringify(project+'/src/main.js')});`);
 app=await _electron.launch({executablePath:project+'/node_modules/electron/dist/electron',args:[harness,'--ozone-platform=wayland']});
 const root=await app.firstWindow();await root.waitForFunction(()=>typeof surfaces!=='undefined'&&surfaces.length>=5);
 const sock=path.join(profile,'bridge','control.sock');
 const net=require('node:net');
 const call=payload=>new Promise((resolve,reject)=>{const c=net.connect(sock);let out='';c.setEncoding('utf8');c.on('connect',()=>c.write(JSON.stringify(payload)+'\n'));c.on('error',reject);c.on('data',s=>out+=s);c.on('end',()=>{const r=JSON.parse(out);r.ok?resolve(r.result):reject(new Error(r.error));});});
 for(let n=0;n<100&&!fs.existsSync(sock);n++)await new Promise(r=>setTimeout(r,200));
 assert(fs.existsSync(sock));
 for(const [id,newChat,text] of [
  ['test-existing',false,'Test fixture\r\n'],
  ['test-new',true,'Revue : première ligne\n\nDeuxième paragraphe — français 🧪\n    const x = 1;\n'],
  ['test-long',true,'Analyse détaillée\n'+('Ligne technique : const x = 42;\n'.repeat(400))+'Fin.\n']
 ]){
  const send={op:'send',id,account:'claude-1',url:newChat?'https://claude.ai/new':'https://claude.ai/chat/00000000-0000-0000-0000-000000000001',text,newChat};
  const start=await call(send);let job;
  for(let n=0;n<100;n++){await new Promise(r=>setTimeout(r,300));job=await call({op:'job',id:start.id});if(['done','error','uncertain'].includes(job.status))break;}
  assert.equal(job.status,'done',JSON.stringify(job));assert.equal(job.response,'DECK_BRIDGE_OK — réponse finale');assert(job.url.includes('/chat/'));
  const repeated=await call(send);assert.equal(repeated.id,start.id);assert.equal(repeated.status,'done');
 }
 for(const [suffix,diagnosticCode] of [['3','draft_present'],['4','limited']]){
  const id='refused-'+suffix;
  await call({op:'send',id,account:'claude-1',url:'https://claude.ai/chat/00000000-0000-0000-0000-00000000000'+suffix,text:'Message fictif'});
  let job;
  for(let n=0;n<100;n++){await new Promise(r=>setTimeout(r,100));job=await call({op:'job',id});if(job.status==='error')break;}
  assert.equal(job.status,'error');assert.equal(job.submission,'not_attempted');assert.equal(job.diagnosticCode,diagnosticCode);
 }
 console.log('Pont validé : socket → Claude 1 fictif → nouveau message → réponse finale ; chat existant et nouveau chat ; rejouement sans doublon.');
}finally{if(app)await app.close();fs.rmSync(profile,{recursive:true,force:true});}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
