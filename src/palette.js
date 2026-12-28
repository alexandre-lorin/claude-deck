let items=[],filtered=[],selected=0,revision=0;
const search=document.getElementById('search'),results=document.getElementById('results'),status=document.getElementById('chat-status');
async function choose(item){
  try{if(item.chat)await window.palette.openChat(item.chat.account,item.chat.url);else await window.palette.choose(item.index);}
  catch(error){status.textContent=error.message||'Impossible d’ouvrir ce résultat';}
}
async function render(){
  const current=++revision,query=search.value.trim().toLocaleLowerCase('fr');
  const data=await window.palette.searchChats(query);
  if(current!==revision)return;
  filtered=items.filter(item=>`${item.label} ${item.hint} ${item.keywords}`.toLocaleLowerCase('fr').includes(query));
  filtered.push(...(data?.chats||[]).map(chat=>({label:chat.title,hint:chat.account.replace('claude-','Claude ')+' · Chat',chat})));
  selected=Math.max(0,Math.min(selected,filtered.length-1));results.replaceChildren();
  filtered.forEach((item,index)=>{
    const button=document.createElement('button'),label=document.createElement('span'),hint=document.createElement('small');
    button.classList.toggle('selected',index===selected);button.setAttribute('aria-selected',String(index===selected));label.textContent=item.label;hint.textContent=item.hint;
    button.append(label,hint);button.onclick=()=>choose(item);results.append(button);
  });
  if(!filtered.length){const empty=document.createElement('p');empty.className='empty';empty.textContent=data?.running?'Recherche en cours dans les comptes Claude…':'Aucun chat ou commande trouvé. Actualisez l’historique si nécessaire.';results.append(empty);}
  const errors=Object.entries(data?.accounts||{}).filter(([,s])=>s.status==='error'||s.status==='partial');
  status.textContent=`${data?.total||0} chats indexés${data?.running?' · Actualisation en cours…':''}${errors.length?' · '+errors.map(([id])=>id.replace('claude-','Claude ')).join(', ')+' à vérifier':''}`;
  status.title=errors.map(([id,s])=>`${id}: ${s.error}`).join('\n');
}
async function load(){items=await window.palette.items();await render();search.focus();}
search.oninput=()=>{selected=0;render();};
document.getElementById('close').onclick=()=>window.palette.close();
document.getElementById('refresh').onclick=async()=>{await window.palette.refreshChats();render();};
window.addEventListener('keydown',event=>{
  if(event.key==='Escape'||((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k')){event.preventDefault();window.palette.close();}
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();selected+=event.key==='ArrowDown'?1:-1;render().then(()=>results.querySelector('.selected')?.scrollIntoView({block:'nearest'}));}
  if(event.key==='Enter'&&filtered[selected]){event.preventDefault();choose(filtered[selected]);}
});
setInterval(render,2000);
window.palette.onUpdated(load);load();
