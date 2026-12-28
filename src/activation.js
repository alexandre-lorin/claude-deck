const {chatUrl,composerAction}=require('./claude-composer');
const {sendAndRead}=require('./claude-bridge-adapter');
async function sendActivation(wc,targetUrl,text,onProgress=()=>{}){
  const url=chatUrl(targetUrl);
  if(typeof text!=='string'||!text.trim())throw new Error('Message d’activation vide');
  const phases={loading:'Chargement du chat',sending:'Envoi du message',waiting:'Attente de la réponse finale'};
  const result=await sendAndRead(wc,{url,text:text.trim()},phase=>onProgress({phase:phases[phase]||phase,attempted:phase==='sending'||phase==='waiting'}));
  // Le bouton conserve la confirmation et l’état de quota, jamais le texte du chat.
  return {ready:true,health:result.health};
}
module.exports={chatUrl,sendActivation,composerAction};
