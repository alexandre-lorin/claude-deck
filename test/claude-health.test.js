const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyNotices, mergeHealth } = require('../src/claude-health');

test('detects exhausted usage in French and English and keeps the announced reset time', () => {
  for (const notice of ['5-hour limit reached - resets 4:30 PM', "You've hit your limit for Claude messages", 'Limite de 5 heures atteinte — réinitialisation à 11:30', 'Crédits épuisés', 'You are out of credits', 'Vous avez utilisé 100 % de votre limite hebdomadaire']) {
    assert.equal(classifyNotices([notice]).level, 'limited', notice);
  }
  assert.equal(classifyNotices(['5-hour limit reached - resets 4:30 PM']).reset, '4:30 PM');
  assert.equal(classifyNotices(['Limite de 5 heures atteinte — réinitialisation à 11:30']).reset, '11:30');
});
test('distinguishes approaching usage, context length, service overload and remaining percentage', () => {
  for (const notice of ['Approaching 5-hour limit', 'Vous avez utilisé 75 % de votre limite hebdomadaire']) assert.equal(classifyNotices([notice]).level, 'warning');
  for (const notice of ['Your conversation has reached its length limit', 'Votre message dépassera la limite de longueur pour cette conversation', 'Claude is overloaded', '75% remaining', 'Upgrade your plan', 'Limite quotidienne : 100 messages']) assert.equal(classifyNotices([notice]).level, 'unknown', notice);
  assert.equal(classifyNotices(['5-hour limit reached', 'Approaching weekly limit']).level, 'limited');
});
test('a missing notice does not silently turn an exhausted account green', () => {
  const limited = classifyNotices(['Usage limit reached']);
  const next = mergeHealth(limited, classifyNotices([]));
  assert.equal(next.level, 'limited'); assert.equal(next.stale, true);
  assert.equal(mergeHealth(next, limited).stale, false);
});
test('reported limits become stale without fresh evidence instead of staying red forever',()=>{
  assert.equal(classifyNotices([]).label,'Quota inconnu');
  const now=Date.now(),report={level:'limited',label:'Refus observé',source:'response',reset:'',observedAt:now};
  assert.equal(mergeHealth(report,classifyNotices([]),now).stale,false);
  assert.equal(mergeHealth(report,classifyNotices([]),now+301000).stale,true);
  assert.equal(mergeHealth({...report,stale:true},classifyNotices([]),now).stale,true);
  assert.equal(mergeHealth({...report,observedAt:undefined},classifyNotices([]),now).stale,true);
  assert.equal(mergeHealth(report,classifyNotices(['Usage limit reached']),now+301000).stale,false);
});
test('only a refused generation request is treated as a transport limit',()=>{
  const {healthFromResponse}=require('../src/claude-health');
  const request={method:'POST',statusCode:429,url:'https://claude.ai/api/organizations/fake/chat_conversations/fake/completion'};
  assert.equal(healthFromResponse(request).source,'response');
  for(const change of [{method:'GET'},{statusCode:200},{statusCode:403},{statusCode:500},{url:'https://claude.ai/api/telemetry'},{url:'https://example.com/api/fake/completion'}])assert.equal(healthFromResponse({...request,...change}),null);
});

test('recognizes depleted messages without requiring the word quota',()=>{
  for(const notice of ['You are out of messages','No messages remaining','Il ne vous reste plus de messages',"Vous n’avez plus de crédits",'0 messages left'])assert.equal(classifyNotices([notice]).level,'limited',notice);
});
test('remaining messages, upsells and negated limits never mean exhausted',()=>{
  for(const notice of ['10 messages left','100 messages remaining','Usage limit not reached','Limite non atteinte','Votre limite n’est pas atteinte','Plus de messages avec Pro'])assert.equal(classifyNotices([notice]).level,'unknown',notice);
});
test('extracts reset times with accented French endings and spaced hours',()=>{
  assert.equal(classifyNotices(['Limite atteinte. Réinitialisée à 19:30']).reset,'19:30');
  assert.equal(classifyNotices(['Limite atteinte. Réinitialisation à 19 h 30']).reset,'19 h 30');
});

test('manual limits remain explicit until cleared even after restart or passive checks',()=>{
  const manual={level:'limited',label:'Limite signalée',source:'user',stale:true,observedAt:1};
  for(const notice of [[],['Usage limit reached'],['Approaching 5-hour limit']]){
    const next=mergeHealth(manual,classifyNotices(notice),Date.now());
    assert.equal(next.source,'user');assert.equal(next.level,'limited');assert.equal(next.stale,false);
  }
});
