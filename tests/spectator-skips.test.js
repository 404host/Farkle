import test from 'node:test';
import assert from 'node:assert/strict';
import {newRoom,applyAction,isSpectator,lostTurns} from '../game.js';
const members=['a','b','c'].map(uid=>({uid,name:uid.toUpperCase(),online:true}));
function step(s,type,actor=s.current,extra={},dice,m=members){
  return applyAction(s,{type,rev:s.rev,...extra},actor,{host:'a',members:m,now:1000,roll:dice?()=>dice:undefined});
}
const start=(settings={})=>step(newRoom({entry:0,...settings}),'start','a');
const bank=s=>step(step(s,'roll',s.current,{},[1,2,3,4,6,6]),'bank',s.current,{indices:[0]});
const player=(s,uid)=>s.players.find(p=>p.uid===uid);
test('manual host skip saves a missing regular turn without marking player away in regular play',()=>{
  let s=start();
  s=step(s,'skip','a');
  assert.equal(s.current,'b');assert.equal(lostTurns(player(s,'a')),1);
  assert.equal(player(s,'a').away,false);assert.equal(player(s,'a').farkleStreak,0);
  s=bank(s);s=bank(s);
  assert.equal(s.current,'a');assert.ok(!s.turn.makeup);
  s=bank(s);assert.equal(s.current,'a');assert.equal(s.turn.makeup,true);
  s=bank(s);assert.equal(s.current,'b');assert.equal(lostTurns(player(s,'a')),0);
  assert.equal(player(s,'a').score,200);
});
test('host skip of a started regular turn forfeits saved points but gives credit',()=>{
  let s=start();
  s=step(s,'roll','a',{},[1,2,3,4,6,6]);s=step(s,'save','a',{indices:[0]});
  s=step(s,'skip','a');
  assert.equal(player(s,'a').score,0);assert.equal(lostTurns(player(s,'a')),1);
  assert.equal(s.current,'b');
});
test('host skip during an existing catch-up turn preserves existing credit without duplication',()=>{
  let s=step(start(),'skip','a');
  s=bank(s);s=bank(s);s=bank(s);assert.equal(s.turn.makeup,true);
  s=step(s,'skip','a');assert.equal(s.current,'b');
  assert.equal(lostTurns(player(s,'a')),1);
});
test('host skips during final round pause the skipped player for explicit catch-up, not a loop',()=>{
  let s=bank(start({target:100}));assert.equal(s.finalTriggered,true);
  s=step(s,'skip','a');
  assert.equal(s.current,'c');assert.equal(player(s,'b').away,true);
  s=bank(s);
  assert.equal(s.phase,'playing');assert.equal(s.catchupOnly,true);
  assert.equal(s.current,null);assert.equal(lostTurns(player(s,'b')),1);
  s=step(s,'back','b');assert.equal(s.current,'b');assert.equal(s.turn.makeup,true);
  s=step(s,'skip','a');
  assert.equal(s.current,null);assert.equal(lostTurns(player(s,'b')),1);
  s=step(s,'back','b');s=bank(s);
  assert.equal(s.phase,'finished');assert.equal(lostTurns(player(s,'b')),0);
});
test('spectator is excluded from active gameplay, away status and host actions; lobby eligibility is separate',()=>{
  let s=start();const roster=[...members,{uid:'late',name:'Late',online:true}];
  assert.equal(isSpectator(s,'late'),true);
  for(const type of ['roll','bank','save','steal','away','back','skip','end','settings','rematch']){
    assert.throws(()=>step(s,type,'late',{},undefined,roster),/spectating/);
  }
  s=step(s,'end','a',{},undefined,roster);
  assert.equal(isSpectator(s,'late'),true);
  assert.ok(!s.winners.includes('late'));
  s=step(s,'rematch','a',{},undefined,roster);
  assert.equal(isSpectator(s,'late'),false);
  s=step(s,'start','a',{},undefined,roster);
  assert.equal(isSpectator(s,'late'),false);assert.equal(s.players.length,4);
});
