const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chatUrl,sendActivation}=require('../src/activation');
test('activation only accepts a Claude conversation URL',()=>{
  const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';
  assert.equal(chatUrl(url+'/?x=1'),url);
  for(const other of ['https://example.com/chat/00000000-0000-0000-0000-000000000001','http://claude.ai/chat/00000000-0000-0000-0000-000000000001','https://claude.ai/login','javascript:alert(1)'])assert.throws(()=>chatUrl(other));
});
test('activation aborts before typing when the target is not ready for an authorized send',async()=>{
  const wc={loadURL:async()=>{},executeJavaScript:async()=>({error:'Un brouillon existe'}),insertText:()=>assert.fail('Do not overwrite a draft')};
  await assert.rejects(sendActivation(wc,'https://claude.ai/chat/00000000-0000-0000-0000-000000000001','dis yo'),/brouillon/);
});
test('activation waits for a correlated final reply and never returns its text to the shell',async()=>{
  const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';let sends=0;
  const health={level:'unknown'};
  const wc={loadURL:async()=>{},getURL:()=>url,executeJavaScript:async script=>{
    if(script.startsWith('(()=>{const result='))return {confirmed:true,working:false,text:'Réponse privée de test',health};
    if(script.includes(')("submit",'))sends++;
    return {ready:true};
  }};
  const result=await sendActivation(wc,url,'dis yo');assert.equal(sends,1);assert.deepEqual(result,{ready:true,health});assert.equal(result.text,undefined);
});
const vm=require('node:vm');
const {composerAction}=require('../src/claude-composer');
const {responseState}=require('../src/claude-bridge-adapter');
for(const variant of ['turn','row'])test(`reply confirmation survives virtualized ${variant} rows and ignores old remounts`,()=>{
  const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';
  function message(id,text,streaming=false){
    const attrs=variant==='turn'?{'data-turn-key':String(id)}:{'data-testid':'transcript-row','data-rs-index':String(id)};
    return {innerText:text,textContent:text,parentElement:{getAttribute:a=>attrs[a]??null,parentElement:null},getAttribute:a=>a==='data-is-streaming'?String(streaming):null,querySelector:()=>null};
  }
  let user=message(10,'dis yo'),reply=message(11,'yo');
  const button={getAttribute:a=>a==='data-testid'?'chat-input-send':null,getClientRects:()=>[{}],hasAttribute:()=>false,click:()=>{}};
  const input={tagName:'TEXTAREA',value:'dis yo',getClientRects:()=>[{}],parentElement:{querySelectorAll:()=>[button]}};
  const context=vm.createContext({location:{origin:'https://claude.ai',pathname:new URL(url).pathname},window:{},getComputedStyle:()=>({visibility:'visible'}),document:{body:{},querySelectorAll:s=>s==='textarea'?[input]:s==='button'?[button]:s==='[data-testid="user-message"]'?[user]:s==='[data-testid="assistant-message"]'?[reply]:[]}});
  assert.equal(vm.runInContext(`(${composerAction})('submit',${JSON.stringify(url)},'dis yo')`,context).ready,true);
  const state=()=>vm.runInContext(`(${responseState})(${JSON.stringify(url)},'dis yo')`,context);
  user=message(10,'dis yo');reply=message(11,'yo');
  assert.equal(state().confirmed,false);assert.equal(state().text,'');
  user=message(12,'dis yo');reply=message(13,'yo',true);
  assert.equal(state().confirmed,true);assert.equal(state().working,true);
  reply=message(13,'yo',false);
  assert.equal(state().working,false);assert.equal(state().text,'yo');
});
for(const kind of ['textarea','paragraphs'])test(`composer accepts multiline ${kind} with a file trailing newline without flattening the prompt`,()=>{
  const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';
  const text='Première ligne\r\n\r\n    code 🧪\r\n';let clicks=0;
  const leaf=text=>({nodeType:3,textContent:text});
  const p=text=>({tagName:'P',childNodes:text?[leaf(text)]:[{tagName:'BR',childNodes:[]}]});
  const button={getAttribute:a=>a==='data-testid'?'chat-input-send':null,getClientRects:()=>[{}],hasAttribute:()=>false,click:()=>clicks++};
  const input={tagName:kind==='textarea'?'TEXTAREA':'DIV',value:'Première ligne\n\n    code 🧪',childNodes:[p('Première ligne'),p(''),p('\u00a0 \u00a0 code 🧪')],getClientRects:()=>[{}],parentElement:{querySelectorAll:()=>[button]},querySelector:()=>null};
  const context=vm.createContext({location:{origin:'https://claude.ai',pathname:new URL(url).pathname},window:{},getComputedStyle:()=>({visibility:'visible'}),document:{body:{},querySelectorAll:s=>s==='button'?[button]:(kind==='textarea'?s==='textarea':s.startsWith('div.ProseMirror'))?[input]:[]}});
  const action=(name,value=text)=>vm.runInContext(`(${composerAction})(${JSON.stringify(name)},${JSON.stringify(url)},${JSON.stringify(value)})`,context);
  assert.equal(action('prepare').ready,true);
  assert.equal(action('submit').ready,true);assert.equal(clicks,1);
  assert.equal(action('prepare','Un autre message').error.startsWith('Autre brouillon'),true);
  assert.equal(action('submit','Première ligne    code 🧪').ready,false);assert.equal(clicks,1);
});

