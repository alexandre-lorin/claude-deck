'use strict';
// Local aliases for independent, user-operated login sessions. They do not
// represent verified Google/Claude accounts and are never enabled in the bridge.
const SERVICE_ID='claude-manual-profile';
const SERVICE=Object.freeze({name:'Claude · connexion manuelle',url:'https://claude.ai/',accent:'#c28668',custom:true});
const NUMBERS=Object.freeze([7,8,9,10,11]);
function profile(number) {
  if(!NUMBERS.includes(number)) throw new Error('Profil V7 à V11 requis');
  return {id:`manual-claude-v${number}`,service:SERVICE_ID,account:number,label:`Claude V${number} · manuel`,custom:true,manualOnly:true,manualEmail:`demo-v${number}@example.invalid`};
}
function selectedProfiles(numbers) {
  if(!Array.isArray(numbers)||numbers.length>NUMBERS.length||numbers.some(n=>!NUMBERS.includes(n))) throw new Error('Sélection de profils invalide');
  return [...new Set(numbers)].map(profile);
}
module.exports={SERVICE_ID,SERVICE,NUMBERS,profile,selectedProfiles};
