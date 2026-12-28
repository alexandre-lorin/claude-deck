const {composerAction,chatUrl}=require('./claude-composer');
const {healthScript}=require('./claude-health');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const DRAFT_SETTLE_MS=1500;
async function bounded(promise,ms=5000){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Page Claude sans réponse')),ms);})]);}finally{clearTimeout(timer);}}
function responseState(url,text){
  const current=location.origin+location.pathname.replace(/\/$/,'');
  if(current!==url&&!(url==='https://claude.ai/new'&&/^https:\/\/claude\.ai\/chat\/[a-f\d-]{36}$/i.test(current)))return {error:'La conversation a changé',code:'uncertain'};
  const attempt=window[Symbol.for('deck.activationAttempt')];
  if(!attempt)return {error:'Envoi non confirmé',code:'uncertain'};
  const visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  let working=[...document.querySelectorAll('button')].some(b=>visible(b)&&(b.getAttribute('data-testid')==='chat-input-stop'||/^(stop|arrêter|arreter)(\b|\s)/i.test(b.getAttribute('aria-label')||'')));
  const users=['[data-testid="user-message"]','[data-message-author-role="user"]'].map(s=>[...document.querySelectorAll(s)]);
  const confirmed=users.some((nodes,i)=>(attempt.fresh?attempt.fresh(nodes.at(-1),attempt.userBaseline[i],nodes.length):nodes.length>attempt.users[i])&&(attempt.matchesPrompt?attempt.matchesPrompt(nodes.at(-1)):(nodes.at(-1).innerText||nodes.at(-1).textContent||'').trim()===text.trim()));
  const responses=['[data-testid="assistant-message"]','[data-message-author-role="assistant"]','.font-claude-message'].map(s=>[...document.querySelectorAll(s)]);
  for(let i=0;i<responses.length;i++){
    const nodes=responses[i];
    if(attempt.fresh?attempt.fresh(nodes.at(-1),attempt.responseBaseline[i],nodes.length):nodes.length>attempt.responses[i]){working ||= nodes.at(-1).getAttribute('data-is-streaming')==='true';const node=nodes.at(-1).querySelector('.font-claude-message')||nodes.at(-1);return {confirmed,working,text:(node.innerText||node.textContent||'').trim().slice(0,60000)};}
  }
  return {confirmed,working,text:''};
}
async function sendAndRead(wc,{url,text,newChat=false},progress=()=>{}){
  text=String(text).replace(/\r\n?/g,'\n').trim();
  if(!text)throw new Error('Message vide');
  url=newChat&&url==='https://claude.ai/new'?url:chatUrl(url);let submitted=false;let phase='loading';
  async function action(kind,timeout){
    phase=kind;const until=Date.now()+timeout;let reason,code,draftFirstSeen;
    do{
      const script=`(()=>{const health=${healthScript};if(health.level==='limited')return {error:health.label,code:'limited',health};return (${composerAction.toString()})(${JSON.stringify(kind)},${JSON.stringify(url)},${JSON.stringify(text)});})()`;
      let result;
      try{result=await bounded(wc.executeJavaScript(script,true));}
      catch(error){if(kind==='submit')submitted=true;throw error;}
      if(result.error){
        const error=Object.assign(new Error(result.error),{code:result.code,health:result.health});
        // A remount can briefly restore an old composer before hydration finishes.
        // On these two pre-insertion outcomes composerAction did not focus or edit.
        // Give the page a short chance to settle itself; never clear a draft.
        if ((kind==='prepare' && result.code==='draft_present') ||
            (kind==='fill' && result.code==='draft_changed')) {
          const now=Date.now();
          draftFirstSeen ??= now;
          if(now<Math.min(until,draftFirstSeen+DRAFT_SETTLE_MS)){
            reason=result.error;code=result.code;await sleep(250);continue;
          }
        }
        throw error;
      }
      if(result.ready){if(kind==='submit')submitted=true;return;}
      reason=result.reason;code=result.code;await sleep(250);
    }while(Date.now()<until);
    throw Object.assign(new Error(reason||'Contrôles du chat indisponibles'),{code});
  }
  try{
    progress('loading');await bounded(wc.loadURL(url),30000);
    await action('prepare',20000);await sleep(600);await action('fill',5000);
    // Une fois le clic tenté, ne jamais réenvoyer automatiquement.
    progress('sending');await action('submit',5000);progress('waiting');phase='waiting';
    const until=Date.now()+180000;let previous='',stableSince=Date.now();
    while(Date.now()<until){
      const state=await bounded(wc.executeJavaScript(`(()=>{const result=(${responseState.toString()})(${JSON.stringify(url)},${JSON.stringify(text)});return {...result,health:${healthScript}};})()`));
      if(state.error)throw Object.assign(new Error(state.error),{code:state.code});
      if(state.health?.level==='limited')throw Object.assign(new Error('Limite Claude signalée après la tentative : vérifier le chat avant tout nouvel envoi'),{code:'uncertain'});
      if(state.text!==previous){previous=state.text;stableSince=Date.now();}
      if(state.confirmed&&!state.working&&state.text&&Date.now()-stableSince>=2000)return {text:state.text,url:chatUrl(wc.getURL()),health:state.health};
      await sleep(500);
    }
    throw Object.assign(new Error('Réponse non confirmée avant expiration ; vérifier le chat avant tout nouvel envoi'),{code:'uncertain'});
  }catch(error){error.phase=phase;error.submission=submitted?'attempted':'not_attempted';if(submitted)error.code='uncertain';throw error;}
}
module.exports={sendAndRead,responseState};
