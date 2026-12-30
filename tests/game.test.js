import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreDice,highlightIndices,DEFAULT_SETTINGS,normalizeSettings,newRoom,applyAction,selectionScore,bankMinimum,canSelectDice,FARKLE_DELAY_MS,ROLL_ANIMATION_MS} from '../game.js';
const d=DEFAULT_SETTINGS;
const members=['a','b','c'].map(uid=>({uid,name:uid.toUpperCase(),online:true}));
function start(settings={}, localMembers=members){
  const s=newRoom({...d,...settings});
  return applyAction(s,{type:'start',rev:s.rev},'a',{host:'a',members:localMembers,local:localMembers.length===1});
}
function action(s,type,actor=s.current,extra={},roll){
  return applyAction(s,{type,rev:s.rev,...extra},actor,{host:'a',members,now:type==='resolveFarkle'?s.turn.resolveAt:0,roll:roll?()=>roll:undefined});
}
test('default scoring combinations and invalid choices',()=>{
  const cases=[
    [[1],100],[[5],50],[[2],null],[[2,2],null],[[1,5],150],[[1,1,1],300],
    [[2,2,2],200],[[3,3,3],300],[[4,4,4],400],[[5,5,5],500],[[6,6,6],600],
    [[2,2,2,2],1000],[[4,4,4,4,4],2000],[[6,6,6,6,6,6],3000],
    [[1,2,3,4,5,6],1500],[[2,2,3,3,4,4],1500],[[2,2,2,2,3,3],1500],
    [[2,2,2,3,3,3],2500],[[1,1,1,5,5,5],2500],[[1,2],null],
    [[3,3,3,1,5],450],[[2,2,2,3],null],[[1,1,5,5],300],[[1,2,3,4,6],null],
    [[],null],[[0],null],[[1,1,1,1,1,1,1],null]
  ];
  for(const [dice,expected] of cases)assert.equal(scoreDice(dice,d),expected,dice.join(','));
});
test('custom pairs, overlap, disabled faces and highest legal partition',()=>{
  const s={...d,pairs:true,pairValues:[10,100,150,230,200,0]};
  assert.equal(scoreDice([1,1],s),200);
  assert.equal(scoreDice([2,2],s),100);
  assert.equal(scoreDice([5,5],s),200);
  assert.equal(scoreDice([6,6],s),null);
  assert.equal(scoreDice([4,4,2,2],s),330);
  assert.equal(scoreDice([4,4,4],s),400);
  assert.equal(scoreDice([2,2,3,3,4,4],s),1500);
  assert.equal(scoreDice([2,2,3,3,4,4],{...s,pairValues:[0,800,800,800,0,0]}),2400);
  assert.equal(scoreDice([2,2,2,2],{...s,pairValues:[0,800,0,0,0,0]}),1600);
  assert.equal(scoreDice([2,2,6],s),null);
  assert.equal(scoreDice([2,2],{...s,pairs:false}),null);
});
test('highlight union reflects all legal subsets',()=>{
  assert.deepEqual(highlightIndices([2,4,4,6,4,3],d),[1,2,4]);
  assert.deepEqual(highlightIndices([1,2,3,4,5,6],d),[0,1,2,3,4,5]);
  assert.deepEqual(highlightIndices([2,3,4,6,2,3],d),[]);
  assert.deepEqual(highlightIndices([2,3,4,6,2,3],{...d,pairs:true,pairValues:[0,100,0,0,0,0]}),[0,4]);
});
test('all 55,986 ordered rolls are permutation invariant (default and custom)',()=>{
  const custom={...d,pairs:true,pairValues:[50,100,150,230,200,300]};
  const caches=[new Map(),new Map()];
  let count=0;
  function walk(a){
    if(a.length){
      count++;
      const key=[...a].sort().join('');
      for(const [idx,s] of [d,custom].entries()){
        const result=scoreDice(a,s);
        if(caches[idx].has(key))assert.equal(result,caches[idx].get(key));
        else caches[idx].set(key,result);
      }
    }
    if(a.length<6)for(let i=1;i<=6;i++)walk([...a,i]);
  }
  walk([]);assert.equal(count,55986);
});
test('turn validation, scoring and bank minimum',()=>{
  let s=start();
  assert.throws(()=>action(s,'roll','b',{},[1,1,1,2,3,4]),/not your turn/);
  s=action(s,'roll','a',{},[1,2,3,4,5,6]);
  assert.equal(s.turn.stage,'rolled');
  assert.throws(()=>action(s,'roll','a',{},[1,1,1,2,3,4]),/Save/);
  assert.equal(selectionScore(s,[1]),null);
  assert.equal(selectionScore(s,[0,4]).total,150);
  assert.throws(()=>action(s,'bank','a',{indices:[0,4]}),/Not enough/);
  assert.throws(()=>action(s,'save','a',{indices:[0,0]}),/complete/);
  s=action(s,'bank','a',{indices:[0,1,2,3,4,5]});
  assert.equal(s.players[0].score,1500);assert.equal(s.current,'b');
  assert.equal(s.previous.available,false);
});
test('hot dice, cumulative versus separate, and Farkle loses the entire turn',()=>{
  let s=start({entry:0});
  s=action(s,'roll','a',{},[1,2,3,4,5,6]);
  s=action(s,'save','a',{indices:[0,1,2,3,4,5]});
  assert.equal(s.turn.points,1500);assert.equal(s.turn.remaining,6);assert.equal(s.turn.hot,true);
  s=action(s,'roll','a',{},[2,2,3,3,4,6]);
  assert.equal(s.current,'a');assert.equal(s.turn.stage,'farkled');
  s=action(s,'resolveFarkle','a');
  assert.equal(s.current,'b');assert.equal(s.players[0].score,0);assert.equal(s.lastRoll.farkle,true);
  for(const cumulative of [true,false]){
    let t=start({entry:0,cumulative});
    t=action(t,'roll','a',{},[5,2,2,3,4,6]);t=action(t,'save','a',{indices:[0]});
    t=action(t,'roll','a',{},[5,2,3,4,6]);t=action(t,'save','a',{indices:[0]});
    t=action(t,'roll','a',{},[5,2,3,4]);t=action(t,'save','a',{indices:[0]});
    assert.equal(t.turn.points,cumulative?500:150);
  }
});
test('steal builds on previous bank without reducing previous score',()=>{
  let s=start({entry:0,steal:true});
  s=action(s,'roll','a',{},[1,2,3,4,6,6]);s=action(s,'bank','a',{indices:[0]});
  assert.equal(s.previous.points,100);assert.equal(s.previous.remaining,5);
  s=action(s,'steal','b',{},[5,2,3,4,6]);
  assert.equal(s.turn.points,100);assert.equal(s.turn.stolen,100);
  s=action(s,'bank','b',{indices:[0]});assert.equal(s.players[0].score,100);assert.equal(s.players[1].score,150);
});
test('finish round / all final turns / instant',()=>{
  for(const ending of ['round','all','instant']){
    let s=start({entry:0,target:100,ending});
    s=action(s,'roll','a',{},[5,2,3,4,6,6]);s=action(s,'bank','a',{indices:[0]});
    s=action(s,'roll','b',{},[1,2,3,4,6,6]);s=action(s,'bank','b',{indices:[0]});
    if(ending==='instant'){assert.equal(s.phase,'finished');assert.deepEqual(s.winners,['b']);continue;}
    assert.equal(s.current,'c');assert.equal(s.finalTriggered,true);
    s=action(s,'roll','c',{},[2,2,3,3,4,6]);s=action(s,'resolveFarkle','a');
    if(ending==='all'){assert.equal(s.current,'a');s=action(s,'roll','a',{},[1,2,3,4,6,6]);s=action(s,'bank','a',{indices:[0]});assert.deepEqual(s.winners,['a']);}
    else assert.deepEqual(s.winners,['b']);
    assert.equal(s.phase,'finished');
  }
});
test('ties, stale actions, nonhost controls and restart',()=>{
  let s=start({target:100,entry:0});
  assert.throws(()=>applyAction(s,{type:'roll',rev:-1},'a',{host:'a'}),/changed/);
  assert.throws(()=>action(s,'end','b'),/host/);
  assert.throws(()=>action(s,'settings','a',{settings:{target:10}}),/cannot change/);
  for(const actor of ['a','b','c']){
    s=action(s,'roll',actor,{},[1,2,3,4,6,6]);s=action(s,'bank',actor,{indices:[0]});
  }
  assert.equal(s.phase,'finished');assert.deepEqual(s.winners,['a','b','c']);
  s=action(s,'rematch','a');assert.equal(s.phase,'lobby');assert.equal(s.settings.target,100);
});
test('host skip and player removal advance turn',()=>{
  let s=start();
  s=action(s,'skip','a');assert.equal(s.current,'b');
  s=action(s,'remove','a',{target:'b'});assert.equal(s.current,'c');assert.equal(s.players.some(p=>p.uid==='b'),false);assert.equal(s.banned.b,10000);
  s=action(s,'remove','a',{target:'c'});assert.equal(s.phase,'finished');assert.deepEqual(s.winners,['a']);
});
test('Firebase-empty-field roundtrip and settings validation',()=>{
  function firebaseLike(x){
    if(x&&typeof x==='object'){
      if(Array.isArray(x)){const v=x.map(firebaseLike);return v.length?v:undefined;}
      const entries=Object.entries(x).map(([k,v])=>[k,firebaseLike(v)]).filter(([,v])=>v!==undefined);
      return entries.length?Object.fromEntries(entries):undefined;
    }
    return x;
  }
  let s=firebaseLike(start({entry:0}));
  s=firebaseLike(action(s,'roll','a',{},[1,2,3,4,6,6]));
  s=firebaseLike(action(s,'save','a',{indices:[0]}));
  s=firebaseLike(action(s,'bank','a'));
  assert.equal(s.players[0].score,100);
  assert.equal(normalizeSettings({target:0,entry:-1,pairValues:[-5]}).target,10000);
});
test('save multiple scoring selections from the same roll and across rerolls',()=>{
  let s=start({entry:0});
  s=action(s,'roll','a',{},[1,5,1,2,3,4]);
  s=action(s,'save','a',{indices:[0]});assert.equal(s.turn.points,100);
  assert.equal(canSelectDice(s),true);
  s=action(s,'save','a',{indices:[0]});assert.equal(s.turn.points,150);
  s=action(s,'save','a',{indices:[0]});assert.equal(s.turn.points,250);
  assert.deepEqual(s.turn.dice,[2,3,4]);assert.equal(s.turn.remaining,3);
  assert.throws(()=>action(s,'save','a',{indices:[0]}),/complete/);
  s=action(s,'roll','a',{},[1,5,2]);
  s=action(s,'save','a',{indices:[0]});assert.equal(s.turn.points,350);
  s=action(s,'bank','a',{indices:[0]});assert.equal(s.players[0].score,400);
  assert.equal(s.current,'b');
});
test('all dice can be saved over separate selections with no reuse and hot dice',()=>{
  let s=start({entry:0,cumulative:true});
  s=action(s,'roll','a',{},[1,1,1,5,5,5]);
  for(let i=0;i<6;i++)s=action(s,'save','a',{indices:[0]});
  assert.equal(s.turn.hot,true);assert.equal(s.turn.remaining,6);
  assert.equal(s.turn.points,2500);assert.equal(canSelectDice(s),false);
  assert.throws(()=>action(s,'save','a',{indices:[0]}),/complete/);
});
test('authoritative Farkle lock remains for full animation plus one second',()=>{
  const s=start({entry:0});
  const t=applyAction(s,{type:'roll',rev:s.rev},'a',{host:'a',members,now:1000,roll:()=>[2,2,3,3,4,6]});
  assert.equal(t.current,'a');assert.equal(t.turn.stage,'farkled');
  assert.equal(t.turn.resolveAt,1000+ROLL_ANIMATION_MS+1000);
  assert.equal(FARKLE_DELAY_MS,ROLL_ANIMATION_MS+1000);
  assert.throws(()=>applyAction(t,{type:'resolveFarkle',rev:t.rev},'a',{host:'a',now:t.turn.resolveAt-1}),/Wait/);
  assert.throws(()=>applyAction(t,{type:'resolveFarkle',rev:t.rev},'b',{host:'a',now:t.turn.resolveAt}),/host/);
  assert.throws(()=>action(t,'skip','a'),/Wait/);
  assert.throws(()=>action(t,'bank','a'),/Wait/);
  const next=applyAction(t,{type:'resolveFarkle',rev:t.rev},'a',{host:'a',now:t.turn.resolveAt});
  assert.equal(next.current,'b');assert.equal(next.players[0].farkleStreak,1);
});
test('three consecutive Farkles have per-player custom penalty, reset streak, and cap deduction at zero',()=>{
  let s=start({entry:0,farklePenalty:500});
  s.players[0].score=200;
  for(let i=1;i<=3;i++){
    s=action(s,'roll','a',{},[2,2,3,3,4,6]);
    assert.equal(s.lastRoll.penalty,i===3?200:0);
    s=action(s,'resolveFarkle','a');
    assert.equal(s.players[0].score,i===3?0:200);
    assert.equal(s.players[0].farkleStreak,i===3?0:i);
    for(const id of ['b','c']){s=action(s,'roll',id,{},[1,2,3,4,6,6]);s=action(s,'bank',id,{indices:[0]});}
    assert.equal(s.players[1].farkleStreak,0);
  }
  assert.equal(s.history.find(h=>h.kind==='Farkle'&&h.points<0).points,-200);
  s=action(s,'roll','a',{},[2,2,3,3,4,6]);s=action(s,'resolveFarkle','a');
  assert.equal(s.players[0].farkleStreak,1);
  s=action(s,'skip','a');s=action(s,'skip','a');
  s=action(s,'roll','a',{},[1,2,3,4,6,6]);s=action(s,'bank','a',{indices:[0]});
  assert.equal(s.players[0].farkleStreak,0);
  assert.equal(s.players[0].score,100);
});
test('legacy negative scores are repaired; penalty disabled at zero',()=>{
  let s=start({entry:0,farklePenalty:100});
  s.players[0].score=-50;s.players[1].score=-100;s.players[2].score=-100;
  s=action(s,'end','a');assert.deepEqual(s.winners,['a','b','c']);assert.ok(s.players.every(p=>p.score===0));
  s=start({farklePenalty:0});
  s.players[0].farkleStreak=2;
  s=action(s,'roll','a',{},[2,2,3,3,4,6]);s=action(s,'resolveFarkle','a');
  assert.equal(s.players[0].score,0);
});

test('third Farkle deducts exactly the affordable amount, including zero, and resets the streak',()=>{
  for(const [score,deduction] of [[700,500],[500,500],[100,100],[0,0]]){
    let s=start({entry:0,farklePenalty:500});
    s.players[0].score=score;s.players[0].farkleStreak=2;
    s=action(s,'roll','a',{},[2,2,3,3,4,6]);
    assert.equal(s.lastRoll.penalty,deduction);
    s=action(s,'resolveFarkle','a');
    assert.equal(s.players[0].score,score-deduction);
    assert.equal(s.players[0].farkleStreak,0);
    assert.equal(s.history[0].points,deduction?-deduction:0);
  }
});
