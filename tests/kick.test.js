import test from 'node:test';
import assert from 'node:assert/strict';
import {newRoom,applyAction,memberKicked,kickRemaining,effectiveBans,KICK_COOLDOWN_MS} from '../game.js';
const members=['a','b','c','d'].map(uid=>({uid,name:uid.toUpperCase(),online:true}));
function step(s,type,actor=s.current,extra={},dice,m=members){
  return applyAction(s,{type,rev:s.rev,...extra},actor,{host:'a',members:m,now:1000,roll:dice?()=>dice:undefined});
}
const start=(settings={})=>step(newRoom({entry:0,...settings}),'start','a');
function bank(s,indices=[0],dice=[1,2,3,4,6,6]){
  return step(step(s,'roll',s.current,{},dice),'bank',s.current,{indices});
}
const kick=(s,uid)=>step(s,'remove','a',{target:uid});
test('kick purges banked score, earned turns, last roll, history and previous bank source',()=>{
  let s=start({steal:true});
  s=bank(s);s=bank(s);
  s.players.find(p=>p.uid==='b').lostTurns=3;
  s.receipts.b={id:'old',ok:true};
  assert.equal(s.current,'c');assert.equal(s.previous.uid,'b');
  const currentTurn=s.turn;
  s=kick(s,'b');
  assert.equal(s.banned.b,1000+KICK_COOLDOWN_MS);assert.ok(!s.players.some(p=>p.uid==='b'));
  assert.ok(!s.history.some(h=>h.uid==='b'));
  assert.equal(s.players.find(p=>p.uid==='a').score,100);
  assert.ok(s.history.some(h=>h.uid==='a'));
  assert.equal(s.previous.available,false);
  assert.equal(s.lastRoll,undefined);assert.equal(s.receipts.b,undefined);
  assert.equal(s.current,'c');assert.deepEqual(s.turn,currentTurn);
  assert.throws(()=>step(s,'steal','c'),/No roll/);
});
test('kick active player advances to correct next seat, not another kicked seat',()=>{
  let s=bank(start());
  assert.equal(s.current,'b');
  s=kick(s,'b');assert.equal(s.current,'c');assert.equal(s.turnNo,3);
  assert.deepEqual(s.players.map(p=>p.uid),['a','c','d']);
  s=bank(s);assert.equal(s.current,'d');
  s=kick(s,'d');assert.equal(s.current,'a');assert.equal(s.round,2);
  assert.deepEqual(s.players.map(p=>p.uid),['a','c']);
});
test('kick in lobby bans the member and excludes them from later rosters',()=>{
  let s=kick(newRoom(),'b');
  assert.equal(s.phase,'lobby');assert.equal(s.banned.b,1000+KICK_COOLDOWN_MS);
  s=step(s,'start','a');assert.deepEqual(s.players.map(p=>p.uid),['a','c','d']);
  assert.throws(()=>step(s,'roll','b'),/removed/);
  assert.throws(()=>kick(s,'b'),/Cannot kick/);
});
test('kick from finished game purges winner and recalculates remaining result',()=>{
  let s=start();
  s=bank(s);s=bank(s,[0,1,2,3,4,5],[1,2,3,4,5,6]);
  s=step(s,'end','a');
  assert.deepEqual(s.winners,['b']);
  s=kick(s,'b');
  assert.equal(s.phase,'finished');
  assert.deepEqual(s.winners,['a']);
  assert.ok(!s.players.some(p=>p.uid==='b'));
  assert.ok(!s.history.some(h=>h.uid==='b'));
  assert.match(s.notice,/A wins/);
});
test('kick final waiting-away player resolves remaining catch-up and excludes their points',()=>{
  const roster=members.slice(0,3);
  let s=step(newRoom({entry:0,target:100}),'start','a',{},undefined,roster);
  s=bank(s);s=step(s,'away','b');s=step(s,'skip','a');s=bank(s);
  assert.equal(s.catchupOnly,true);assert.equal(s.current,null);
  s=kick(s,'b');
  assert.equal(s.phase,'finished');
  assert.deepEqual(s.winners,['a','c']);
  assert.ok(!s.players.some(p=>p.uid==='b'));
  assert.ok(!s.history.some(h=>h.uid==='b'));
});
test('kick expires after 10 seconds, but only explicit validated re-entry restores membership',()=>{
  let s=bank(start());s=kick(s,'b');
  const until=s.banned.b;
  assert.equal(until,11000);assert.equal(kickRemaining(s,'b',10999),1);
  assert.equal(kickRemaining(s,'b',11000),0);
  assert.equal(memberKicked(s,'b',members[1]),true);
  assert.equal(memberKicked(s,'b',{...members[1],rejoinedAt:10999}),true);
  assert.equal(memberKicked(s,'b',{...members[1],rejoinedAt:11000}),false);
  assert.deepEqual(effectiveBans(s,members),{b:until});
  const returned=members.map(m=>m.uid==='b'?{...m,rejoinedAt:11000}:m);
  assert.deepEqual(effectiveBans(s,returned),{});
  assert.ok(!s.players.some(p=>p.uid==='b'));
  s=applyAction(s,{type:'joinGame',rev:s.rev},'b',{host:'a',members:returned,now:11000});
  assert.equal(s.banned.b,undefined);
  const b=s.players.find(p=>p.uid==='b');
  assert.equal(b.score,0);assert.equal(b.lostTurns,0);assert.equal(b.farkleStreak,0);
  assert.ok(!s.history.some(h=>h.uid==='b'));
  s=applyAction(s,{type:'remove',target:'b',rev:s.rev},'a',{host:'a',members:returned,now:12000});
  assert.equal(s.banned.b,22000);assert.equal(memberKicked(s,'b',returned[1]),true);
});
test('legacy permanent bans require explicit re-entry but can be reopened after the update',()=>{
  const s=newRoom();s.banned.b=true;
  assert.equal(kickRemaining(s,'b',99999),0);
  assert.equal(memberKicked(s,'b',members[1]),true);
  assert.equal(memberKicked(s,'b',{...members[1],rejoinedAt:99999}),false);
});
