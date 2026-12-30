import test from 'node:test';
import assert from 'node:assert/strict';
import {newRoom,applyAction,describeTransition} from '../game.js';
import {turnCueKey,soundCueKey,unstartedCue,contrastCueColour} from '../ui-helpers.js';
import {TurnSound,TurnCuePlayer} from '../turn-sound.js';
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
test('quiet UI sound only runs after gesture unlock and schedules two bounded beeps',async()=>{
  const osc=[],gain=[];
  const param=()=>({setValueAtTime(){},exponentialRampToValueAtTime(){}});
  const ctx={state:'suspended',currentTime:5,destination:{},resume(){this.state='running';return Promise.resolve();},
    createOscillator(){let o={frequency:param(),connect(){},disconnect(){},start(t){this.started=t},stop(t){this.stopped=t}};osc.push(o);return o;},
    createGain(){let g={gain:param(),connect(){},disconnect(){}};gain.push(g);return g;}
  };
  const sound=new TurnSound(()=>ctx);
  assert.equal(await sound.play(),false);
  sound.unlock();assert.equal(await sound.play(),true);
  assert.equal(osc.length,2);assert.equal(gain.length,2);
  assert.ok(osc.every(o=>o.stopped-o.started<.16));
  assert.ok(osc[1].started>osc[0].stopped);
  const unsupported=new TurnSound(()=>null);
  unsupported.unlock();assert.equal(await unsupported.play(),false);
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
  s.players[0].score=600;
  assert.deepEqual(farkleRisk(s),{unbanked:0,penalty:0,total:0});
  s.players[0].farkleStreak=2;
  assert.deepEqual(farkleRisk(s),{unbanked:0,penalty:500,total:500});
  s=step(s,'roll','a',{},[1,2,3,4,6,6]);s=step(s,'save','a',{indices:[0]});
  assert.deepEqual(farkleRisk(s),{unbanked:100,penalty:500,total:600});
  const f=step(s,'roll','a',{},[2,2,3,4,6]);
  assert.deepEqual(farkleRisk(f),{unbanked:0,penalty:0,total:0});
  assert.equal(f.lastRoll.lostPoints,100);assert.equal(f.lastRoll.penalty,500);
});
test('Farkle warning stays hidden for ordinary turn points, one Farkle, or a disabled penalty',async()=>{
  const {farkleRisk}=await import('../game.js');
  for(const [penalty,streak] of [[500,0],[500,1],[0,2]]){
    let s=start({farklePenalty:penalty});
    s.players[0].farkleStreak=streak;
    s=step(s,'roll','a',{},[1,2,3,4,6,6]);s=step(s,'save','a',{indices:[0]});
    assert.equal(s.turn.points,100);
    assert.deepEqual(farkleRisk(s),{unbanked:0,penalty:0,total:0});
  }
});
test('turn history distinguishes an instant Farkle while retaining the penalty and ordinary Farkle type',()=>{
  let s=start({farklePenalty:500});
  s.players[0].score=200;s.players[0].farkleStreak=2;
  s=step(s,'roll','a',{},[2,2,3,3,4,6]);s=step(s,'resolveFarkle','a');
  assert.equal(s.history[0].kind,'Farkle');
  assert.equal(s.history[0].instantFarkle,true);
  assert.equal(s.history[0].points,-200);
  s=start();
  s=step(s,'roll','a',{},[1,2,3,4,6,6]);s=step(s,'save','a',{indices:[0]});
  s=step(s,'roll','a',{},[2,2,3,4,6]);s=step(s,'resolveFarkle','a');
  assert.equal(s.history[0].instantFarkle,false);
  assert.equal(s.history[0].kind,'Farkle');
});

