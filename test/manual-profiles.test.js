'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {SERVICE_ID,SERVICE,NUMBERS,profile,selectedProfiles}=require('../src/manual-profiles');
test('five intended aliases, unique local partition ids, manual only',()=>{
  const profiles=selectedProfiles([...NUMBERS]);
  assert.equal(profiles.length,5);
  assert.deepEqual(profiles.map(p=>p.manualEmail),NUMBERS.map(n=>`demo-v${n}@example.invalid`));
  assert.equal(new Set(profiles.map(p=>p.id)).size,5);
  assert.ok(profiles.every(p=>p.manualOnly&&p.custom&&p.service===SERVICE_ID&&p.service!=='claude'));
  assert.equal(SERVICE.url,'https://claude.ai/');
  assert.ok(profiles.every(p=>!('password' in p)&&!('cookie' in p)&&!('token' in p)));
});
test('selection validated and duplicates idempotent',()=>{
 assert.deepEqual(selectedProfiles([7,7,10]).map(p=>p.account),[7,10]);
 for(const x of [null,{},['7'],[6],[12],[7,8,9,10,11,7]])assert.throws(()=>selectedProfiles(x));
 assert.throws(()=>profile('7'));
});
