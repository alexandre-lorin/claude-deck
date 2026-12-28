const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {sanitizeChat}=require('./chat-search');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function bounded(promise,ms=30000){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Délai de lecture dépassé')),ms);})]);}finally{clearTimeout(timer);}}
// Runs in the isolated Claude page. Never touches the composer or the sidebar index.
function capturePage(){
  const visible=e=>!!e.getClientRects().length;
  const nodes=[...document.querySelectorAll('[data-testid="user-message"],[data-testid="assistant-message"],[data-message-author-role],.font-claude-message')].filter(e=>!e.closest('nav,aside'));
  const roots=nodes.filter(e=>!nodes.some(other=>other!==e&&other.contains(e)));
  const messages=roots.map(e=>({role:e.getAttribute('data-message-author-role')||(/user/.test(e.getAttribute('data-testid')||'')?'user':'assistant'),text:(e.innerText||e.textContent||'').trim()})).filter(m=>m.text);
  const artifacts=[];
  for(const a of document.querySelectorAll('main a[href], [data-testid*="message"] a[href], .font-claude-message a[href]')){
    if(a.closest('nav,aside'))continue;
    try{const u=new URL(a.href,location.href);if(u.origin===location.origin&&/^\/api\/.*\/(files|attachments)\//.test(u.pathname))artifacts.push({kind:'link',href:u.href,label:(a.innerText||a.getAttribute('download')||'Fichier').trim().slice(0,200)});}catch{}
  }
  for(const b of document.querySelectorAll('button')){
    const label=(b.getAttribute('aria-label')||b.innerText||'').trim();
    if(visible(b)&&!b.closest('nav,aside')&&/^(download|télécharger)(\b|\s)/i.test(label))artifacts.push({kind:'button',label:label.slice(0,200)});
  }
  return {url:location.href,title:document.title,messages,artifacts,streaming:[...document.querySelectorAll('button[aria-label*="Stop"],button[aria-label*="Arrêter"]')].some(visible)};
}
function normalizeSnapshot(raw,target){
  const chat=sanitizeChat({url:raw.url,title:raw.title||'Conversation'},'');
  if(!chat||chat.url!==target)throw new Error('Conversation inaccessible : connexion ou accès à vérifier');
  if(!Array.isArray(raw.messages)||!raw.messages.length)throw new Error('Aucun message chargé ; export refusé plutôt qu’un faux succès');
  let remaining=1000000;
  const messages=raw.messages.slice(-1000).reverse().map(m=>{const text=remaining>0?String(m.text||'').slice(-remaining):'';remaining-=text.length;return {role:m.role==='user'?'user':'assistant',text};}).filter(m=>m.text).reverse();
  const artifacts=[],seen=new Set();
  for(const a of raw.artifacts||[]){
    if(a.kind==='link'){try{const u=new URL(a.href);if(u.origin!=='https://claude.ai'||!/^\/api\/.*\/(files|attachments)\//.test(u.pathname))continue;}catch{continue;}}
    else if(a.kind!=='button')continue;
    const descriptor={kind:a.kind,label:String(a.label||'Fichier').slice(0,200),...(a.kind==='link'?{href:a.href}:{})};
    const id=createHash('sha256').update(JSON.stringify(descriptor)).digest('hex').slice(0,24);
    if(!seen.has(id)){seen.add(id);artifacts.push({id,...descriptor});}
  }
  return {version:1,url:chat.url,title:chat.title,capturedAt:new Date().toISOString(),messages,artifacts,coverage:{mode:'rendered_dom',complete:false,streaming:!!raw.streaming,truncated:raw.messages.length>1000||remaining<=0,note:'Messages présents dans le DOM uniquement ; historique virtualisé ou pièces jointes non exposées potentiellement absents.'}};
}
async function readChat(wc,request,progress){
  progress('loading');await bounded(wc.loadURL(request.url));
  let last,previous,stable=0;
  for(let attempt=0;attempt<20;attempt++){
    try{const raw=await bounded(wc.executeJavaScript(`(${capturePage.toString()})()`),5000);last=normalizeSnapshot(raw,request.url);const fingerprint=JSON.stringify([last.messages,last.artifacts]);stable=fingerprint===previous?stable+1:0;previous=fingerprint;if(!last.coverage.streaming&&stable>=2)return last;}catch(error){if(attempt===19)throw error;}
    await delay(500);
  }
  if(last)return last;
  throw new Error('Conversation non chargée');
}
function safeFilename(name){const clean=path.basename(String(name||'fichier').replace(/\\/g,'/')).replace(/[\x00-\x1f\x7f<>:"|?*]/g,'_').slice(0,180);return clean&&clean!=='.'&&clean!=='..'?clean:'fichier';}
async function downloadArtifact(wc,request,progress){
  const snapshot=await readChat(wc,request,progress);
  const artifact=snapshot.artifacts.find(a=>a.id===request.artifact.id);
  if(!artifact)throw new Error('Pièce jointe absente ou modifiée depuis la lecture ; relire la conversation');
  progress('downloading');
  return new Promise((resolve,reject)=>{
    let item,output,partial,settled=false;
    const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);wc.session.removeListener('will-download',onDownload);if(error){item?.cancel();reject(error);}else resolve(result);};
    const timer=setTimeout(()=>finish(new Error('Téléchargement sans confirmation après 120 secondes')),120000);
    function onDownload(event,candidate,source){
      if(source!==wc)return;
      if(item){event.preventDefault();return;}
      item=candidate;
      if(item.getTotalBytes()>268435456){event.preventDefault();finish(new Error('Fichier trop volumineux (256 Mio maximum)'));return;}
      try{
        output=path.join(request.directory,safeFilename(item.getFilename()));
        partial=output+'.part';const fd=fs.openSync(partial,'wx',0o600);fs.closeSync(fd);item.setSavePath(partial);
      }catch(error){event.preventDefault();finish(error);return;}
      item.on('updated',()=>{if(item.getReceivedBytes()>268435456)finish(new Error('Taille maximale dépassée'));});
      item.once('done',(_event,state)=>{
        if(state!=='completed'){finish(new Error('Téléchargement '+state+' ; aucun succès annoncé'));return;}
        try{fs.chmodSync(partial,0o600);const bytes=fs.readFileSync(partial);if(item.getTotalBytes()>0&&bytes.length!==item.getTotalBytes())throw new Error('Taille téléchargée incohérente');fs.linkSync(partial,output);fs.unlinkSync(partial);finish(null,{path:output,filename:path.basename(output),bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});}catch(error){finish(error);}
      });
    }
    wc.session.on('will-download',onDownload);
    if(artifact.kind==='link'){
      try{wc.downloadURL(artifact.href);}catch(error){finish(error);}
    }else{
      const script=`(() => {const label=${JSON.stringify(artifact.label)};const found=[...document.querySelectorAll('button')].filter(b=>b.getClientRects().length&&!b.closest('nav,aside')&&(b.getAttribute('aria-label')||b.innerText||'').trim()===label);if(found.length!==1)throw new Error('Bouton de téléchargement ambigu ou absent');found[0].click();return true;})()`;
      bounded(wc.executeJavaScript(script),5000).catch(finish);
    }
  });
}
module.exports={capturePage,normalizeSnapshot,readChat,downloadArtifact,safeFilename};