test('background sound uses authoritative turn despite stale animation; away always inhibits it',()=>{
  const ready=start();
  const hold=step(ready,'roll','a',{},[2,2,3,3,4,6]);
  const next=step(hold,'resolveFarkle','a');
  assert.equal(soundCueKey(hold,ready,'a',true),null);
  assert.equal(soundCueKey(next,hold,'b',false),null);
  assert.equal(soundCueKey(next,hold,'b',true),turnCueKey(next,'b'));
  assert.equal(soundCueKey(next,next,'b',false),turnCueKey(next,'b'));
  const away=step(next,'away','b');
  assert.equal(soundCueKey(away,next,'b',true),null);
  assert.equal(soundCueKey(away,next,'b',false),null);
});
test('media element can play a turn cue even when Web Audio is suspended, and guards prevent stale cues',async()=>{
  const calls=[];
  const media={currentTime:0,muted:false,play(){calls.push(this.muted?'prime':'chime');return Promise.resolve();},pause(){calls.push('pause');}};
  const sound=new TurnSound(()=>({state:'suspended',resume(){return Promise.reject(new Error('suspended'));}}),()=>media);
  assert.equal(await sound.play(),false);
  sound.unlock();await Promise.resolve();await Promise.resolve();
  assert.ok(!calls.includes('prime'));assert.equal(media.muted,false);
  assert.equal(await sound.play(()=>false),false);
  assert.equal(calls.filter(x=>x==='chime').length,0);
  assert.equal(await sound.play(),true);
  assert.equal(calls.filter(x=>x==='chime').length,1);
  sound.stop();assert.equal(calls.at(-1),'pause');
});
test('a pending Web Audio resume cannot play a cue after the player goes away',async()=>{
  let resolveResume,oscillators=0;
  const ctx={state:'running',resume(){return new Promise(resolve=>{resolveResume=resolve;});},
    createOscillator(){oscillators++;throw new Error('must not be called');}};
  const sound=new TurnSound(()=>ctx);
  sound.unlock();ctx.state='suspended';
  const pending=sound.play();
  sound.stop();ctx.state='running';resolveResume();
  assert.equal(await pending,false);assert.equal(oscillators,0);
});
test('capped risk shows actual banked deduction and preserves saved points at zero',async()=>{
  const {farkleRisk}=await import('../game.js');
  let s=start({farklePenalty:500});s.players[0].score=80;s.players[0].farkleStreak=2;
  s=step(s,'roll','a',{},[1,2,3,4,6,6]);s=step(s,'save','a',{indices:[0]});
  assert.deepEqual(farkleRisk(s),{unbanked:100,penalty:80,total:180});
  s.players[0].score=0;
  assert.deepEqual(farkleRisk(s),{unbanked:100,penalty:0,total:100});
});

