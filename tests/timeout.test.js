import test from 'node:test';
import assert from 'node:assert/strict';
import {newRoom,applyAction,firstRollDeadline,awayDeadline,turnTimeout,FIRST_ROLL_DELAY_MS,FIRST_ROLL_WARNING_MS,AWAY_DELAY_MS,lostTurns} from '../game.js';
import {countdownSeconds,showFirstRollWarning,clampPanelPosition} from '../ui-helpers.js';
const members=['a','b','c'].map(uid=>({uid,name:uid.toUpperCase(),online:true}));
function step(s,type,actor=s.current,now=1000,extra={},dice){
  return applyAction(s,{type,rev:s.rev,...extra},actor,{host:'a',members,now,roll:dice?()=>dice:undefined});
}
const start=(settings={})=>step(newRoom({entry:0,...settings}),'start','a',1000);
const p=(s,uid)=>s.players.find(x=>x.uid===uid);
const bank=(s,now)=>step(step(s,'roll',s.current,now,{},[1,2,3,4,6,6]),'bank',s.current,now,{indices:[0]});
test('online first roll starts 15-second deadline; warning appears only at five seconds',()=>{
  const s=start();
  assert.equal(firstRollDeadline(s),1000+FIRST_ROLL_DELAY_MS);
  assert.deepEqual(turnTimeout(s),{type:'skipInactive',deadline:16000});
  assert.equal(showFirstRollWarning(16000,10999,FIRST_ROLL_WARNING_MS),false);
  assert.equal(showFirstRollWarning(16000,11000,FIRST_ROLL_WARNING_MS),true);
  assert.equal(countdownSeconds(16000,11000,15),5);
  assert.equal(countdownSeconds(16000,15001,15),1);
  assert.equal(countdownSeconds(16000,16000,15),0);
  assert.equal(countdownSeconds(16000,18000,15),0);
});
test('expiry is host-only, marks player away, and earns one missed normal turn',()=>{
  let s=start();
  assert.throws(()=>step(s,'skipInactive','a',15999),/timer/);
  assert.throws(()=>step(s,'skipInactive','b',16000),/host/);
  s=step(s,'skipInactive','a',16000);
  assert.equal(s.current,'b');assert.equal(p(s,'a').away,true);
  assert.equal(lostTurns(p(s,'a')),1);assert.equal(p(s,'a').farkleStreak,0);
  assert.equal(s.history[0].kind,'Timed out');
  assert.equal(firstRollDeadline(s),31000);
});
test('first valid roll cancels the timer even after dice are saved or hot dice',()=>{
  let s=start();
  s=step(s,'roll','a',15999,{},[1,2,3,4,5,6]);
  assert.equal(turnTimeout(s),null);
  assert.throws(()=>step(s,'skipInactive','a',20000),/timer/);
  s=step(s,'save','a',24000,{indices:[0,1,2,3,4,5]});
  assert.equal(s.turn.hot,true);assert.equal(turnTimeout(s),null);
  s=step(s,'roll','a',30000,{},[1,2,3,4,6,6]);
  assert.equal(turnTimeout(s),null);
  s=step(s,'bank','a',40000,{indices:[0]});
  assert.equal(s.current,'b');assert.equal(firstRollDeadline(s),55000);
});
test('building on previous bank counts as a first roll and disables timeout',()=>{
  let s=bank(start({steal:true}),2000);
  s=step(s,'steal','b',3000,{},[5,2,3,4,6]);
  assert.equal(turnTimeout(s),null);
  assert.equal(s.turn.played,true);
});
test('other players toggling away/back do not restart the first-roll timer',()=>{
  let s=start();
  s=step(s,'away','b',4000);
  assert.equal(firstRollDeadline(s),16000);
  s=step(s,'back','b',7000);
  assert.equal(firstRollDeadline(s),16000);
});
test('manual away keeps eight seconds, and return receives a fresh 15 seconds',()=>{
  let s=start();
  s=step(s,'away','a',4000);
  assert.equal(firstRollDeadline(s),null);
  assert.equal(awayDeadline(s),4000+AWAY_DELAY_MS);
  s=step(s,'back','a',8000);
  assert.equal(awayDeadline(s),null);assert.equal(firstRollDeadline(s),23000);
});
test('automatically away uses eight seconds on later turns; returning preserves credit',()=>{
  let s=start();
  s=step(s,'skipInactive','a',16000);
  s=bank(s,17000);s=bank(s,18000);
  assert.equal(s.current,'a');
  assert.equal(awayDeadline(s),26000);assert.equal(firstRollDeadline(s),null);
  s=step(s,'skipAway','a',26000);
  assert.equal(lostTurns(p(s,'a')),2);
  s=step(s,'back','a',27000);s=bank(s,28000);s=bank(s,29000);
  assert.equal(s.current,'a');assert.equal(firstRollDeadline(s),44000);
  s=bank(s,30000);assert.equal(s.turn.makeup,true);assert.equal(firstRollDeadline(s),45000);
  s=step(s,'skipInactive','a',45000);
  assert.equal(p(s,'a').away,true);assert.equal(lostTurns(p(s,'a')),2);
  assert.equal(s.current,'b');
});
test('all players timing out pauses rather than accumulating infinite credits',()=>{
  let s=start();
  for(let i=0;i<3;i++)s=step(s,'skipInactive','a',firstRollDeadline(s));
  assert.ok(s.players.every(x=>x.away&&lostTurns(x)===1));
  assert.equal(turnTimeout(s),null);assert.equal(s.current,'a');
  s=step(s,'back','a',50000);
  assert.equal(firstRollDeadline(s),65000);
});
test('Farkle reveal has no first-roll timer; next turn gets full 15 seconds',()=>{
  let s=step(start(),'roll','a',9000,{},[2,2,3,3,4,6]);
  assert.equal(turnTimeout(s),null);
  const reveal=s.turn.resolveAt;
  s=step(s,'resolveFarkle','a',reveal);
  assert.equal(firstRollDeadline(s),reveal+FIRST_ROLL_DELAY_MS);
});
test('offline practice and finished rooms never have first-roll timeouts',()=>{
  let s=applyAction(newRoom({entry:0}),{type:'start',rev:0},'a',{host:'a',members:[members[0]],local:true,now:1000});
  assert.equal(turnTimeout(s),null);
  s=step(start(),'end','a',2000);
  assert.equal(turnTimeout(s),null);
});
test('chat clamp keeps panel inside screen edges even after resize',()=>{
  assert.deepEqual(clampPanelPosition(-400,-100,350,300,1280,800),{x:8,y:8});
  assert.deepEqual(clampPanelPosition(1500,1000,350,300,1280,800),{x:922,y:492});
  assert.deepEqual(clampPanelPosition(200,100,350,300,1280,800),{x:200,y:100});
  assert.deepEqual(clampPanelPosition(922,492,370,300,390,400),{x:12,y:92});
  assert.deepEqual(clampPanelPosition(922,492,400,500,390,400),{x:0,y:0});
});
