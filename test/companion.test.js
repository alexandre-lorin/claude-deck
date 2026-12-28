const {test}=require('node:test');const assert=require('node:assert/strict');
const {stateFor}=require('../src/companion');
test('a ready or idle page never fabricates a working companion',()=>{
 for(const status of ['ready','idle','loading'])assert.equal(stateFor({status}),'unknown');
 assert.equal(stateFor({status:'ready',activity:'working'}),'working');
 assert.equal(stateFor({status:'ready',activity:'done'}),'done');
});
test('a page error or fresh limit takes priority over old generation signals',()=>{
 assert.equal(stateFor({status:'error',activity:'working'}),'error');
 assert.equal(stateFor({status:'ready',activity:'working',health:{level:'limited',source:'user',stale:false}}),'blocked');
 assert.equal(stateFor({status:'ready',activity:'working',health:{level:'limited',stale:true}}),'working');
});

const pets=require('../assets/claude/pets.json');
test('Claude pets have five stable account palettes and valid independent poses',()=>{
 assert.deepEqual(pets.accounts.map(p=>p.account),[1,2,3,4,5]);
 assert.equal(new Set(pets.accounts.map(p=>p.color)).size,5);
 for(const pet of pets.accounts)for(const state of ['idle','working','sleeping']){
  const [x,y,right,bottom]=pet.frames[state];
  assert(x>=0&&y>=0&&right<=pets.width&&bottom<=pets.height&&right>x&&bottom>y);
 }
});