test('running Web Audio takes priority over a background media promise that would hang',async()=>{
  let mediaPlays=0,oscillators=0;
  const param=()=>({setValueAtTime(){},exponentialRampToValueAtTime(){}});
  const ctx={state:'running',currentTime:0,destination:{},
    createOscillator(){oscillators++;return {frequency:param(),connect(){},disconnect(){},start(){},stop(){}};},
    createGain(){return {gain:param(),connect(){},disconnect(){}};}};
  const media={currentTime:0,play(){mediaPlays++;return new Promise(()=>{});},pause(){}};
  const sound=new TurnSound(()=>ctx,()=>media);
  sound.unlock();assert.equal(await sound.play(),true);
  assert.equal(oscillators,2);assert.equal(mediaPlays,0);
});
test('stalled resume and media playback are bounded, so failure never consumes a turn indefinitely',async()=>{
  let mediaPlays=0,pauses=0;
  const ctx={state:'suspended',resume:()=>new Promise(()=>{})};
  const media={currentTime:0,play(){mediaPlays++;return new Promise(()=>{});},pause(){pauses++;}};
  const sound=new TurnSound(()=>ctx,()=>media,{resumeMs:5,mediaMs:5});
  sound.unlock();assert.equal(await sound.play(),false);
  assert.equal(mediaPlays,1);assert.ok(pauses>=2);
  assert.equal(sound.waiters.size,0);
});
test('if the context resumes while delayed media waits, abort media then play once with Web Audio',async()=>{
  let osc=0,pauses=0;
  const param=()=>({setValueAtTime(){},exponentialRampToValueAtTime(){}});
  const ctx={state:'suspended',currentTime:0,destination:{},resume:()=>new Promise(()=>{}),
    createOscillator(){osc++;return {frequency:param(),connect(){},disconnect(){},start(){},stop(){}};},
    createGain(){return {gain:param(),connect(){},disconnect(){}};}};
  const media={currentTime:0,play(){ctx.state='running';return new Promise(()=>{});},pause(){pauses++;}};
  const sound=new TurnSound(()=>ctx,()=>media,{resumeMs:5,mediaMs:5});
  sound.unlock();assert.equal(await sound.play(),true);assert.equal(osc,2);assert.ok(pauses>=2);
});
test('stop promptly cancels stalled media and prevents a late fallback',async()=>{
  let mediaResolve,osc=0;
  const ctx={state:'suspended',resume:()=>Promise.reject(new Error('blocked')),
    createOscillator(){osc++;throw new Error('stale sound');}};
  const media={currentTime:0,play(){return new Promise(r=>{mediaResolve=r;});},pause(){}};
  const sound=new TurnSound(()=>ctx,()=>media,{resumeMs:100,mediaMs:1000});
  sound.unlock();const pending=sound.play();
  while(!mediaResolve)await new Promise(r=>setImmediate(r));
  sound.stop();ctx.state='running';
  assert.equal(await pending,false);mediaResolve();assert.equal(osc,0);
  assert.equal(sound.waiters.size,0);
});
const flush=()=>new Promise(r=>setImmediate(r));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('failed automatic cue retries and records only successful delivery; renders and reconnects do not duplicate it',async()=>{
  let attempts=0,stops=0;
  const player=new TurnCuePlayer({play:async eligible=>{assert.ok(eligible());return ++attempts>=2;},stop(){stops++;}},{retryMs:5});
  player.sync('turn1',true,true);await flush();
  assert.equal(player.played,false);
  player.sync('turn1',true,true);
  await sleep(20);
  assert.equal(attempts,2);assert.equal(player.played,true);
  player.sync('turn1',true,true,true);player.sync('turn1',false,true);player.sync('turn1',true,true,true);
  await flush();assert.equal(attempts,2);
  player.sync('turn2',true,true);await flush();assert.equal(attempts,3);
  assert.ok(stops>0);player.reset();
});
test('a player going away or rolling cancels in-flight delivery and stale retry',async()=>{
  let complete,attempts=0,stops=0;
  const player=new TurnCuePlayer({play:eligible=>{attempts++;return new Promise(r=>{complete=()=>r(eligible());});},stop(){stops++;}},{retryMs:5});
  player.sync('turn1',true,true);player.sync(null,false,false);complete();
  await sleep(15);assert.equal(attempts,1);assert.equal(player.played,false);
  player.sync('turn2',true,true);player.sync('turn2',true,false);complete();
  await sleep(15);assert.equal(attempts,2);assert.equal(player.played,false);
  assert.ok(stops>0);player.reset();
});
test('automatic retries stop after their limit but a deliberate interaction can recover the same unstarted turn',async()=>{
  let attempts=0,works=false;
  const player=new TurnCuePlayer({play:async()=>{attempts++;return works;},stop(){}},{retryMs:5,maxAttempts:2});
  player.sync('turn1',true,true);await sleep(25);
  assert.equal(attempts,2);
  player.sync('turn1',true,true);await sleep(10);assert.equal(attempts,2);
  works=true;player.sync('turn1',true,true,true);await flush();
  assert.equal(attempts,3);assert.equal(player.played,true);player.reset();
});
test('deadline is checked again inside a pending retry even if no state update arrives',async()=>{
  let now=1000,attempts=0;
  const s=start();
  const player=new TurnCuePlayer({play:async()=>{attempts++;return false;},stop(){}},{retryMs:5,isCurrent:()=>unstartedCue(s,now)});
  player.sync('turn1',true,true);await flush();now=s.turn.firstRollDeadline;
  await sleep(20);assert.equal(attempts,1);player.reset();
});
test('turn-start cue eligibility expires on first roll or deadline; practice without deadline remains eligible',()=>{
  let s=start();
  assert.equal(unstartedCue(s,s.turn.firstRollDeadline-1),true);
  assert.equal(unstartedCue(s,s.turn.firstRollDeadline),false);
  s=step(s,'roll','a',{},[1,2,3,4,6,6]);assert.equal(unstartedCue(s,1000),false);
  s=step(s,'save','a',{indices:[0]});assert.equal(unstartedCue(s,1000),false);
  const local=applyAction(newRoom({entry:0}),{type:'start',rev:0},'a',{host:'a',members:[members[0]],local:true,now:1000});
  assert.equal(unstartedCue(local,999999),true);
});
test('explicit sound preview can diagnose sound outside a match and avoids replaying current turn',async()=>{
  let attempts=0,unlocks=0;
  const player=new TurnCuePlayer({play:async()=>{attempts++;return true;},stop(){},unlock(){unlocks++;}});
  assert.equal(await player.preview(),true);assert.equal(unlocks,1);
  player.sync('turn1',true,true);await flush();assert.equal(attempts,2);
  assert.equal(await player.preview(),true);assert.equal(attempts,3);
  player.sync('turn1',true,true,true);await flush();assert.equal(attempts,3);player.reset();
});
