const fs = require('node:fs');
const path = require('node:path');
const normalize = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function sanitizeChat(chat, account) {
  try {
    const url = new URL(chat.url);
    if (url.origin !== 'https://claude.ai' || !/^\/chat\/[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(url.pathname)) return null;
    const title = String(chat.title || '').trim().slice(0, 300);
    if (!title) return null;
    return {account, title, url: url.origin + url.pathname};
  } catch { return null; }
}
function searchChats(chats, query, limit = 80) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return chats.filter(c => terms.every(t => normalize(`${c.title} Claude ${c.account.replace('claude-', '')}`).includes(t)))
    .sort((a,b) => Number(normalize(b.title).includes(normalize(query))) - Number(normalize(a.title).includes(normalize(query))) || a.title.localeCompare(b.title, 'fr'))
    .slice(0, limit);
}
// Ne lire que les titres/liens de navigation, jamais les messages.
const snapshotScript = `(() => {
  const anchors=[...document.querySelectorAll('a[href^="/chat/"],a[href^="https://claude.ai/chat/"]')];
  const chats=anchors.map(a=>({title:a.getAttribute('aria-label')||a.textContent,url:a.href}));
  const containers=new Set();
  for(const a of anchors){let p=a.parentElement;while(p&&p!==document.body){const s=getComputedStyle(p);if(p.scrollHeight>p.clientHeight+10&&/(auto|scroll)/.test(s.overflowY)){containers.add(p);break;}p=p.parentElement;}}
  if(!containers.size&&document.scrollingElement)containers.add(document.scrollingElement);
  let bottom=true;
  for(const p of containers){if(p.scrollTop+p.clientHeight<p.scrollHeight-8)bottom=false;p.scrollTop+=Math.max(400,p.clientHeight*.85);}
  return {chats,bottom,recents:location.pathname==='/recents'};
})()`;
function createChatSearch({BrowserWindow, getAccounts, getCachePath}) {
  let loaded=false, chats=[], state={}, running=false, attempted=0, stopped=false;
  const windows=new Set(), generations=new Map();
  function load(){if(loaded)return;loaded=true;try{const cache=JSON.parse(fs.readFileSync(getCachePath(),'utf8'));const valid=new Set(getAccounts().map(a=>a.id));chats=(cache.chats||[]).filter(c=>valid.has(c.account)).map(c=>sanitizeChat(c,c.account)).filter(Boolean);state=cache.accounts||{};}catch{}}
  function save(){const file=getCachePath();fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify({version:1,chats,accounts:state}),{mode:0o600});fs.renameSync(tmp,file);}
  function merge(account, entries){const map=new Map(chats.map(c=>[c.account+'|'+c.url,c]));for(const raw of entries){const c=sanitizeChat(raw,account);if(c)map.set(account+'|'+c.url,c);}chats=[...map.values()];}
  async function scan(account){
    const generation=generations.get(account.id)||0;
    const current=()=>!stopped&&(generations.get(account.id)||0)===generation;
    const win=new BrowserWindow({show:false,width:1300,height:950,skipTaskbar:true,webPreferences:{partition:account.partition,contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,offscreen:true}});
    windows.add(win);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    state[account.id]={...state[account.id],status:'loading',error:''};
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    let timer;
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Chargement trop long')),30000);});
    try {
      await Promise.race([win.loadURL('https://claude.ai/recents'),timeout]);clearTimeout(timer);
      await wait(4000);
      let stable=0, seen=new Set(), complete=false;
      for(let pass=0;pass<150&&current();pass++){
        const result=await Promise.race([win.webContents.executeJavaScript(snapshotScript),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Historique sans réponse')),15000);})]);clearTimeout(timer);
        if(!current())return;
        if(!result.recents)throw new Error('Connexion Claude à vérifier sur ce compte');
        const before=seen.size;for(const raw of result.chats){const c=sanitizeChat(raw,account.id);if(c)seen.add(c.url);}
        merge(account.id,result.chats);state[account.id].count=seen.size;
        stable=result.bottom&&before===seen.size ? stable+1 : 0;
        if(stable>=5){complete=true;break;}
        if(pass%10===0)save();
        await wait(800);
      }
      if(!current())return;
      if(!seen.size)throw new Error('Aucune conversation trouvée ; connexion ou historique à vérifier');
      // Retirer les anciens titres/anciens chats uniquement après un relevé complet.
      if(complete)chats=chats.filter(c=>c.account!==account.id||seen.has(c.url));
      state[account.id]={status:complete?'ready':'partial',count:seen.size,updatedAt:Date.now(),error:complete?'':'Historique partiellement chargé'};
    }catch(error){if(current())state[account.id]={...state[account.id],status:'error',error:error.message};}
    finally{clearTimeout(timer);windows.delete(win);if(!win.isDestroyed())win.destroy();save();}
  }
  function refresh(){load();if(running||stopped)return;running=true;attempted=Date.now();const queue=[...getAccounts()];
    Promise.all([0].map(async()=>{while(queue.length&&!stopped)await scan(queue.shift());})).catch(()=>{}).finally(()=>{running=false;});
  }
  return {
    search(query,options){load();if(!attempted&&(!chats.length||getAccounts().some(a=>Date.now()-(state[a.id]?.updatedAt||0)>900000)))refresh();
      if(!options)return {chats:searchChats(chats,query),running,total:chats.length,accounts:state};
      const offset=options.offset===undefined?0:Number(options.offset),limit=options.limit===undefined?80:Number(options.limit);
      if(!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>500)throw new Error('Pagination invalide (limite 1 à 500)');
      if(options.account&&!getAccounts().some(a=>a.id===options.account))throw new Error('Compte inconnu');
      const filtered=chats.filter(c=>!options.account||c.account===options.account);
      const matches=String(query).trim()?searchChats(filtered,query,filtered.length):filtered.slice().sort((a,b)=>a.title.localeCompare(b.title,'fr'));
      return {chats:matches.slice(offset,offset+limit),matched:matches.length,offset,limit,nextOffset:offset+limit<matches.length?offset+limit:null,running,total:chats.length,accounts:state};},
    refresh,
    resolve(account,url){load();return chats.find(c=>c.account===account&&c.url===url);},
    clearAccount(account){load();generations.set(account,(generations.get(account)||0)+1);chats=chats.filter(c=>c.account!==account);delete state[account];save();},
    close(){stopped=true;for(const win of windows)if(!win.isDestroyed())win.destroy();windows.clear();}
  };
}
module.exports={sanitizeChat,searchChats,snapshotScript,createChatSearch};
