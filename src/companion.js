(function(root){
  const labels={unknown:'Activité non observée',working:'Génération observée',done:'Fin de génération observée',blocked:'Limite signalée',error:'Page indisponible'};
  const data=typeof module==='object'&&module.exports?require('../assets/claude/pets.json'):root.DeckClaudePets;
  const records=new Map();
  function stateFor(surface){
    if(surface?.health?.level==='limited'&&!surface.health.stale)return 'blocked';
    if(surface?.status==='error')return 'error';if(surface?.status==='loading')return 'unknown';
    return ['working','done'].includes(surface?.activity)?surface.activity:'unknown';
  }
  function create(surface){
    const state=stateFor(surface),account=data.accounts[((surface?.account||1)-1)%5];
    let record=records.get(surface.id);
    if(!record||record.state!==state)record={state,changed:Date.now()};
    clearTimeout(record.timer);records.set(surface.id,record);
    const button=document.createElement('button');button.className='claude-companion';button.dataset.state=state;button.dataset.account=String(account.account);
    const sprite=document.createElement('span');sprite.className='claude-pet-sprite';sprite.setAttribute('aria-hidden','true');button.append(sprite);
    function pose(name){
      const [left,top,right,bottom]=account.frames[name],scale=32/(right-left);
      sprite.style.width='32px';sprite.style.height=((bottom-top)*scale)+'px';
      sprite.style.backgroundSize=`${data.width*scale}px ${data.height*scale}px`;
      sprite.style.backgroundPosition=`${-left*scale}px ${-top*scale}px`;
      button.dataset.pose=name;
    }
    const sleeping=state==='done'&&Date.now()-record.changed>=45000;
    pose(sleeping?'sleeping':state==='working'?'working':'idle');
    button.title=`${surface?.label||'Claude'} · Axolotl ${account.name.toLowerCase()} · ${labels[state]}`;
    button.setAttribute('aria-label',button.title);
    if(state==='done'&&!sleeping)record.timer=setTimeout(()=>{if(button.isConnected){pose('sleeping');button.title+=' · au repos';button.setAttribute('aria-label',button.title)}},Math.max(1,45000-(Date.now()-record.changed)));
    button.onclick=()=>root.dispatchEvent(new CustomEvent('deck:companion-info',{detail:{surfaceId:surface.id,label:button.title}}));
    return button;
  }
  const api={stateFor,labels,create,palette:data.accounts};if(typeof module==='object'&&module.exports)module.exports=api;else root.ClaudeCompanion=api;
})(typeof globalThis==='object'?globalThis:this);
