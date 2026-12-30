import test from 'node:test';
import assert from 'node:assert/strict';
import {newRoom,applyAction,isSpectator,canJoinGame,firstRollDeadline,awayDeadline,roomLeaderboard} from '../game.js';
const regular=['a','b','c'].map(uid=>({uid,name:uid.toUpperCase(),online:true}));
const late={uid:'late',name:'Late',online:true,avatarColour:'#ff00aa'};
const all=[...regular,late];
function act(s,type,actor=s.current,{extra={},dice,members=all,now=1000,rev=s.rev,local=false}={}){
  return applyAction(s,{type,rev,...extra},actor,{host:'a',members,now,local,roll:dice?()=>dice:undefined});
}
const start=(settings={},members=regular)=>act(newRoom({entry:0,...settings}),'start','a',{members});
const bank=(s,dice=[1,2,3,4,6,6],indices=[0])=>act(act(s,'roll',s.current,{dice}),'bank',s.current,{extra:{indices}});
const player=(s,uid)=>s.players.find(p=>p.uid===uid);
test('late spectator opts in at zero, no credit, preserved current turn and roster order',()=>{
  let s=start();
  s=bank(s);s=bank(s);s=bank(s);assert.equal(s.round,2);
  s=act(s,'roll','a',{dice:[1,5,2,3,4,6]});s=act(s,'save','a',{extra:{indices:[0]}});
  const before=structuredClone(s);
  assert.ok(isSpectator(s,'late'));assert.ok(canJoinGame(s,'late'));
  s=act(s,'joinGame','late',{extra:{target:'b',score:9000,lostTurns:99}});
  assert.equal(isSpectator(s,'late'),false);assert.equal(canJoinGame(s,'late'),false);
  assert.deepEqual(player(s,'late'),{uid:'late',name:'Late',score:0,entered:false,removed:false,farkleStreak:0,away:false,lostTurns:0,avatarColour:'#ff00aa'});
  assert.deepEqual(s.players.slice(0,3),before.players);
  assert.deepEqual(s.turn,before.turn);assert.equal(s.current,before.current);assert.equal(s.turnNo,before.turnNo);
  assert.equal(s.round,before.round);assert.deepEqual(s.history,before.history);
  assert.equal(s.gameplayRev,before.gameplayRev);
  // A concurrent bank request using the pre-join revision is still valid.
  s=act(s,'bank','a',{rev:before.rev});
  s=bank(s);s=bank(s);
  assert.equal(s.current,'late');assert.ok(firstRollDeadline(s));
  assert.equal(player(s,'late').score,0);assert.equal(player(s,'late').lostTurns,0);
  s=bank(s);assert.equal(player(s,'late').score,100);assert.equal(s.current,'a');
});
test('late join while a Farkle reveals preserves failed dice and reveal deadline',()=>{
  let s=act(start(),'roll','a',{dice:[2,2,3,3,4,6]});
  const before=structuredClone(s);
  s=act(s,'joinGame','late');
  assert.deepEqual(s.turn,before.turn);assert.deepEqual(s.lastRoll,before.lastRoll);
  assert.equal(s.gameplayRev,before.gameplayRev);assert.equal(s.turn.resolveAt,before.turn.resolveAt);
  s=act(s,'resolveFarkle','a',{now:s.turn.resolveAt});assert.equal(s.current,'b');
});
test('late join requests cannot reset players, impersonate, exceed capacity, join offline or enter another game',()=>{
  let s=start();
  assert.throws(()=>act(s,'joinGame','a'),/already playing/);
  assert.throws(()=>act(s,'joinGame','stranger'),/connected/);
  assert.throws(()=>act(s,'joinGame','late',{members:[...regular,{...late,online:false}]}),/connected/);
  assert.throws(()=>act(s,'joinGame','late',{local:true}),/online/);
  const oldRev=s.rev;
  s=act(s,'remove','a',{extra:{target:'late'}});
  assert.throws(()=>act(s,'joinGame','late'),/removed/);
  s=act(s,'rematch','a');s=act(s,'start','a',{members:regular});
  assert.throws(()=>act(s,'joinGame','late',{rev:oldRev}),/Game changed/);
  s=start({},Array.from({length:12},(_,i)=>({uid:i===0?'a':'p'+i,name:'P'+i,online:true})));
  assert.equal(canJoinGame(s,'late'),false);assert.throws(()=>act(s,'joinGame','late'),/full/);
  s=act(start(),'end','a');
  assert.equal(canJoinGame(s,'late'),false);assert.throws(()=>act(s,'joinGame','late'),/no active/);
});
test('late join unpauses an all-away game without inventing previous turns',()=>{
  let s=start();
  for(const uid of ['a','b','c'])s=act(s,'away',uid);
  assert.equal(awayDeadline(s),null);
  s=act(s,'joinGame','late');
  assert.ok(awayDeadline(s));assert.equal(player(s,'late').lostTurns,0);
  for(let i=0;i<3;i++)s=act(s,'skipAway','a',{now:awayDeadline(s)});
  assert.equal(s.current,'late');assert.equal(player(s,'late').lostTurns,0);
});
test('late join in final round receives exactly one normal final turn',()=>{
  let s=bank(start({target:100}));assert.equal(s.finalTriggered,true);
  s=act(s,'joinGame','late');assert.deepEqual(s.finalRemaining,['b','c','late']);
  assert.equal(s.current,'b');
  s=bank(s);s=bank(s);assert.equal(s.current,'late');assert.equal(player(s,'late').lostTurns,0);
  s=bank(s);assert.equal(s.phase,'finished');assert.equal(player(s,'late').score,100);
});
test('late join in paused final catch-up receives final turn, then original catch-ups resume',()=>{
  let s=bank(start({target:100}));s=act(s,'away','b');s=act(s,'skip','a');s=bank(s);
  assert.equal(s.catchupOnly,true);assert.equal(s.current,null);
  s=act(s,'joinGame','late');assert.equal(s.current,'late');assert.equal(s.catchupOnly,false);
  assert.deepEqual(s.finalRemaining,['late']);assert.equal(player(s,'late').lostTurns,0);
  s=bank(s);assert.equal(s.catchupOnly,true);assert.equal(s.current,null);
  s=act(s,'back','b');assert.equal(s.current,'b');assert.equal(s.turn.makeup,true);
  s=bank(s);assert.equal(s.phase,'finished');assert.equal(player(s,'late').score,100);
});
test('leaderboard accumulates wins across rematches and names, not anonymous IDs',()=>{
  let s=bank(start({target:100,ending:'instant'}));
  assert.deepEqual(s.leaderboard,[{name:'A',wins:1}]);
  s=act(s,'rematch','a');assert.deepEqual(s.leaderboard,[{name:'A',wins:1}]);
  const roster=[{uid:'a',name:'A',online:true},{uid:'newA',name:'a',online:true},{uid:'b',name:'B',online:true}];
  s=act(s,'start','a',{members:roster});s=act(s,'skip','a');
  assert.equal(s.current,'newA');s=bank(s);
  assert.deepEqual(s.leaderboard,[{name:'A',wins:2}]);
  assert.deepEqual(roomLeaderboard(s,roster),[{name:'A',wins:2},{name:'B',wins:0}]);
});
test('ties credit all distinct winning names once, with escaped-safe raw names',()=>{
  const roster=[{uid:'a',name:'A.#[]',online:true},{uid:'b',name:'a.#[]',online:true},{uid:'c',name:'C',online:true}];
  let s=start({},roster);s=act(s,'end','a');
  assert.deepEqual(s.winners,['a','b','c']);
  assert.deepEqual(roomLeaderboard(s),[{name:'a.#[]',wins:1},{name:'C',wins:1}]);
  assert.throws(()=>act(s,'end','a'),/No active game/);
});
test('kick after result corrects only the current match credit; abandoned games do not count',()=>{
  let s=bank(start({target:100,ending:'instant'}));s=act(s,'rematch','a');
  s=act(s,'start','a',{members:regular});s=act(s,'skip','a');s=bank(s);
  assert.deepEqual(roomLeaderboard(s),[{name:'A',wins:1},{name:'B',wins:1}]);
  s=act(s,'remove','a',{extra:{target:'b'}});
  // Existing post-finish kick behavior recalculates the result: tied A and C.
  assert.deepEqual(s.winners,['a','c']);
  assert.deepEqual(roomLeaderboard(s),[{name:'A',wins:2},{name:'C',wins:1}]);
  s=act(s,'rematch','a');s=act(s,'start','a',{members:regular});s=act(s,'restart','a');
  assert.deepEqual(roomLeaderboard(s),[{name:'A',wins:2},{name:'C',wins:1}]);
});
