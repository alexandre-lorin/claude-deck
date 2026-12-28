const fs=require('node:fs');
const path=require('node:path');
const data=require('../assets/claude/pets.json');
const image='data:image/png;base64,'+fs.readFileSync(path.join(__dirname,'../assets/claude/axolotls-v1.png')).toString('base64');
const typing=require('../assets/claude/typing.json');
const typingImage='data:image/png;base64,'+fs.readFileSync(path.join(__dirname,'../assets/claude/typing-v2.png')).toString('base64');
function mount(options){
 if(location.origin!=='https://claude.ai'||document.getElementById('deck-floating-pet'))return;
 const host=document.createElement('div');host.id='deck-floating-pet';
 host.style.cssText='position:fixed;right:18px;top:25%;width:112px;height:100px;z-index:2147483000;touch-action:none;user-select:none;cursor:grab;';
 const shadow=host.attachShadow({mode:'closed'}),button=document.createElement('button'),sprite=document.createElement('span');
 button.type='button';button.title='Axolotl Claude · déplacer, cliquer pour agrandir';
 button.style.cssText='all:initial;display:flex;width:100%;height:100%;align-items:flex-end;justify-content:center;cursor:inherit;';
 sprite.style.cssText='display:block;image-rendering:pixelated;pointer-events:none;background-image:url("'+options.image+'");background-repeat:no-repeat;';
 button.append(sprite);shadow.append(button);document.documentElement.append(host);
 let state='unknown',changed=Date.now(),large=false,drag=null,moved=false;
 const account=options.account;
 window.__deckPetActivity=value=>{if(state!==value){state=value;changed=Date.now()}};
 function paint(){
  if(!host.isConnected){clearInterval(timer);delete window.__deckPetActivity;return}
  const focus=document.activeElement;
  host.style.visibility=focus?.matches('input,textarea,[contenteditable="true"]')||document.querySelector('[role="dialog"][aria-modal="true"]')?'hidden':'visible';
  const pose=state==='working'?'working':state==='done'&&Date.now()-changed>=45000?'sleeping':'idle';
  const motion=state==='working'&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const frameIndex=motion?options.typing.sequence[Math.floor((Date.now()-changed)/options.typing.duration)%options.typing.sequence.length]:0;
  const [l,t,r,b]=state==='working'?options.typing.accounts[account.account-1].frames[frameIndex]:account.frames[pose],scale=(large?156:104)/(r-l);
  host.dataset.frame=String(frameIndex);host.dataset.state=state;
  sprite.style.backgroundImage='url("'+(state==='working'?options.typingImage:options.image)+'")';
  sprite.style.width=(r-l)*scale+'px';sprite.style.height=(b-t)*scale+'px';
  sprite.style.backgroundSize=options.width*scale+'px '+options.height*scale+'px';sprite.style.backgroundPosition=-l*scale+'px '+-t*scale+'px';
  sprite.style.transform='none';
  button.setAttribute('aria-label','Claude '+account.account+' · '+({working:'génération observée',done:'fin de génération observée',unknown:'activité non observée'}[state]||state));
 }
 host.onpointerdown=e=>{if(e.button!==0)return;drag={x:e.clientX,y:e.clientY,left:host.getBoundingClientRect().left,top:host.getBoundingClientRect().top};moved=false;host.setPointerCapture(e.pointerId);e.preventDefault()};
 host.onpointermove=e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>5)moved=true;if(moved){host.style.right='auto';host.style.left=Math.max(0,Math.min(innerWidth-host.offsetWidth,drag.left+dx))+'px';host.style.top=Math.max(0,Math.min(innerHeight-host.offsetHeight,drag.top+dy))+'px'}};
 host.onpointerup=()=>{if(drag&&!moved){large=!large;host.style.width=(large?164:112)+'px';host.style.height=(large?144:100)+'px';paint()}drag=null};
 host.onpointercancel=()=>{drag=null};
 const timer=setInterval(paint,80);paint();
}
function floatingScript(account){return '('+mount.toString()+')('+JSON.stringify({image,typing,typingImage,width:data.width,height:data.height,account:data.accounts[(account-1)%5]})+')'}
module.exports={floatingScript};
