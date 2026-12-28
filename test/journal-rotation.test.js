const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const {createLocalBridge}=require('../src/local-bridge');
const {openJournal}=require('../src/bridge-journal');
const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';
const hash=(account,url,text,newChat)=>createHash('sha256').update(JSON.stringify({account,url,text,newChat})).digest('hex');
const tick=()=>new Promise(r=>setImmediate(r));
function make(t,count){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-journal-test-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const jobs=Array.from({length:count},(_,i)=>({id:'j-'+i,account:'claude-1',url,hash:hash('claude-1',url,'test-'+i,false),status:i===1?'uncertain':'done',createdAt:Date.parse('2026-12-24T23:15:00Z')+i*1000,finishedAt:Date.parse('2026-12-24T23:15:00Z')+i*1000,response:'test response '+i}));
 fs.writeFileSync(path.join(directory,'jobs.json'),JSON.stringify(jobs),{mode:0o600});return {directory,jobs};
}
test('rotates 1000 records into durable private archive, preserves every id and completed/uncertain result',async t=>{
 const {directory,jobs}=make(t,1000);let calles=0;
 const options={directory,execute:async()=>{calles++;return {text:'new'}},search:()=>[],accounts:()=>[{id:'claude-1'}]};
 let bridge=createLocalBridge(options);await bridge.listen();let s=bridge.dispatch({op:'journal-stats'});assert.equal(s.total,1000);assert.equal(s.recent,100);assert.equal(s.archived,900);assert.equal(s.protectedUncertain,1);assert.equal(Object.values(s.byDay)[0].total,1000);
 assert.equal(bridge.dispatch({op:'job',id:'j-0'}).response,jobs[0].response);
 assert.equal(bridge.dispatch({op:'job',id:'j-1'}).status,'uncertain');
 assert.equal(bridge.dispatch({op:'send',account:'claude-1',url,text:'test-0',id:'j-0'}).id,'j-0');
 assert.throws(()=>bridge.dispatch({op:'send',account:'claude-1',url,text:'changed',id:'j-0'}),/autre message/);
 assert.equal(calles,0);assert(fs.readdirSync(path.join(directory,'journal-archive')).every(n=> (fs.statSync(path.join(directory,'journal-archive',n)).mode&0o777)===0o600));
 bridge.dispatch({op:'send',account:'claude-1',url,text:'new',id:'new'});await tick();await tick();
 s=bridge.dispatch({op:'journal-stats'});assert.deepEqual([s.total,s.recent,s.archived,calles],[1001,100,901,1]);bridge.close();
 bridge=createLocalBridge({...options,execute:()=>assert.fail('never replay')});await bridge.listen();t.after(()=>bridge.close());
 assert.equal(bridge.dispatch({op:'job',id:'j-0'}).response,jobs[0].response);assert.equal(bridge.dispatch({op:'job',id:'new'}).response,'new');
 assert.equal(bridge.dispatch({op:'send',account:'claude-1',url,text:'test-1',id:'j-1'}).status,'uncertain');
 assert.equal(bridge.dispatch({op:'journal-stats'}).total,1001);
});
test('crash between archive and active rewrite deduplicates only identical records; differences refuse',t=>{
 const {directory,jobs}=make(t,102);let j=openJournal(directory);j.save();assert.equal(j.stats().total,102);
 fs.writeFileSync(path.join(directory,'jobs.json'),JSON.stringify(jobs));j=openJournal(directory);assert.equal(j.stats().total,102);assert.equal(j.stats().recent,100);
 jobs[0].response='altered';fs.writeFileSync(path.join(directory,'jobs.json'),JSON.stringify(jobs));assert.throws(()=>openJournal(directory),/divergent/);
});
test('a live operation is never removed, even while terminal records rotate',t=>{
 const {directory,jobs}=make(t,102);jobs[0].status='waiting';fs.writeFileSync(path.join(directory,'jobs.json'),JSON.stringify(jobs));const j=openJournal(directory);j.save();assert.equal(j.get('j-0').status,'waiting');assert.equal(j.stats().recent,101);assert.equal(j.stats().total,102);
});
test('a read archived before a download retains same-account and exact-artifact checks',async t=>{
 const {directory,jobs}=make(t,103);const snapshot=path.join(directory,'snapshot-fixture.json');fs.writeFileSync(snapshot,JSON.stringify({artifacts:[{id:'one',label:'asset'}]}));jobs[0].kind='read';jobs[0].result={snapshot};fs.writeFileSync(path.join(directory,'jobs.json'),JSON.stringify(jobs));
 let calls=0;const bridge=createLocalBridge({directory,accounts:()=>[],enabled:['claude-1','claude-2'],search:()=>[],execute:()=>assert.fail('never send'),transfer:async r=>{assert.equal(r.artifact.id,'one');calls++;return {bytes:10}}});await bridge.listen();t.after(()=>bridge.close());
 const bad={op:'download',id:'dl',readId:'j-0',artifactId:'one',account:'claude-2'};assert.throws(()=>bridge.dispatch(bad),/même compte/);
 assert.throws(()=>bridge.dispatch({...bad,account:'claude-1',artifactId:'oops'}),/inconnue/);
 bridge.dispatch({...bad,account:'claude-1'});await tick();await tick();assert.equal(calls,1);assert.equal(bridge.dispatch({op:'job',id:'dl'}).status,'done');
});
