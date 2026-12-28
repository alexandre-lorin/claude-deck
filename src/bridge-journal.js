const fs=require('node:fs'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const RECENT=100;
const terminal=j=>['done','error','uncertain'].includes(j.status);
const safeId=id=>typeof id==='string'&&/^[a-zA-Z0-9._-]{1,100}$/.test(id);
const archiveName=id=>createHash('sha256').update(id).digest('hex')+'.json';
function readArray(file){
 try{const a=JSON.parse(fs.readFileSync(file,'utf8'));if(!Array.isArray(a))throw new Error('format');return a}
 catch(e){if(e.code==='ENOENT')return [];throw new Error('Journal du pont illisible : récupération nécessaire avant un nouvel envoi')}
}
function atomicWrite(file,data){
 const temp=file+'.'+randomUUID()+'.tmp';let fd;
 try{fd=fs.openSync(temp,'wx',0o600);fs.writeFileSync(fd,data);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(temp,file);const dir=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(dir)}finally{fs.closeSync(dir)}}
 finally{if(fd!==undefined)fs.closeSync(fd);if(fs.existsSync(temp))fs.unlinkSync(temp)}
}
function openJournal(directory){
 const file=path.join(directory,'jobs.json'),archive=path.join(directory,'journal-archive');
 fs.mkdirSync(archive,{recursive:true,mode:0o700});fs.chmodSync(archive,0o700);
 const index=new Map(),jobs=readArray(file);
 for(const name of fs.readdirSync(archive)){
  if(!/^[a-f0-9]{64}\.json$/.test(name))continue;
  const filename=path.join(archive,name);
  if(!fs.lstatSync(filename).isFile())throw Error('Archive du pont invalide');
  const bytes=fs.readFileSync(filename,'utf8'),j=JSON.parse(bytes);
  if(!safeId(j.id)||name!==archiveName(j.id)||!terminal(j)||index.has(j.id))throw Error('Archive du pont invalide : vérification nécessaire');
  index.set(j.id,{filename,hash:j.hash,status:j.status,createdAt:j.createdAt,kind:j.kind||'send',account:j.account,digest:createHash('sha256').update(bytes).digest('hex')})
 }
 const ids=new Set();
 for(const j of jobs){
  if(!safeId(j.id)||ids.has(j.id))throw Error('Identifiants du journal invalides');
  ids.add(j.id);
  if(index.has(j.id)){
   const old=fs.readFileSync(index.get(j.id).filename,'utf8');
   if(old!==JSON.stringify(j))throw Error('Archive et journal divergent : récupération nécessaire');
  }
 }
 // A crash between archive write and active journal rewrite can leave identical duplicates.
 for(let i=jobs.length-1;i>=0;i--)if(index.has(jobs[i].id))jobs.splice(i,1);
 function get(id){
  const job=jobs.find(j=>j.id===id);if(job)return job;
  const x=index.get(id);if(!x)return undefined;
  const bytes=fs.readFileSync(x.filename,'utf8');
  if(createHash('sha256').update(bytes).digest('hex')!==x.digest)throw Error('Archive du pont modifiée : récupération nécessaire');
  return JSON.parse(bytes);
 }
 function save(){
  // Retain every in-flight operation and the newest 100 terminal records.
  const done=jobs.filter(terminal);
  const old=done.slice(0,Math.max(0,done.length-RECENT));
  const pending=[];
  for(const j of old){
   const dest=path.join(archive,archiveName(j.id)),bytes=JSON.stringify(j);
   if(fs.existsSync(dest)){if(fs.readFileSync(dest,'utf8')!==bytes)throw Error('Archive et journal divergent')}
   else atomicWrite(dest,bytes);
   pending.push([j.id,{filename:dest,hash:j.hash,status:j.status,createdAt:j.createdAt,kind:j.kind||'send',account:j.account,digest:createHash('sha256').update(bytes).digest('hex')}]);
  }
  const ids=new Set(old.map(j=>j.id));const kept=jobs.filter(j=>!ids.has(j.id));
  atomicWrite(file,JSON.stringify(kept));for(const [id,meta] of pending)index.set(id,meta);jobs.splice(0,jobs.length,...kept)
 }
 function stats(){
  const aggregate={};const f=new Intl.DateTimeFormat('fr-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'});
  for(const j of [...index.values(),...jobs]){
   const day=Number.isFinite(j.createdAt)?f.format(new Date(j.createdAt)):'date inconnue';const row=aggregate[day]??={total:0,send:0,read:0,download:0,other:0,done:0,error:0,uncertain:0,active:0};
   row.total++;row[['send','read','download'].includes(j.kind||'send')?j.kind||'send':'other']++;row[terminal(j)?j.status:'active']++;
  }
  return {recentLimit:RECENT,recent:jobs.length,archived:index.size,total:jobs.length+index.size,protectedUncertain:jobs.filter(j=>j.status==='uncertain').length+[...index.values()].filter(j=>j.status==='uncertain').length,byDay:aggregate};
 }
 return {jobs,get,save,stats}
}
module.exports={openJournal,RECENT,terminal};
