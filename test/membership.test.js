import assert from 'node:assert/strict';
import test from 'node:test';

test('expires Pro, preserves Special, and records each verified charge once',async()=>{
  process.env.PRO_STARS='50';process.env.SPECIAL_STARS='250';process.env.DATABASE_PATH=':memory:';
  const [{createMembership},{createDatabase}]=await Promise.all([import('../membership.js'),import('../database.js')]);
  const db=await createDatabase();
  await db.exec(`CREATE TABLE appearances(player TEXT PRIMARY KEY,mode TEXT NOT NULL,palette TEXT NOT NULL,transparency INTEGER NOT NULL);
    INSERT INTO appearances VALUES ('legacy','light','emerald',24),('customized','light','blue',24);`);
  let now=Date.now();const membership=await createMembership(db,()=>now);
  assert.deepEqual({...await membership.appearance('legacy')},{mode:'dark',palette:'obsidian',transparency:24});
  assert.deepEqual({...await membership.appearance('customized')},{mode:'light',palette:'blue',transparency:24});
  assert.deepEqual(await membership.appearance('101'),{mode:'dark',palette:'obsidian',transparency:24});
  await membership.setAppearance('101','dark','blue',42);await membership.setAppearance('101','light','blue');
  assert.deepEqual({...await membership.appearance('101')},{mode:'light',palette:'blue',transparency:42});
  const pro=await membership.newInvoice('101','pro');const payment={user:101,amount:50,currency:'XTR',charge:'first-charge'};
  assert.equal(await membership.validateCheckout(pro,{...payment,user:102}),false);assert.equal(await membership.validateCheckout(pro,payment),true);
  assert.equal(await membership.fulfill(pro,{...payment,currency:'USD'}),null);assert.equal(await membership.fulfill(pro,payment),'101');assert.equal(await membership.fulfill(pro,payment),null);
  const month=30*86400000;assert.deepEqual(await membership.planStatus('101'),{tier:'pro',until:now+month,trial:false});
  const renewal=await membership.newInvoice('101','pro');assert.equal(await membership.validateCheckout(renewal,{...payment,charge:'renewal'}),false);assert.equal(await membership.fulfill(renewal,{...payment,charge:'renewal'}),null);
  now+=month;assert.equal((await membership.planStatus('101')).tier,'free');
  const special=await membership.newInvoice('101','special');assert.equal(await membership.fulfill(special,{...payment,amount:250,charge:'lifetime'}),'101');
  now+=100*month;assert.deepEqual(await membership.planStatus('101'),{tier:'special',until:null,trial:false});
  const singleUse=await membership.createCode('admin','pro');assert.equal(await membership.redeemCode('303',singleUse),true);assert.equal(await membership.redeemCode('404',singleUse),false);assert.equal(await membership.deleteCode(singleUse),true);assert.equal((await membership.codes()).some(entry=>entry.code===singleUse),false);
  assert.equal(await membership.startTrial('202'),true);assert.equal((await membership.planStatus('202')).trial,true);assert.equal(await membership.startTrial('202'),false);await db.close();
});
