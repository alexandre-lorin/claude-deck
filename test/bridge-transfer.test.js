const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createLocalBridge}=require('../src/local-bridge');
const {normalizeSnapshot,safeFilename}=require('../src/claude-transfer-adapter');
const url='https://claude.ai/chat/11111111-1111-1111-1111-111111111111';
const wait=()=>new Promise(r=>setImmediate(r));
test('read exports privately without invoking generation; download resolves only an observed artifact',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-transfer-'));let reads=0,downloads=0;
 const snapshot=normalizeSnapshot({url,title:'Handoff',messages:[{role:'assistant',text:'Livraison'}],artifacts:[{kind:'link',href:'https://claude.ai/api/x/files/y',label:'archive.zip'},{kind:'link',href:'https://evil.invalid/file',label:'bad'}]},url);
 const bridge=createLocalBridge({directory,accounts:()=>[],enabled:['claude-1','claude-2'],search:()=>[],execute:()=>{throw Error('MUST NOT SEND');},transfer:async req=>{if(req.op==='read'){reads++;return snapshot;}downloads++;assert.equal(req.artifact.id,snapshot.artifacts[0].id);return {bytes:123,sha256:'test'};}});
 try{
  const request={op:'read',id:'read-test',account:'claude-1',url};
  bridge.dispatch(request);await wait();await wait();
  const job=bridge.dispatch({op:'job',id:request.id});assert.equal(job.status,'done');assert.equal(job.result.messages,1);assert.equal(job.response,undefined);
  assert.equal(fs.statSync(job.result.snapshot).mode&0o777,0o600);assert.equal(fs.statSync(path.dirname(job.result.snapshot)).mode&0o777,0o700);
  assert(!fs.readFileSync(path.join(directory,'jobs.json'),'utf8').includes('Livraison'));
  bridge.dispatch(request);assert.equal(reads,1);
  assert.throws(()=>bridge.dispatch({...request,id:'read-test',url:url.replace('11111111','22222222')}),/utilisé/);
  assert.throws(()=>bridge.dispatch({op:'download',id:'bad',account:'claude-2',readId:request.id,artifactId:snapshot.artifacts[0].id}),/même compte/);
  assert.throws(()=>bridge.dispatch({op:'download',id:'bad',account:'claude-1',readId:request.id,artifactId:'unknown'}),/inconnue/);
  const dl={op:'download',id:'download-test',account:'claude-1',readId:request.id,artifactId:snapshot.artifacts[0].id};bridge.dispatch(dl);await wait();await wait();bridge.dispatch(dl);assert.equal(downloads,1);
  assert.equal(bridge.dispatch({op:'job',id:dl.id}).status,'done');
 }finally{bridge.close();fs.rmSync(directory,{recursive:true,force:true});}
});
test('snapshot refuses a login redirect and reports partial DOM coverage honestly',()=>{
 assert.throws(()=>normalizeSnapshot({url:'https://claude.ai/login',messages:[]},url),/inaccessible/);
 assert.throws(()=>normalizeSnapshot({url,messages:[]},url),/Aucun message/);
 const snapshot=normalizeSnapshot({url,messages:[{role:'assistant',text:'ok'}],streaming:true,artifacts:[]},url);
 assert.equal(snapshot.coverage.complete,false);assert.equal(snapshot.coverage.streaming,true);
 assert.equal(safeFilename('../../secret.zip'),'secret.zip');assert.equal(safeFilename('..'),'fichier');assert.equal(safeFilename('C:\\folder\\archive.zip'),'archive.zip');
});
test('a failed download remains failed and is never replayed after restart',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-failed-'));let count=0;
 const opts={directory,accounts:()=>[],search:()=>[],execute:()=>{},transfer:async()=>{count++;throw Error('interrupted');}};
 let bridge=createLocalBridge(opts);const req={op:'read',account:'claude-1',id:'failure',url};bridge.dispatch(req);await wait();await wait();assert.equal(bridge.dispatch({op:'job',id:'failure'}).status,'error');bridge.close();bridge=createLocalBridge(opts);bridge.dispatch(req);assert.equal(count,1);bridge.close();fs.rmSync(directory,{recursive:true,force:true});
});

test('large snapshots retain the most recent handoff and signal truncation',()=>{
 const snapshot=normalizeSnapshot({url,messages:[{role:'user',text:'x'.repeat(1000001)},{role:'assistant',text:'LATEST HANDOFF'}],artifacts:[]},url);
 assert.equal(snapshot.messages.at(-1).text,'LATEST HANDOFF');assert.equal(snapshot.coverage.truncated,true);assert.equal(snapshot.messages.reduce((n,m)=>n+m.text.length,0),1000000);
});
test('download interruption never publishes a final file and ignores another view’s download',async()=>{
 const {EventEmitter}=require('node:events');const {downloadArtifact}=require('../src/claude-transfer-adapter');
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-interruption-'));
 const raw={url,title:'Test',messages:[{role:'assistant',text:'Handoff'}],artifacts:[{kind:'link',href:'https://claude.ai/api/x/files/y',label:'archive.zip'}]};
 const ses=new EventEmitter(),item=new EventEmitter();let cancelled=0,foreignPrevented=false;
 Object.assign(item,{getTotalBytes:()=>10,getFilename:()=> 'archive.zip',setSavePath:()=>{},getReceivedBytes:()=>0,cancel:()=>{cancelled++;}});
 const wc={session:ses,loadURL:async()=>{},executeJavaScript:async()=>raw,downloadURL:()=>{
  ses.emit('will-download',{preventDefault(){foreignPrevented=true;}},item,{});
  ses.emit('will-download',{preventDefault(){}},item,wc);queueMicrotask(()=>item.emit('done',{},'interrupted'));
 }};
 try{await assert.rejects(downloadArtifact(wc,{url,directory,artifact:normalizeSnapshot(raw,url).artifacts[0]},()=>{}),/interrupted/);assert.equal(foreignPrevented,false);assert.equal(cancelled,1);assert(!fs.existsSync(path.join(directory,'archive.zip')));assert.equal(ses.listenerCount('will-download'),0);}finally{fs.rmSync(directory,{recursive:true,force:true});}
});
