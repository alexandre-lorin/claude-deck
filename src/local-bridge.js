const net=require('node:net');
const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {sanitizeChat}=require('./chat-search');
const {openJournal}=require('./bridge-journal');
const {GEMINI_ACCOUNT,GEMINI_NEW,geminiChatUrl}=require('./gemini-bridge-adapter');
const sendHash=(account,url,text,newChat,model)=>createHash('sha256').update(JSON.stringify({account,url,text,newChat,...(model?{model}:{})})).digest('hex');
function createLocalBridge({directory,execute,gemini,recoverGemini,manageGeminiDraft,transfer,search,accounts,enabled=['claude-1']}){
  const socketPath=path.join(directory,'control.sock');
  let server,closed=false,recoveringGemini=false;
  fs.mkdirSync(directory,{recursive:true,mode:0o700});fs.chmodSync(directory,0o700);
  const journal=openJournal(directory),jobs=journal.jobs;
  for(const job of jobs)if(!['done','error','uncertain'].includes(job.status)){job.status='uncertain';job.error='Deck a été arrêté pendant cette requête ; vérifier le chat avant tout nouvel envoi';}
  const save=()=>journal.save();
  const fail=(message,code='invalid')=>{throw Object.assign(new Error(message),{code});};
  const isBusy=account=>(account===GEMINI_ACCOUNT&&recoveringGemini)||jobs.some(j=>j.account===account&&!['done','error','uncertain'].includes(j.status));
  function dispatch(request){
    if(closed)fail('Pont arrêté');
    if(request.op==='status')return {protocol:2,engine:'composer-2026-12-07',capabilities:['search','send',...(transfer?['read','download']:[])],providers:{gemini:{account:GEMINI_ACCOUNT,enabled:typeof gemini==='function'&&enabled.includes(GEMINI_ACCOUNT),capabilities:['send',...(recoverGemini?['recover-gemini']:[]),...(manageGeminiDraft?['gemini-draft-inspect','gemini-draft-clear','gemini-model-status','gemini-model-options']:[])],validation:'fixtures_only',authentication:'checked_before_send'}},enabled,accounts:accounts(),jobs:jobs.length,journal:journal.stats(),active:jobs.filter(j=>!['done','error','uncertain'].includes(j.status)).map(({id,account,status,url})=>({id,account,status,url}))};
    if(request.op==='journal-stats')return journal.stats();
    if(request.op==='doctor')return {enabled,active:jobs.filter(j=>!['done','error','uncertain'].includes(j.status)).map(({id,account,status})=>({id,account,status})),recentProblems:jobs.filter(j=>['error','uncertain'].includes(j.status)).slice(-10).map(({id,account,status,error,phase,submission,diagnosticCode,finishedAt})=>({id,account,status,error,phase,submission,diagnosticCode,finishedAt})),note:'Diagnostic local ; ne vérifie ni connexion Claude ni quota et ne déclenche aucun envoi'};
    if(request.op==='search')return search(String(request.query||'').slice(0,300),{account:request.account,offset:request.offset,limit:request.limit});
    if(request.op==='job')return journal.get(request.id)||fail('Requête inconnue');
    if(request.op==='recover-gemini')return recoverGeminiJob(request);
    if(['gemini-draft-inspect','gemini-draft-clear','gemini-model-status','gemini-model-options'].includes(request.op))return geminiDraftJob(request);
    if(['read','download'].includes(request.op))return transferJob(request);
    if(request.op!=='send')fail('Opération inconnue');
    const {account,text,id}=request;
    if(!enabled.includes(account))fail('Ce compte n’est pas activé dans le pont pilote');
    const isGemini=account===GEMINI_ACCOUNT;
    if(isGemini&&typeof gemini!=='function')fail('Envoi Gemini indisponible');
    const newChat=request.newChat===true;
    const targetUrl=isGemini?geminiChatUrl(request.url,newChat):
      newChat&&request.url==='https://claude.ai/new'?request.url:sanitizeChat({url:request.url,title:'Bridge'},account)?.url;
    if(!targetUrl)fail(isGemini?'Lien de conversation Gemini invalide':'Lien de conversation Claude invalide');
    if(typeof text!=='string'||!text.trim()||text.length>20000)fail('Message vide ou trop long (20 000 caractères maximum)');
    if(typeof id!=='string'||!/^[a-zA-Z0-9._-]{1,100}$/.test(id))fail('Identifiant de requête obligatoire');
    const model=isGemini?request.model:undefined;
    const hash=sendHash(account,targetUrl,text,newChat,model);
    const existing=journal.get(id);
    if(existing){if(existing.hash!==hash)fail('Identifiant déjà utilisé pour un autre message');return existing;}
    if(isGemini&&(!new Set(['Helium','Neon','Carbon','Hydrogen','Pro','Fast','Thinking','Deep Think']).has(model)))fail('Préciser le modèle Gemini exact avant tout nouvel envoi','model_required');
    if(isBusy(account))fail('Une requête est déjà en cours sur ce compte','busy');
    const job={id,account,url:targetUrl,hash,...(model?{model}:{}),status:'queued',createdAt:Date.now()};jobs.push(job);save();
    const geminiDestination=url=>geminiChatUrl(url)&&(job.url===url||(newChat&&job.url===targetUrl));
    Promise.resolve().then(()=>(isGemini?gemini:execute)({account,url:targetUrl,text,newChat,...(model?{model}:{})},(phase,details={})=>{
      if(phase==='waiting_confirmed' && isGemini && newChat && geminiChatUrl(job.url)) {
        job.status='waiting'; job.confirmation='matched_user_turn';
      } else if(phase)job.status=phase;
      const target=isGemini?(geminiDestination(details.url)?details.url:null):sanitizeChat({title:'Bridge',url:details.url},account)?.url;
      if(target)job.url=target;
      if(isGemini&&(phase==='waiting'||target))job.submission='attempted';
      save();
    }))
      .then(result=>{
        if(isGemini&&!geminiDestination(result.url))throw Object.assign(new Error('Destination finale Gemini non confirmée'),{code:'uncertain',phase:'waiting',submission:'attempted'});
        if(isGemini&&(typeof result.text!=='string'||!result.text.trim()))
          throw Object.assign(new Error('Aucun texte Gemini récupéré ; aucun fichier livré'),{code:'uncertain',phase:'waiting',submission:'attempted'});
        job.status='done';job.response=result.text;job.url=result.url||job.url;
      })
      .catch(error=>{job.status=error.code==='uncertain'?'uncertain':'error';
        if(isGemini&&job.confirmation==='matched_user_turn'&&error.responseObservation==='image_visible_not_retrieved')
          job.responseObservation=error.responseObservation;
        job.error=error.message;job.phase=error.phase;job.submission=error.submission;if(/^[a-z_]{1,60}$/.test(error.code||''))job.diagnosticCode=error.code;})
      .finally(()=>{job.finishedAt=Date.now();save();});
    return job;
  }
  async function geminiDraftJob({op,account,sha256}){
    if(account!==GEMINI_ACCOUNT||!enabled.includes(account)||typeof manageGeminiDraft!=='function')fail('Gestion des brouillons Gemini indisponible');
    if(isBusy(account))fail('Une requête est déjà en cours sur ce compte','busy');
    recoveringGemini=true;
    try{
      if(op==='gemini-model-status'||op==='gemini-model-options')return await manageGeminiDraft({action:op==='gemini-model-status'?'model-status':'model-options'});
      const snapshot=await manageGeminiDraft({action:'inspect'});
      if(!geminiChatUrl(snapshot.url,snapshot.url===GEMINI_NEW)||typeof snapshot.text!=='string'||snapshot.text.length>20000)fail('Brouillon non vérifiable');
      const hash=createHash('sha256').update(JSON.stringify({url:snapshot.url,text:snapshot.text})).digest('hex');
      if(op==='gemini-draft-inspect')return {...snapshot,sha256:hash};
      if(sha256!==hash||!snapshot.text)fail('Brouillon différent ou vide ; inspecter de nouveau','draft_changed');
      // Keep the authorized text recoverable on this computer only, never in the journal.
      const drafts=path.join(directory,'draft-backups');fs.mkdirSync(drafts,{recursive:true,mode:0o700});
      fs.chmodSync(drafts,0o700);
      const backup=path.join(drafts,randomUUID()+'.json');
      fs.writeFileSync(backup,JSON.stringify(snapshot),{mode:0o600,flag:'wx'});
      const cleared=await manageGeminiDraft({action:'clear',url:snapshot.url,text:snapshot.text});
      if(!cleared.cleared)fail('Effacement non confirmé');
      return {cleared:true,sha256:hash,backup:path.basename(backup)};
    }finally{recoveringGemini=false;}
  }
  async function recoverGeminiJob({id,account,text,chat}){
    if(account!==GEMINI_ACCOUNT||!enabled.includes(account)||typeof recoverGemini!=='function')fail('Récupération Gemini indisponible');
    const job=journal.get(id);
    if(!job||job.account!==account||job.status!=='uncertain'||job.submission!=='attempted'||
      typeof text!=='string'||!text.trim()||text.length>20000||
      job.hash!==sendHash(account,GEMINI_NEW,text,true,job.model)||
      (job.url!==GEMINI_NEW&&!geminiChatUrl(job.url)))fail('Requête Gemini non admissible à la récupération');
    if(chat!==undefined && (!geminiChatUrl(chat) || (job.url!==GEMINI_NEW && chat!==job.url)))fail('Lien de récupération incompatible avec le job','unexpected_url');
    if(isBusy(account))fail('Une requête est déjà en cours sur ce compte','busy');
    recoveringGemini=true;
    try{return await recoverGemini({url:chat??job.url,text});}
    finally{recoveringGemini=false;}
  }
  function transferJob(request){
    if(request.account===GEMINI_ACCOUNT)fail('Lecture et téléchargement Gemini indisponibles');
    if(typeof transfer!=='function')fail('Lecture non disponible dans cette version');
    const {id,account}=request;
    if(!enabled.includes(account))fail('Compte non activé');
    if(typeof id!=='string'||!/^[a-zA-Z0-9._-]{1,100}$/.test(id))fail('Identifiant de requête obligatoire');
    let source,artifact;
    if(request.op==='download'){
      source=journal.get(request.readId);
      if(!source||source.kind!=='read'||source.status!=='done'||source.account!==account)fail('Lecture terminée du même compte obligatoire');
      const snapshot=JSON.parse(fs.readFileSync(source.result.snapshot,'utf8'));
      artifact=snapshot.artifacts.find(a=>a.id===request.artifactId);
      if(!artifact)fail('Pièce jointe inconnue');
    }
    const chat=sanitizeChat({url:source?.url||request.url,title:'Lecture'},account);
    if(!chat)fail('Lien de conversation Claude invalide');
    const hash=createHash('sha256').update(JSON.stringify({kind:request.op,account,url:chat.url,readId:request.readId,artifactId:request.artifactId})).digest('hex');
    const existing=journal.get(id);
    if(existing){if(existing.hash!==hash)fail('Identifiant déjà utilisé');return existing;}
    if(jobs.some(j=>j.account===account&&!['done','error','uncertain'].includes(j.status)))fail('Une requête est déjà en cours sur ce compte','busy');
    const output=path.join(directory,request.op==='read'?'exports':'downloads',id);
    fs.mkdirSync(output,{recursive:true,mode:0o700});fs.chmodSync(path.dirname(output),0o700);fs.chmodSync(output,0o700);
    const job={id,kind:request.op,account,url:chat.url,hash,status:'queued',createdAt:Date.now()};jobs.push(job);save();
    Promise.resolve().then(()=>transfer({op:request.op,account,url:chat.url,artifact,directory:output},phase=>{if(phase)job.status=phase;save();}))
      .then(result=>{
        if(request.op==='read'){
          const snapshot=path.join(output,'snapshot.json'),markdown=path.join(output,'conversation.md');
          fs.writeFileSync(snapshot,JSON.stringify(result,null,2),{mode:0o600,flag:'wx'});
          fs.writeFileSync(markdown,'# '+result.title+'\n\n'+result.url+'\n\n> Export du DOM chargé ; exhaustivité non garantie.\n\n'+result.messages.map(m=>'## '+m.role+'\n\n'+m.text).join('\n\n'),{mode:0o600,flag:'wx'});
          job.result={snapshot,markdown,messages:result.messages.length,coverage:result.coverage,artifacts:result.artifacts.map(({id,kind,label})=>({id,kind,label}))};
        }else job.result=result;
        job.status='done';
      }).catch(error=>{job.status='error';job.error=error.message;})
      .finally(()=>{job.finishedAt=Date.now();save();});
    return job;
  }
  async function listen(){
    if(fs.existsSync(socketPath)){
      const active=await new Promise((resolve,reject)=>{const probe=net.connect(socketPath);probe.on('connect',()=>{probe.destroy();resolve(true);});probe.on('error',e=>['ECONNREFUSED','ENOENT'].includes(e.code)?resolve(false):reject(e));});
      if(active)throw new Error('Un pont Deck fonctionne déjà');
      if(!fs.lstatSync(socketPath).isSocket())throw new Error('Chemin du socket occupé par un fichier');
      fs.unlinkSync(socketPath);
    }
    server=net.createServer(client=>{
      let data='',bytes=0,handled=false;client.setEncoding('utf8');client.setTimeout(10000,()=>client.destroy());client.on('error',()=>{});
      client.on('data',async chunk=>{
        if(handled)return;bytes+=Buffer.byteLength(chunk);if(bytes>100000){handled=true;client.end(JSON.stringify({ok:false,error:'Requête trop longue'})+'\n');return;}
        data+=chunk.toString('utf8');if(!data.includes('\n'))return;handled=true;
        try{const value=JSON.parse(data.split('\n')[0]);if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Requête invalide');if(value.op==='recover-gemini')client.setTimeout(38000);client.end(JSON.stringify({ok:true,result:await dispatch(value)})+'\n');}
        catch(error){client.end(JSON.stringify({ok:false,error:error.message,code:error.code||'invalid'})+'\n');}
      });
    });
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(socketPath,()=>{fs.chmodSync(socketPath,0o600);resolve();});});
    save();
    return socketPath;
  }
  return {listen,dispatch,socketPath,isBusy,close(){closed=true;server?.close();}};
}
module.exports={createLocalBridge};
