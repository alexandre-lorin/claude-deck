const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {createLocalBridge}=require('../src/local-bridge');
const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(t,execute){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-bridge-'));const options={directory,execute,search:query=>({chats:[],query}),accounts:()=>[{id:'claude-1'}]};const bridge=createLocalBridge(options);t.after(()=>{bridge.close();fs.rmSync(directory,{recursive:true,force:true});});return {bridge,directory,options};}
test('bridge validates account, URL and request ID before any send',t=>{
  let calls=0;const {bridge}=fixture(t,()=>{calls++;});
  const send={op:'send',account:'claude-1',url,text:'Bonjour',id:'request-1'};
  for(const change of [{account:'claude-2'},{url:'https://example.com/chat/test'},{id:''},{text:''}])assert.throws(()=>bridge.dispatch({...send,...change}));
  assert.equal(calls,0);
});
test('same ID sends once; per-account lock rejects parallel sends; prompt is not stored',async t=>{
  let release,calls=0;const {bridge,directory}=fixture(t,async()=>{calls++;await new Promise(r=>release=r);return {text:'Réponse'};});
  const send={op:'send',account:'claude-1',url,text:'MESSAGE PRIVÉ DE TEST',id:'request-1'};
  const first=bridge.dispatch(send);assert.equal(bridge.dispatch(send).id,first.id);
  assert.throws(()=>bridge.dispatch({...send,id:'request-2'}),/déjà en cours/);
  assert.throws(()=>bridge.dispatch({...send,text:'autre'}),/autre message/);
  await tick();assert.equal(calls,1);release();await tick();await tick();
  assert.equal(bridge.dispatch({op:'job',id:first.id}).response,'Réponse');
  assert(!fs.readFileSync(path.join(directory,'jobs.json'),'utf8').includes(send.text));
  bridge.dispatch(send);await tick();assert.equal(calls,1);
});
test('uncertain sends are retained after restart and never replayed',async t=>{
  const {bridge,options}=fixture(t,async()=>{throw Object.assign(new Error('Confirmation absente'),{code:'uncertain'});});
  const send={op:'send',account:'claude-1',url,text:'Test',id:'uncertain'};
  bridge.dispatch(send);await tick();await tick();assert.equal(bridge.dispatch({op:'job',id:send.id}).status,'uncertain');
  const restarted=createLocalBridge({...options,execute:()=>assert.fail('Aucun nouvel envoi')});
  assert.equal(restarted.dispatch(send).status,'uncertain');restarted.close();
});
test('socket is private, rejects malformed input and refuses a second bridge',async t=>{
  const {bridge,directory,options}=fixture(t,async()=>({text:'ok'}));await bridge.listen();
  assert.equal(fs.statSync(directory).mode&0o777,0o700);assert.equal(fs.statSync(bridge.socketPath).mode&0o777,0o600);
  const request=data=>new Promise((resolve,reject)=>{const c=net.connect(bridge.socketPath);let out='';c.setEncoding('utf8');c.on('error',reject);c.on('connect',()=>c.write(data+'\n'));c.on('data',s=>out+=s);c.on('end',()=>resolve(JSON.parse(out)));});
  assert.equal((await request('not-json')).ok,false);
  assert.equal((await request(JSON.stringify({op:'status'}))).result.enabled[0],'claude-1');
  const second=createLocalBridge(options);await assert.rejects(second.listen(),/déjà/);second.close();
});
test('new chats require an explicit flag; navigation URL remains available if reply is uncertain',async t=>{
  const {bridge}=fixture(t,async(req,progress)=>{assert.equal(req.newChat,true);progress('waiting',{url});throw Object.assign(new Error('Délai de réponse'),{code:'uncertain'});});
  const send={op:'send',id:'new-chat',account:'claude-1',url:'https://claude.ai/new',text:'test'};
  assert.throws(()=>bridge.dispatch(send),/Lien/);
  bridge.dispatch({...send,newChat:true});await tick();await tick();
  const job=bridge.dispatch({op:'job',id:send.id});assert.equal(job.status,'uncertain');assert.equal(job.url,url);
});
test('enabled accounts have independent locks and destinations',async t=>{
  const calls=[];const {options}=fixture(t,async req=>{calls.push(req.account);return {text:req.account};});
  const bridge=createLocalBridge({...options,enabled:['claude-1','claude-2']});t.after(()=>bridge.close());
  for(const account of ['claude-1','claude-2'])bridge.dispatch({op:'send',id:account,account,url,text:'test'});
  assert(bridge.isBusy('claude-1'));assert(bridge.isBusy('claude-2'));
  await tick();await tick();assert.deepEqual(calls,['claude-1','claude-2']);
  assert.equal(bridge.dispatch({op:'job',id:'claude-2'}).response,'claude-2');
  assert(!bridge.isBusy('claude-1'));
});
test('an unreadable journal blocks sends instead of silently discarding idempotency history',t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-bridge-bad-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  fs.writeFileSync(path.join(directory,'jobs.json'),'{broken');
  assert.throws(()=>createLocalBridge({directory,accounts:()=>[],search:()=>[],execute:()=>{}}),/Journal du pont illisible/);
});
test('doctor exposes failure stage without prompts, responses or new sends',async t=>{
  let calls=0;const {bridge}=fixture(t,async()=>{calls++;throw Object.assign(new Error('Texte non confirmé'),{phase:'submit',submission:'not_attempted'});});
  bridge.dispatch({op:'send',account:'claude-1',url,text:'PRIVATE PROMPT',id:'failed-stage'});
  await tick();await tick();
  const doctor=bridge.dispatch({op:'doctor'});assert.equal(doctor.recentProblems[0].phase,'submit');
  assert.equal(doctor.recentProblems[0].submission,'not_attempted');assert.equal(calls,1);
  assert(!JSON.stringify(doctor).includes('PRIVATE PROMPT'));
});

test('diagnostic codes survive the journal and doctor without storing a draft or prompt',async t=>{
  const {bridge,directory}=fixture(t,async()=>{throw Object.assign(new Error('Texte non conforme'),{code:'composer_text_mismatch',phase:'fill',submission:'not_attempted'});});
  bridge.dispatch({op:'send',account:'claude-1',url,text:'PRIVATE PROMPT',id:'diagnostic'});await tick();await tick();
  assert.equal(bridge.dispatch({op:'job',id:'diagnostic'}).diagnosticCode,'composer_text_mismatch');
  assert.equal(bridge.dispatch({op:'doctor'}).recentProblems[0].diagnosticCode,'composer_text_mismatch');
  assert(!fs.readFileSync(path.join(directory,'jobs.json'),'utf8').includes('PRIVATE PROMPT'));
  assert.equal(bridge.dispatch({op:'status'}).engine,'composer-2026-12-07');
});
