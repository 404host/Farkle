import test from 'node:test';
import assert from 'node:assert/strict';
import {newRoom,applyAction,describeTransition} from '../game.js';
const members=[{uid:'a',name:'Alex',online:true},{uid:'b',name:'Blair',online:true},{uid:'c',name:'Casey',online:true}];
const step=(s,type,actor=s.current,extra={},dice)=>applyAction(s,{type,rev:s.rev,...extra},actor,{host:'a',members,now:type==='resolveFarkle'?s.turn.resolveAt:0,roll:dice?()=>dice:undefined});
function start(settings={}){
  const lobby=newRoom({entry:0,...settings});
  return step(lobby,'start','a');
}
test('first turn and later bank produce one personalized turn notice',()=>{
  const lobby=newRoom({entry:0}),s=step(lobby,'start','a');
  assert.equal(describeTransition(lobby,s,'a').notices[0].title,'YOUR TURN!');
  assert.equal(describeTransition(lobby,s,'b').notices[0].title,'Alex’s turn');
  const roll=step(s,'roll','a',{},[1,2,3,4,6,6]);
  const bank=step(roll,'bank','a',{indices:[0]});
  assert.equal(describeTransition(roll,bank,'b').notices[0].title,'YOUR TURN!');
  assert.equal(describeTransition(roll,bank,'a').notices[0].title,'Blair’s turn');
});
test('successful roll triggers exactly one animation, even if presence or receipts update',()=>{
  const s=start(),rolled=step(s,'roll','a',{},[1,2,3,4,5,6]);
  const transition=describeTransition(s,rolled,'a');
  assert.deepEqual(transition.roll.dice,[1,2,3,4,5,6]);
  assert.equal(transition.roll.farkle,false);
  assert.deepEqual(transition.notices,[]);
  assert.deepEqual(describeTransition(rolled,{...rolled,receipts:{a:{id:'xyz'}}},'b'),{roll:null,notices:[]});
  assert.deepEqual(describeTransition(null,rolled,'b'),{roll:null,notices:[]});
});
test('Farkle accurately reports lost points and announces next player only after resolve',()=>{
  const s=start(),roll=step(s,'roll','a',{},[1,2,3,4,6,6]);
  const saved=step(roll,'save','a',{indices:[0]});
  const fail=step(saved,'roll','a',{},[2,2,3,4,6]);
  const result=describeTransition(saved,fail,'b');
  assert.equal(fail.lastRoll.lostPoints,100);
  assert.equal(result.roll.farkle,true);
  assert.deepEqual(result.notices.map(x=>x.kind),['farkle']);
  const resolved=step(fail,'resolveFarkle','a');
  const after=describeTransition(fail,resolved,'b');
  assert.deepEqual(after.notices.map(x=>x.kind),['turn']);
  assert.match(result.notices[0].body,/Alex rolled no scoring dice. 100 unbanked points lost/);
  assert.equal(after.notices[0].title,'YOUR TURN!');
  assert.equal(describeTransition(saved,fail,'a').notices[0].body.startsWith('You rolled'),true);
});
test('saving all dice emits hot dice notice; directly banking them does not',()=>{
  const s=start(),rolled=step(s,'roll','a',{},[1,2,3,4,5,6]);
  const saved=step(rolled,'save','a',{indices:[0,1,2,3,4,5]});
  const hot=describeTransition(rolled,saved,'a');
  assert.equal(hot.roll,null);
  assert.equal(hot.notices[0].kind,'hot');
  assert.match(hot.notices[0].body,/Roll six fresh dice/);
  const bank=step(rolled,'bank','a',{indices:[0,1,2,3,4,5]});
  assert.deepEqual(describeTransition(rolled,bank,'a').notices.map(x=>x.kind),['turn']);
});
test('identical successive rolls animate separately and stale rolls never replay',()=>{
  const s=start(),one=step(s,'roll','a',{},[1,2,3,4,5,6]),save=step(one,'save','a',{indices:[0,1,2,3,4,5]});
  const two=step(save,'roll','a',{},[1,2,3,4,5,6]);
  assert.notEqual(one.lastRoll.rollRev,two.lastRoll.rollRev);
  assert.ok(describeTransition(save,two,'a').roll);
  assert.equal(describeTransition(s,save,'a').roll,null);
});
test('final-turn Farkle still announces Farkle but does not announce a new turn',()=>{
  let s=start({target:100});
  let rolled=step(s,'roll','a',{},[1,2,3,4,6,6]);
  s=step(rolled,'bank','a',{indices:[0]});
  s=step(s,'roll','b',{},[2,2,3,3,4,6]);s=step(s,'resolveFarkle','a');
  const final=step(s,'roll','c',{},[2,2,3,3,4,6]);
  assert.equal(final.phase,'playing');
  assert.deepEqual(describeTransition(s,final,'c').notices.map(n=>n.kind),['farkle']);
  const resolved=step(final,'resolveFarkle','a');assert.equal(resolved.phase,'finished');
  assert.deepEqual(describeTransition(final,resolved,'c').notices,[]);
});
test('older host snapshot without rollRev still produces an announcement',()=>{
  const s=start(),rolled=step(s,'roll','a',{},[1,2,3,4,6,6]);
  delete rolled.lastRoll.rollRev;
  assert.ok(describeTransition(s,rolled,'b').roll);
});
