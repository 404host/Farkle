import test from 'node:test';
import assert from 'node:assert/strict';
import {newRoom,applyAction,describeTransition} from '../game.js';
import {turnCueKey,contrastCueColour} from '../ui-helpers.js';
import {TurnSound} from '../turn-sound.js';
const members=[{uid:'a',name:'Alex',online:true},{uid:'b',name:'Blair',online:true}];
const step=(s,type,actor=s.current,extra={},dice)=>applyAction(s,{type,rev:s.rev,...extra},actor,{host:'a',members,now:type==='resolveFarkle'?s.turn.resolveAt:1000,roll:dice?()=>dice:undefined});
const start=(settings={})=>step(newRoom({entry:0,...settings}),'start','a');
test('own turn cue is stable across receipts, rolls and chat, but absent when away or another player acts',()=>{
  let s=start();
  const key=turnCueKey(s,'a');
  assert.ok(key);assert.equal(turnCueKey(s,'b'),null);
  assert.equal(turnCueKey({...s,receipts:{a:{id:'xyz'}}},'a'),key);
  s=step(s,'roll','a',{},[1,2,3,4,6,6]);
  assert.equal(turnCueKey(s,'a'),key);
  s=step(s,'away','a');assert.equal(turnCueKey(s,'a'),null);
  s=step(s,'back','a');assert.equal(turnCueKey(s,'a'),key);
  s=step(s,'bank','a',{indices:[0]});
  assert.equal(turnCueKey(s,'a'),null);assert.ok(turnCueKey(s,'b'));
});
test('consecutive catch-up turns of the same player have distinct cue keys',()=>{
  let s=start();
  s.players[0].lostTurns=1;
  const normal=turnCueKey(s,'a');
  s=step(s,'roll','a',{},[1,2,3,4,6,6]);s=step(s,'bank','a',{indices:[0]});
  assert.equal(s.current,'a');assert.equal(s.turn.makeup,true);
  assert.notEqual(turnCueKey(s,'a'),normal);
});
test('a Farkle does not alert the next player until authoritative resolution',()=>{
  let s=start();
  s=step(s,'roll','a',{},[2,2,3,3,4,6]);
  assert.equal(turnCueKey(s,'a'),null);assert.equal(turnCueKey(s,'b'),null);
  s=step(s,'resolveFarkle','a');assert.ok(turnCueKey(s,'b'));
});
test('contrast pulse inverts the table colour, with a fallback for near-neutral grey',()=>{
  assert.equal(contrastCueColour('#102030'),'#efdfcf');
  assert.equal(contrastCueColour('#ffffff'),'#000000');
  assert.notEqual(contrastCueColour('#808080'),'#7f7f7f');
  assert.match(contrastCueColour('#123456'),/^#[a-f0-9]{6}$/);
});
test('quiet UI sound only runs after gesture unlock and schedules two bounded beeps',()=>{
  const osc=[],gain=[];
  const param=()=>({setValueAtTime(){},exponentialRampToValueAtTime(){}});
  const ctx={state:'suspended',currentTime:5,destination:{},resume(){this.state='running';return Promise.resolve();},
    createOscillator(){let o={frequency:param(),connect(){},disconnect(){},start(t){this.started=t},stop(t){this.stopped=t}};osc.push(o);return o;},
    createGain(){let g={gain:param(),connect(){},disconnect(){}};gain.push(g);return g;}
  };
  const sound=new TurnSound(()=>ctx);
  assert.equal(sound.play(),false);
  sound.unlock();assert.equal(sound.play(),true);
  assert.equal(osc.length,2);assert.equal(gain.length,2);
  assert.ok(osc.every(o=>o.stopped-o.started<.16));
  assert.ok(osc[1].started>osc[0].stopped);
  const unsupported=new TurnSound(()=>null);
  unsupported.unlock();assert.equal(unsupported.play(),false);
});
test('first-roll Farkle announces Instant Farkle; later roll and hot-dice Farkles remain ordinary',()=>{
  let s=start(),f=step(s,'roll','a',{},[2,2,3,3,4,6]);
  assert.equal(f.lastRoll.instantFarkle,true);
  assert.equal(describeTransition(s,f,'a').notices[0].title,'INSTANT FARKLE!');
  assert.match(describeTransition(s,f,'b').notices[0].body,/on the first roll/);
  s=step(s,'roll','a',{},[1,2,3,4,6,6]);s=step(s,'save','a',{indices:[0]});
  f=step(s,'roll','a',{},[2,2,3,4,6]);
  assert.equal(f.lastRoll.instantFarkle,false);
  assert.equal(describeTransition(s,f,'a').notices[0].title,'FARKLE!');
  s=step(start(),'roll','a',{},[1,2,3,4,5,6]);
  s=step(s,'save','a',{indices:[0,1,2,3,4,5]});
  f=step(s,'roll','a',{},[2,2,3,3,4,6]);
  assert.equal(f.lastRoll.instantFarkle,false);
});
test('Farkle on an opening steal roll is still Instant Farkle',()=>{
  let s=start({steal:true});
  s=step(s,'roll','a',{},[1,2,3,4,6,6]);s=step(s,'bank','a',{indices:[0]});
  const f=step(s,'steal','b',{},[2,2,3,4,6]);
  assert.equal(f.lastRoll.instantFarkle,true);assert.equal(f.lastRoll.lostPoints,100);
});
test('Farkle risk reports saved turn points separately from an impending three-Farkle penalty',async()=>{
  const {farkleRisk}=await import('../game.js');
  let s=start({farklePenalty:500});
  assert.deepEqual(farkleRisk(s),{unbanked:0,penalty:0,total:0});
  s.players[0].farkleStreak=2;
  assert.deepEqual(farkleRisk(s),{unbanked:0,penalty:500,total:500});
  s=step(s,'roll','a',{},[1,2,3,4,6,6]);s=step(s,'save','a',{indices:[0]});
  assert.deepEqual(farkleRisk(s),{unbanked:100,penalty:500,total:600});
  const f=step(s,'roll','a',{},[2,2,3,4,6]);
  assert.deepEqual(farkleRisk(f),{unbanked:0,penalty:0,total:0});
  assert.equal(f.lastRoll.lostPoints,100);assert.equal(f.lastRoll.penalty,500);
});
