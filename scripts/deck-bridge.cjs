#!/usr/bin/env node
const net=require('node:net'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {GEMINI_ACCOUNT,GEMINI_NEW}=require('../src/gemini-bridge-adapter');
const socketPath=process.env.DECK_BRIDGE_SOCKET||path.join(process.env.XDG_CONFIG_HOME||path.join(os.homedir(),'.config'),'claude-deck','bridge','control.sock');
function request(payload){return new Promise((resolve,reject)=>{
  const client=net.connect(socketPath);let data='';client.setEncoding('utf8');client.setTimeout(payload.op==='recover-gemini'?40000:10000,()=>client.destroy(new Error('Pont sans réponse')));
  client.on('connect',()=>client.write(JSON.stringify(payload)+'\n'));client.on('error',reject);
  client.on('data',chunk=>{data+=chunk;if(data.includes('\n')){client.end();try{const result=JSON.parse(data.split('\n')[0]);if(!result.ok)reject(Object.assign(new Error(result.error),{code:result.code}));else resolve(result.result);}catch(e){reject(e);}}});
  client.on('end',()=>{if(!data.includes('\n'))reject(new Error('Réponse incomplète du pont'));});
});}
async function main(args){
  const [op,...rest]=args;let result;
  if(op==='status'||op==='doctor'||op==='journal-stats')result=await request({op});
  else if(['gemini-draft-inspect','gemini-model-status','gemini-model-options'].includes(op) && !rest.length)result=await request({op,account:GEMINI_ACCOUNT});
  else if(op==='gemini-draft-clear' && rest.length===2 && rest[0]==='--sha256' && /^[a-f0-9]{64}$/.test(rest[1]))
    result=await request({op,account:GEMINI_ACCOUNT,sha256:rest[1]});
  else if(op==='recover-gemini' && (rest.length===4 || (rest.length===6 && rest[4]==='--chat')) && rest[0]==='--id' && rest[2]==='--file')
    result=await request({op,account:GEMINI_ACCOUNT,id:rest[1],text:fs.readFileSync(rest[3],'utf8'),...(rest.length===6?{chat:rest[5]}:{})});
  else if(op==='search'){
    const words=[],options={};for(let i=0;i<rest.length;i++){if(['--account','--limit','--offset'].includes(rest[i])&&rest[i+1])options[rest[i].slice(2)]=rest[++i];else words.push(rest[i]);}
    result=await request({op,query:words.join(' '),...options});
  }
  else if(op==='job')result=await request({op,id:rest[0]});
  else if(op==='read'||op==='download'){
    const options={};for(let i=0;i<rest.length;i++){if(rest[i]==='--wait')options.wait=true;else if(['--account','--chat','--id','--read','--artifact','--out'].includes(rest[i])&&rest[i+1])options[rest[i].slice(2)]=rest[++i];else throw new Error('Option invalide : '+rest[i]);}
    result=await request({op,account:options.account||'claude-1',url:options.chat,id:options.id||randomUUID(),readId:options.read,artifactId:options.artifact});
    console.error('Requête '+result.id);
    if(options.wait||options.out){const until=Date.now()+240000;while(!['done','error','uncertain'].includes(result.status)&&Date.now()<until){await new Promise(r=>setTimeout(r,1000));result=await request({op:'job',id:result.id});}}
    if(options.out&&result.status==='done'){
      const source=op==='download'?result.result.path:(options.out.endsWith('.json')?result.result.snapshot:result.result.markdown);
      fs.copyFileSync(source,options.out,fs.constants.COPYFILE_EXCL);fs.chmodSync(options.out,0o600);result={...result,copiedTo:path.resolve(options.out)};
    }
    if(!['done','error','uncertain'].includes(result.status)&&(options.wait||options.out))process.exitCode=3;
  }
  else if(op==='send'){
    const options={};for(let i=0;i<rest.length;i++){if(rest[i]==='--wait')options.wait=true;else if(rest[i]==='--new')options.newChat=true;else if(['--account','--chat','--text','--file','--id','--model'].includes(rest[i])&&rest[i+1])options[rest[i].slice(2)]=rest[++i];else throw new Error('Option invalide : '+rest[i]);}
    if(Boolean(options.chat)===Boolean(options.newChat)||Boolean(options.text)===Boolean(options.file))throw new Error('Préciser --chat URL ou --new, et un seul de --text ou --file');
    const text=options.file?fs.readFileSync(options.file,'utf8'):options.text;
    const account=options.account||'claude-1';
    const newUrl=account===GEMINI_ACCOUNT?GEMINI_NEW:'https://claude.ai/new';
    result=await request({op,account,url:options.newChat?newUrl:options.chat,text,newChat:options.newChat===true,id:options.id||randomUUID(),...(options.model?{model:options.model}:{})});
    if(options.wait){
      console.error('Requête '+result.id+' ; attente de la réponse…');const until=Date.now()+240000;
      while(!['done','error','uncertain'].includes(result.status)&&Date.now()<until){await new Promise(r=>setTimeout(r,1000));result=await request({op:'job',id:result.id});}
      if(!['done','error','uncertain'].includes(result.status))process.exitCode=3;
    }
  }else throw new Error('Usage : deck-bridge status | doctor | journal-stats | recover-gemini --id ID --file FICHIER [--chat URL] | gemini-model-status | gemini-model-options | gemini-draft-inspect | gemini-draft-clear --sha256 HASH | search MOTS [--account ID] [--limit N] [--offset N] | job ID | read --chat URL [--account ID] [--id ID] [--wait] [--out FICHIER.md] | download --read ID --artifact ID [--account ID] [--id ID] [--wait] [--out FICHIER] | send (--chat URL | --new) (--text TEXTE | --file FICHIER) [--account ID] [--model MODELE] [--id ID] [--wait]');
  console.log(JSON.stringify(result,null,2));
  if(result.status&&['error','uncertain'].includes(result.status))process.exitCode=2;
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{console.error(error.code==='ENOENT'?'Deck doit être ouvert pour utiliser le pont.':error.message);process.exitCode=1;});
module.exports={request};
