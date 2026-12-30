import test from 'node:test';
import assert from 'node:assert/strict';
import {AWAY_DELAY_MS,newRoom,applyAction,awayDeadline,lostTurns,describeTransition} from '../game.js';
const members=['a','b','c'].map(uid=>({uid,name:uid.toUpperCase(),online:true}));
function step(s,type,actor=s.current,now=1000,extra={},dice){
  return applyAction(s,{type,rev:s.rev,...extra},actor,{host:'a',members,now,roll:dice?()=>dice:undefined});
}
function start(settings={}){
  return step(newRoom({entry:0,...settings}),'start','a');
}
function bank(s,now=1000){
  s=step(s,'roll',s.current,now,{},[1,2,3,4,6,6]);
  return step(s,'bank',s.current,now,{indices:[0]});
}
const p=(s,uid)=>s.players.find(x=>x.uid===uid);
const skip=(s)=>step(s,'skipAway','a',awayDeadline(s));
test('only an away player has an eight-second timer, and only the host can expire it',()=>{
  let s=start();
  assert.equal(awayDeadline(s),null);
  s=step(s,'away','b',1000);
  assert.equal(awayDeadline(s),null);
  s=bank(s,2000);
  assert.equal(s.current,'b');assert.equal(awayDeadline(s),2000+AWAY_DELAY_MS);
  assert.throws(()=>step(s,'skipAway','a',9999),/timer/);
  assert.throws(()=>step(s,'skipAway','c',10000),/host/);
  assert.throws(()=>step(s,'roll','b',2001,{},[1,2,3,4,6,6]),/back/);
  s=skip(s);
  assert.equal(s.current,'c');assert.equal(lostTurns(p(s,'b')),1);
  assert.equal(p(s,'b').score,0);assert.equal(p(s,'b').farkleStreak,0);
  assert.equal(s.history[0].kind,'Away');
});
test('returning before expiry keeps normal turn and cancels timeout',()=>{
  let s=start();
  s=step(s,'away','a',1000);
  assert.equal(awayDeadline(s),9000);
  s=step(s,'back','a',8999);
  assert.equal(s.current,'a');assert.equal(lostTurns(p(s,'a')),0);
  assert.equal(awayDeadline(s),null);
  assert.throws(()=>step(s,'skipAway','a',9000),/timer/);
  assert.equal(bank(s,9001).current,'b');
});
test('two missed turns become two consecutive bonus turns after next normal turn',()=>{
  let s=step(start(),'away','b');
  s=skip(bank(s,2000));s=bank(s,11000);s=skip(bank(s,12000));
  assert.equal(s.current,'c');assert.equal(lostTurns(p(s,'b')),2);
  s=step(s,'back','b',21000);
  assert.equal(s.current,'c');
  s=bank(s,22000);s=bank(s,23000);
  assert.equal(s.current,'b');assert.equal(Boolean(s.turn.makeup),false);
  s=bank(s,24000);assert.equal(s.current,'b');assert.ok(s.turn.makeup);
  assert.equal(lostTurns(p(s,'b')),2);
  s=bank(s,25000);assert.equal(s.current,'b');assert.ok(s.turn.makeup);
  assert.equal(lostTurns(p(s,'b')),1);
  s=bank(s,26000);assert.equal(s.current,'c');assert.equal(lostTurns(p(s,'b')),0);
  assert.equal(p(s,'b').score,300);
});
test('going away again during an untouched makeup turn preserves, not duplicates, credit',()=>{
  let s=step(start(),'away','b');s=skip(bank(s,2000));
  s=step(s,'back','b',11000);s=bank(s,12000);s=bank(s,13000);s=bank(s,14000);
  assert.equal(s.current,'b');assert.ok(s.turn.makeup);
  s=step(s,'away','b',15000);s=skip(s);
  assert.equal(s.current,'c');assert.equal(lostTurns(p(s,'b')),1);
});
test('played-away turn banks eligible saved points without credit or discards unbankable points',()=>{
  for(const entry of [0,500]){
    let s=start({entry});
    s=step(s,'roll','a',1000,{},[1,2,3,4,6,6]);
    s=step(s,'save','a',1100,{indices:[0]});
    s=step(s,'away','a',1200);s=skip(s);
    assert.equal(s.current,'b');
    assert.equal(p(s,'a').score,entry===0?100:0);
    assert.equal(lostTurns(p(s,'a')),0);
  }
  let s=step(start(),'roll','a',1000,{},[1,2,3,4,6,6]);
  s=skip(step(s,'away','a',1200));
  assert.equal(p(s,'a').score,0);assert.equal(lostTurns(p(s,'a')),0);
});
test('all away stops timer and no turns accumulate until somebody returns',()=>{
  let s=start();
  for(const uid of ['a','b','c'])s=step(s,'away',uid);
  assert.equal(awayDeadline(s),null);
  assert.throws(()=>step(s,'skipAway','a',1000000),/timer/);
  assert.equal(lostTurns(p(s,'a')),0);
  s=step(s,'back','c',20000);
  assert.equal(awayDeadline(s),28000);
  s=skip(s);assert.equal(lostTurns(p(s,'a')),1);assert.equal(s.current,'b');
  s=skip(s);assert.equal(s.current,'c');assert.equal(lostTurns(p(s,'b')),1);
});
test('final round waits for missed turns, then awards winner fairly',()=>{
  let s=start({target:100});
  s=step(s,'away','b');
  s=bank(s,2000);assert.equal(s.finalTriggered,true);
  s=skip(s);
  s=step(s,'roll','c',11000,{},[2,2,3,3,4,6]);
  s=step(s,'resolveFarkle','a',s.turn.resolveAt);
  assert.equal(s.phase,'playing');assert.equal(s.catchupOnly,true);
  assert.equal(s.current,null);assert.equal(lostTurns(p(s,'b')),1);
  s=step(s,'back','b',15000);
  assert.equal(s.current,'b');assert.equal(s.turn.makeup,true);
  s=step(s,'roll','b',16000,{},[1,2,3,4,5,6]);
  s=step(s,'bank','b',17000,{indices:[0,1,2,3,4,5]});
  assert.equal(s.phase,'finished');assert.deepEqual(s.winners,['b']);
  assert.equal(lostTurns(p(s,'b')),0);
});
test('instant ending stays instant despite earned turns; rematch resets away status',()=>{
  let s=step(start({ending:'instant',target:200}),'away','b');
  s=skip(bank(s,2000));s=bank(s,11000);s=bank(s,12000);
  assert.equal(s.phase,'finished');
  s=step(s,'rematch','a',13000);
  s=step(s,'start','a',14000);
  assert.ok(s.players.every(x=>!x.away&&!lostTurns(x)));
});
test('Farkle consumes a makeup turn and never counts a temporary skip as a Farkle',()=>{
  let s=step(start({farklePenalty:100}),'away','b');
  s=skip(bank(s,2000));s=step(s,'back','b',11000);
  s=bank(s,12000);s=bank(s,13000);s=bank(s,14000);
  assert.ok(s.turn.makeup);
  s=step(s,'roll','b',15000,{},[2,2,3,3,4,6]);
  s=step(s,'resolveFarkle','a',s.turn.resolveAt);
  assert.equal(s.current,'c');assert.equal(lostTurns(p(s,'b')),0);
  assert.equal(p(s,'b').farkleStreak,1);
});
test('away updates do not alter dice, invalidate in-flight dice actions, or replay animations',()=>{
  let s=start();
  const rolled=step(s,'roll','a',1000,{},[1,2,3,4,6,6]);
  const away=step(rolled,'away','b',1001);
  assert.deepEqual(away.turn,rolled.turn);
  assert.equal(away.gameplayRev,rolled.rev);
  assert.deepEqual(describeTransition(rolled,away,'c'),{roll:null,notices:[]});
  assert.ok(describeTransition(s,away,'c').roll);
  s=step(away,'bank','a',1002,{rev:rolled.rev,indices:[0]});
  assert.equal(p(s,'a').score,100);
});
test('stale status requests only apply to same game and status cannot change other players',()=>{
  let s=start();const startRev=s.rev;
  s=bank(s);
  s=step(s,'away','c',1001,{rev:startRev,target:'b'});
  assert.equal(p(s,'c').away,true);assert.equal(p(s,'b').away,false);
  s=step(s,'restart','a');s=step(s,'start','a');
  assert.throws(()=>step(s,'away','c',1100,{rev:startRev}),/changed/);
});
test('Farkle score remains visible during the animation and drops at reveal',async()=>{
  const {visibleTurnPoints}=await import('../game.js');
  let s=start();
  s=step(s,'roll','a',1000,{},[1,2,3,4,6,6]);
  s=step(s,'save','a',1100,{indices:[0]});
  s=step(s,'roll','a',1200,{},[2,2,3,4,6]);
  assert.equal(s.turn.points,0);
  assert.equal(visibleTurnPoints(s,true),100);
  assert.equal(visibleTurnPoints(s,false),0);
  s=step(s,'resolveFarkle','a',s.turn.resolveAt);
  assert.equal(visibleTurnPoints(s,false),0);
});
