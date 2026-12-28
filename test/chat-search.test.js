const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sanitizeChat,searchChats,createChatSearch}=require('../src/chat-search');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const url='https://claude.ai/chat/00000000-0000-0000-0000-000000000001';
test('search handles accents, several words and account numbers',()=>{
  const chats=[{account:'claude-2',title:'🟢🟢 Réseau Mesh',url},{account:'claude-3',title:'Mesh Réseau',url}];
  assert.equal(searchChats(chats,'reseau mesh').length,2);
  assert.equal(searchChats(chats,'mesh Claude 2')[0].account,'claude-2');
  assert.equal(searchChats(chats,'').length,0);
  assert.equal(searchChats(chats,'inexistant').length,0);
});
test('only genuine Claude chat links are indexed, without tracking parameters',()=>{
  assert.equal(sanitizeChat({title:'Test',url:url+'?tracking=ignored'},'claude-1').url,url);
  for(const bad of ['javascript:alert(1)','https://example.com/chat/00000000-0000-0000-0000-000000000001','https://claude.ai/new','https://claude.ai/chat/'+'-'.repeat(36)])assert.equal(sanitizeChat({title:'Test',url:bad},'claude-1'),null);
});
test('same chat URL on two accounts remains distinct; resetting one account removes only its cache',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'deck-chat-search-')),file=path.join(dir,'cache.json');
  try{
    fs.writeFileSync(file,JSON.stringify({chats:[{account:'claude-1',title:'A',url},{account:'claude-2',title:'B',url}],accounts:{}}));
    const index=createChatSearch({getAccounts:()=>[{id:'claude-1'},{id:'claude-2'}],getCachePath:()=>file});
    assert.equal(index.resolve('claude-1',url).title,'A');
    assert.equal(index.resolve('claude-2',url).title,'B');
    assert.equal(index.resolve('claude-3',url),undefined);
    index.clearAccount('claude-1');
    assert.equal(index.resolve('claude-1',url),undefined);
    assert.equal(index.resolve('claude-2',url).title,'B');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('structured search filters accounts and paginates beyond 80 without dropping results',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'deck-pages-')),file=path.join(dir,'cache.json');
 const chats=Array.from({length:123},(_,i)=>({account:'claude-1',title:'Projet '+String(i).padStart(3,'0'),url}));chats.push({account:'claude-2',title:'Projet Claude 1',url});
 fs.writeFileSync(file,JSON.stringify({chats,accounts:{'claude-1':{updatedAt:Date.now()},'claude-2':{updatedAt:Date.now()}}}));
 const index=createChatSearch({getAccounts:()=>[{id:'claude-1'},{id:'claude-2'}],getCachePath:()=>file});
 try{const a=index.search('',{account:'claude-1'}),b=index.search('',{account:'claude-1',offset:80});assert.equal(a.matched,123);assert.equal(a.chats.length,80);assert.equal(a.nextOffset,80);assert.equal(b.chats.length,43);assert.equal(b.nextOffset,null);assert(b.chats.every(c=>c.account==='claude-1'));assert.throws(()=>index.search('',{limit:0}),/Pagination/);}finally{index.close();fs.rmSync(dir,{recursive:true,force:true});}
});