test('temporary editor refusal waits without clicking, then validates the recovered text',()=>{
  const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';
  const leaf={nodeType:3,textContent:''};let allowed=false,clicks=0;
  const button={getAttribute:a=>a==='data-testid'?'chat-input-send':null,getClientRects:()=>[{}],hasAttribute:()=>false,click:()=>clicks++};
  const input={tagName:'DIV',childNodes:[leaf],getClientRects:()=>[{}],parentElement:{querySelectorAll:()=>[button]},querySelector:()=>null,focus:()=>{}};
  const context=vm.createContext({location:{origin:'https://claude.ai',pathname:new URL(url).pathname},window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},getComputedStyle:()=>({visibility:'visible'}),document:{body:{},createRange:()=>({selectNodeContents(){}}),execCommand:()=>{if(allowed)leaf.textContent='dis yo';return allowed;},querySelectorAll:s=>s==='button'?[button]:s.startsWith('div.ProseMirror')?[input]:[]}});
  const action=kind=>vm.runInContext(`(${composerAction})('${kind}',${JSON.stringify(url)},'dis yo')`,context);
  assert.equal(action('prepare').ready,true);
  assert.equal(action('fill').code,'composer_edit_pending');assert.equal(clicks,0);assert.equal(leaf.textContent,'');
  allowed=true;assert.equal(action('fill').ready,false);assert.equal(action('fill').ready,true);assert.equal(clicks,0);
  leaf.textContent='Texte différent';assert.equal(action('fill').code,'composer_text_mismatch');assert.equal(leaf.textContent,'Texte différent');assert.equal(clicks,0);
});

test('a draft appearing between prepare and fill is preserved and diagnosed separately',()=>{
  const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';
  const button={getAttribute:a=>a==='data-testid'?'chat-input-send':null,getClientRects:()=>[{}]};
  const input={tagName:'TEXTAREA',value:'',getClientRects:()=>[{}],querySelector:()=>null,parentElement:{querySelectorAll:()=>[button]}};
  const context=vm.createContext({location:{origin:'https://claude.ai',pathname:new URL(url).pathname},window:{},getComputedStyle:()=>({visibility:'visible'}),document:{body:{},querySelectorAll:s=>s==='button'?[button]:s==='textarea'?[input]:[]}});
  const action=kind=>vm.runInContext(`(${composerAction})('${kind}',${JSON.stringify(url)},'dis yo')`,context);
  assert.equal(action('prepare').ready,true);input.value='Brouillon privé';assert.equal(action('fill').code,'draft_changed');assert.equal(input.value,'Brouillon privé');
  assert.equal(action('prepare').code,'draft_present');
});

test('foreign repeated text and late rich content are never sent or replaced',()=>{
  const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';
  let clicks=0,rich=false;
  const button={getAttribute:a=>a==='data-testid'?'chat-input-send':null,getClientRects:()=>[{}],hasAttribute:()=>false,click:()=>clicks++};
  const input={tagName:'TEXTAREA',value:'dis yo\ndis yo',getClientRects:()=>[{}],querySelector:()=>rich?{}:null,parentElement:{querySelectorAll:()=>[button]}};
  const context=vm.createContext({location:{origin:'https://claude.ai',pathname:new URL(url).pathname},window:{},getComputedStyle:()=>({visibility:'visible'}),document:{body:{},querySelectorAll:s=>s==='button'?[button]:s==='textarea'?[input]:[]}});
  const action=kind=>vm.runInContext(`(${composerAction})('${kind}',${JSON.stringify(url)},'dis yo')`,context);
  assert.equal(action('fill').code,'draft_changed');
  assert.equal(input.value,'dis yo\ndis yo');
  input.value='dis yo';assert.equal(action('fill').ready,true);
  rich=true;assert.equal(action('submit').code,'draft_rich_content');
  assert.equal(clicks,0);
});

// Native Electron covers the real ClipboardEvent path; this keeps the shared guard fast to exercise.
test('an unclaimed synthetic paste permits native recovery but preserves an intervening draft',()=>{
 const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';
 const leaf={nodeType:3,textContent:''};let allowed=false,pastes=0,clicks=0;
 const button={getAttribute:a=>a==='data-testid'?'chat-input-send':null,getClientRects:()=>[{}],hasAttribute:()=>false,click:()=>clicks++};
 const input={tagName:'DIV',childNodes:[leaf],isConnected:true,getClientRects:()=>[{}],parentElement:{querySelectorAll:()=>[button]},querySelector:()=>null,focus(){},dispatchEvent(){pastes++;return true;}};
 const context=vm.createContext({location:{origin:'https://claude.ai',pathname:new URL(url).pathname},window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},getComputedStyle:()=>({visibility:'visible'}),DataTransfer:class{setData(){}},ClipboardEvent:class{},document:{body:{},createRange:()=>({selectNodeContents(){}}),execCommand:()=>{if(allowed)leaf.textContent='dis yo';return allowed;},querySelectorAll:s=>s==='button'?[button]:s.startsWith('div.ProseMirror')?[input]:[]}});
 const action=kind=>vm.runInContext(`(${composerAction})('${kind}',${JSON.stringify(url)},'dis yo')`,context);
 assert.equal(action('prepare').ready,true);assert.equal(action('fill').ready,false);assert.equal(pastes,1);
 allowed=true;assert.equal(action('fill').ready,false);assert.equal(action('fill').ready,true);assert.equal(action('submit').ready,true);assert.equal(clicks,1);
 leaf.textContent='';allowed=false;assert.equal(action('prepare').ready,true);action('fill');
 leaf.textContent='Foreign fixture draft';allowed=true;assert.equal(action('fill').code,'composer_text_mismatch');assert.equal(leaf.textContent,'Foreign fixture draft');assert.equal(clicks,1);
});
