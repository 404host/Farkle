import test from 'node:test';
import assert from 'node:assert/strict';
import {OnlineRoom,LocalRoom,validCode,cleanCode,roomCode,configured} from '../multiplayer.js';
import {newRoom,applyAction,FARKLE_DELAY_MS} from '../game.js';
import {readFileSync} from 'node:fs';

function mockRoom(){
  const initial={
    meta:{host:'host',createdAt:1},state:newRoom(),
    members:{host:{name:'Host',joinedAt:1,connections:{h:true}},guest:{name:'Guest',joinedAt:2,connections:{g:true}}},
  };
  const rooms={CODE1234:initial};const clients=[];
  function read(path){
    let target={rooms};
    for(const k of path.split('/').filter(Boolean))target=target?.[k];
    return target===undefined?null:structuredClone(target);
  }
  function write(path,value){
    const parts=path.split('/').filter(Boolean);let target={rooms};
    for(const k of parts.slice(0,-1)){target[k]??={};target=target[k];}
    if(value===null)delete target[parts.at(-1)];else target[parts.at(-1)]=structuredClone(value);
    for(const c of clients){c.latest=read('rooms/CODE1234');c.emit();}
  }
  const db={
    ref:(_,path)=>path,child:(path,rel)=>path+'/'+rel,
    get:async path=>({val:()=>read(path)}),
    onValue:()=>()=>{},
    serverTimestamp:()=>Date.now(),
    update:async(path,values)=>{for(const [k,v] of Object.entries(values))write(path+'/'+k,v);},
    set:async(path,val)=>write(path,val),
    remove:async path=>write(path,null),
    runTransaction:async(path,updater)=>{
      const original=read(path);
      const first=updater(structuredClone(original)),second=updater(structuredClone(original));
      assert.deepEqual(first,second,'Transaction replay must be deterministic');
      if(second!==undefined)write(path,second);
      return {committed:second!==undefined};
    }
  };
  const errors=[];
  for(const uid of ['host','guest']){
    const client=new OnlineRoom({db,database:{},uid},'CODE1234',()=>{},e=>errors.push(e));
    client.latest=read('rooms/CODE1234');client.connected=true;clients.push(client);
  }
  async function join(uid,name='Late arrival',options={}){
    const c=await OnlineRoom.enterWithFirebase({db,database:{},uid},{name,code:'CODE1234',create:false,listener:()=>{},error:e=>errors.push(e),...options});
    c.latest=read('rooms/CODE1234');c.connected=true;clients.push(c);
    // Simulate the connection established by the real onValue presence watcher.
    write('rooms/CODE1234/members/'+uid+'/connections/'+uid+'-test',true);
    return c;
  }
  return {host:clients[0],guest:clients[1],read,write,errors,join};
}
test('room codes and configuration detection',()=>{
  assert.equal(cleanCode(' aB 12 '),'AB12');assert.ok(validCode(roomCode()));
  assert.equal(validCode('A/BC12'),false);assert.equal(validCode('AB'),true);assert.equal(validCode('ABC'),true);assert.equal(validCode('A'),false);assert.equal(validCode('ABCDEFGHIJKLMNOPQ'),false);
  assert.equal(typeof configured(),"boolean");
});
test('simulated transport: host authority, stale/illegal request, transaction retry, game synchronization',async()=>{
  const {host,guest,read,write,errors}=mockRoom();
  await guest.send({type:'settings',settings:{target:10}});await host.pump();
  assert.equal(read('rooms/CODE1234/state').settings.target,10000);
  assert.equal(read('rooms/CODE1234/state/receipts/guest').ok,false);
  await host.send({type:'settings',settings:{target:250,entry:0,pairs:true,pairValues:[0,125,0,0,0,0]}});
  await host.pump();assert.equal(guest.latest.state.settings.target,250);
  await host.send({type:'start'});await host.pump();
  assert.equal(guest.latest.state.phase,'playing');assert.equal(guest.latest.state.current,'host');
  await guest.send({type:'roll'});await host.pump();assert.equal(guest.latest.state.receipts.guest.ok,false);
  await host.send({type:'roll'});await host.pump();assert.equal(host.latest.state.rev,3);
  assert.deepEqual(host.latest.state,guest.latest.state);
  const old=read('rooms/CODE1234/state'),id=old.receipts.host.id;
  write('rooms/CODE1234/requests/host',{id,type:'roll',rev:2});await host.pump();
  assert.deepEqual(read('rooms/CODE1234/state'),old);
  assert.equal(read('rooms/CODE1234/requests/host'),null);
  assert.deepEqual(errors,[]);await host.leave();await guest.leave();
});
test('offline transport use of same reducer',async()=>{
  let last;
  const local=new LocalRoom('Practice user',v=>{last=v;},()=>{});
  await local.send({type:'settings',settings:{target:25,entry:0}});
  await local.send({type:'start'});
  assert.equal(last.state.phase,'playing');assert.equal(last.state.settings.target,25);
  assert.equal(last.online,false);
});
test('security rules deny unauthenticated global access; host-only state and own request checks present',()=>{
  const r=JSON.parse(readFileSync(new URL('../database.rules.json',import.meta.url),'utf8')).rules;
  assert.equal(r['.read'],false);assert.equal(r['.write'],false);
  const room=r.rooms.$code;
  assert.match(room.state['.write'],/meta\/host/);
  assert.match(room.requests.$uid['.write'],/auth.uid === \$uid/);
  assert.match(room.requests.$uid['.write'],/!data.exists/);
  assert.match(room.members.$uid['.write'],/auth.uid === \$uid/);
});
test('host schedules automatic failed-roll resolution, and avatar colour syncs',async()=>{
  const {host,guest,write,errors}=mockRoom();
  await guest.setAvatar('#FF0088');
  assert.equal(host.members.find(m=>m.uid==='guest').avatarColour,'#ff0088');
  const members=host.members;
  let s=applyAction(newRoom({entry:0}),{type:'start',rev:0},'host',{host:'host',members});
  s=applyAction(s,{type:'roll',rev:s.rev},'host',{host:'host',members,now:Date.now(),roll:()=>[2,2,3,3,4,6]});
  write('rooms/CODE1234/state',s);
  host.scheduleFarkle();
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(guest.latest.state.current,'host');
  assert.equal(guest.latest.state.turn.stage,'farkled');
  await new Promise(resolve=>setTimeout(resolve,FARKLE_DELAY_MS));
  assert.equal(guest.latest.state.current,'guest');
  assert.deepEqual(host.latest.state,guest.latest.state);
  assert.deepEqual(errors,[]);
  await host.leave();await guest.leave();
});
test('away deadline is synchronized across clients; only the host skips, and returning cancels stale timers',async()=>{
  const {AWAY_DELAY_MS,awayDeadline}=await import('../game.js');
  const {host,guest,write,errors}=mockRoom();
  try{
    let s=applyAction(newRoom({entry:0}),{type:'start',rev:0},'host',{host:'host',members:host.members});
    s=applyAction(s,{type:'away',rev:s.rev},'host',{host:'host',now:Date.now()-AWAY_DELAY_MS+150});
    write('rooms/CODE1234/state',s);
    guest.scheduleAway();assert.equal(guest.awayTimer,null);
    host.scheduleAway();assert.ok(host.awayTimer);
    await new Promise(resolve=>setTimeout(resolve,300));
    assert.equal(guest.latest.state.current,'guest');
    assert.equal(guest.latest.state.players[0].lostTurns,1);
    assert.deepEqual(host.latest.state,guest.latest.state);
    s=applyAction(host.latest.state,{type:'away',rev:host.latest.state.rev},'guest',{host:'host',now:Date.now()-AWAY_DELAY_MS+150});
    write('rooms/CODE1234/state',s);host.scheduleAway();
    const key=s.current+':'+s.turnNo+':'+awayDeadline(s);
    await guest.send({type:'back'});await host.pump();
    await new Promise(resolve=>setTimeout(resolve,250));
    await host.resolveAway(key);
    assert.equal(host.latest.state.current,'guest');
    assert.equal(host.latest.state.players[1].lostTurns,0);
    assert.deepEqual(errors,[]);
  }finally{await host.leave();await guest.leave();}
});
test('chat messages sync independently of game revision and are length checked',async()=>{
  const {host,guest,read,errors}=mockRoom();
  try{
    let seen;host.listener=v=>{seen=v};
    const rev=host.latest.state.rev;
    await guest.sendChat(' Hello team! ');
    assert.equal(seen.chat.length,1);
    assert.equal(seen.chat[0].text,'Hello team!');
    assert.equal(seen.chat[0].uid,'guest');
    assert.equal(seen.chat[0].name,'Guest');
    assert.equal(read('rooms/CODE1234/state').rev,rev);
    await assert.rejects(guest.sendChat(' '),/1–500/);
    await assert.rejects(guest.sendChat('x'.repeat(501)),/1–500/);
    assert.deepEqual(errors,[]);
  }finally{await host.leave();await guest.leave();}
});
test('host trims room chat to latest 100; guests do not trim',async()=>{
  const {host,guest,write,read}=mockRoom();
  try{
    const chat=Object.fromEntries(Array.from({length:105},(_,i)=>['msg'+i,{uid:'guest',name:'Guest',text:String(i),createdAt:i}]));
    write('rooms/CODE1234/chat',chat);
    await guest.trimChat();
    assert.equal(Object.keys(read('rooms/CODE1234/chat')).length,105);
    await host.trimChat();
    assert.equal(Object.keys(read('rooms/CODE1234/chat')).length,100);
    assert.equal(read('rooms/CODE1234/chat/msg0'),null);
    assert.equal(read('rooms/CODE1234/chat/msg104').text,'104');
  }finally{await host.leave();await guest.leave();}
});
test('chat rules restrict creation to authenticated members, immutable own messages, and host pruning',()=>{
  const rules=JSON.parse(readFileSync(new URL('../database.rules.json',import.meta.url),'utf8')).rules.rooms.$code;
  const chat=rules.chat.$message;
  assert.match(chat['.write'],/members.*auth.uid/);
  assert.match(chat['.write'],/!data.exists/);
  assert.match(chat['.write'],/state\/banned/);
  assert.match(chat.text['.validate'],/length <= 500/);
  assert.match(chat.name['.validate'],/members/);
  assert.equal(chat.$other['.validate'],false);
  assert.match(rules['.write'],/ZNj907JIbrNnNnfzb3vAVMZppPw2/);
});
test('host schedules a connected inactive player for automatic away and syncs missed credit',async()=>{
  const {FIRST_ROLL_DELAY_MS,firstRollDeadline}=await import('../game.js');
  const {host,guest,write,errors}=mockRoom();
  try{
    const s=applyAction(newRoom({entry:0}),{type:'start',rev:0},'host',{host:'host',members:host.members,now:Date.now()-FIRST_ROLL_DELAY_MS+150});
    write('rooms/CODE1234/state',s);
    guest.scheduleAway();assert.equal(guest.awayTimer,null);
    host.scheduleAway();
    await new Promise(resolve=>setTimeout(resolve,300));
    assert.equal(guest.latest.state.current,'guest');
    assert.equal(guest.latest.state.players[0].away,true);
    assert.equal(guest.latest.state.players[0].lostTurns,1);
    assert.ok(firstRollDeadline(guest.latest.state)>Date.now());
    assert.deepEqual(host.latest.state,guest.latest.state);
    assert.deepEqual(errors,[]);
  }finally{await host.leave();await guest.leave();}
});
test('a roll just before expiry cancels a stale connected timer on every client',async()=>{
  const {FIRST_ROLL_DELAY_MS,firstRollDeadline}=await import('../game.js');
  const {host,guest,write,errors}=mockRoom();
  try{
    let s=applyAction(newRoom({entry:0}),{type:'start',rev:0},'host',{host:'host',members:host.members,now:Date.now()-FIRST_ROLL_DELAY_MS+150});
    write('rooms/CODE1234/state',s);host.scheduleAway();
    const key=s.current+':'+s.turnNo+':'+firstRollDeadline(s);
    s=applyAction(s,{type:'roll',rev:s.rev},'host',{host:'host',now:Date.now(),roll:()=>[1,2,3,4,6,6]});
    write('rooms/CODE1234/state',s);host.scheduleAway();
    await new Promise(resolve=>setTimeout(resolve,220));
    await host.resolveAway(key);
    assert.equal(guest.latest.state.current,'host');
    assert.equal(guest.latest.state.turn.stage,'rolled');
    assert.equal(guest.latest.state.players[0].away,false);
    assert.equal(guest.latest.state.players[0].lostTurns,0);
    assert.deepEqual(errors,[]);
  }finally{await host.leave();await guest.leave();}
});
test('late spectator joins via the real admission path, watches and chats without altering current roster',async()=>{
  const {isSpectator}=await import('../game.js');
  const {host,guest,read,write,join,errors}=mockRoom();
  let late;
  try{
    await host.send({type:'start'});await host.pump();
    const before=read('rooms/CODE1234/state');
    late=await join('late','Late player',{avatarColour:'#ff00aa'});
    assert.deepEqual(read('rooms/CODE1234/state'),before);
    assert.equal(read('rooms/CODE1234/members/late').name,'Late player');
    assert.equal(host.members.find(m=>m.uid==='late').avatarColour,'#ff00aa');
    assert.equal(isSpectator(late.latest.state,'late'),true);
    assert.equal(isSpectator(late.latest.state,'guest'),false);
    assert.equal(late.latest.state.players.length,2);
    await late.sendChat('Hello from the sidelines');
    assert.deepEqual(read('rooms/CODE1234/state'),before);
    assert.equal(Object.values(read('rooms/CODE1234/chat'))[0].uid,'late');
    await assert.rejects(late.send({type:'roll'}),/spectating/);
    await assert.rejects(late.send({type:'away'}),/spectating/);
    // A forged request is still rejected by the host reducer.
    write('rooms/CODE1234/requests/late',{id:'forged',type:'bank',rev:before.rev,indices:[0]});
    await host.pump();
    assert.equal(host.latest.state.receipts.late.ok,false);
    assert.match(host.latest.state.receipts.late.message,/spectating/);
    assert.equal(host.latest.state.rev,before.rev);
    assert.equal(host.latest.state.current,before.current);
    assert.deepEqual(host.latest.state.players,before.players);
    await host.send({type:'rematch'});await host.pump();
    assert.equal(late.latest.state.phase,'lobby');
    assert.equal(isSpectator(late.latest.state,'late'),false);
    await host.send({type:'start'});await host.pump();
    assert.deepEqual(late.latest.state.players.map(p=>p.uid),['host','guest','late']);
    assert.equal(late.latest.state.players.find(p=>p.uid==='late').score,0);
    assert.equal(isSpectator(late.latest.state,'late'),false);
    assert.deepEqual(errors,[]);
  }finally{await late?.leave();await host.leave();await guest.leave();}
});
test('spectators cannot affect winner selection; joining after end waits in room for next start',async()=>{
  const {isSpectator}=await import('../game.js');
  const {host,guest,join,errors}=mockRoom();let late,after;
  try{
    await host.send({type:'start'});await host.pump();
    late=await join('late');
    await host.send({type:'end'});await host.pump();
    assert.equal(late.latest.state.phase,'finished');
    assert.deepEqual(late.latest.state.winners,['host','guest']);
    after=await join('after','After the game');
    assert.equal(isSpectator(after.latest.state,'after'),true);
    await after.sendChat('Ready for the next game');
    await host.send({type:'rematch'});await host.pump();
    await host.send({type:'start'});await host.pump();
    assert.ok(after.latest.state.players.some(p=>p.uid==='after'));
    assert.ok(after.latest.state.players.some(p=>p.uid==='late'));
    assert.deepEqual(errors,[]);
  }finally{await after?.leave();await late?.leave();await host.leave();await guest.leave();}
});
test('active existing player rejoining preserves roster and is not classified as spectator',async()=>{
  const {isSpectator}=await import('../game.js');
  const {host,guest,join,read}=mockRoom();let rejoin;
  try{
    await host.send({type:'start'});await host.pump();
    const before=read('rooms/CODE1234/state');
    rejoin=await join('guest','Different name');
    assert.equal(isSpectator(rejoin.latest.state,'guest'),false);
    assert.deepEqual(rejoin.latest.state,before);
    assert.equal(read('rooms/CODE1234/members/guest').name,'Guest');
  }finally{await rejoin?.leave();await host.leave();await guest.leave();}
});
test('host can remove spectator; banned, closed and full rooms reject new joins',async()=>{
  const {host,guest,join,read,write}=mockRoom();let late;
  try{
    await host.send({type:'start'});await host.pump();
    late=await join('late');await host.send({type:'remove',target:'late'});await host.pump();
    assert.ok(host.latest.state.banned.late>Date.now());
    assert.equal(host.latest.state.players.length,2);
    assert.equal(host.latest.state.current,'host');
    await assert.rejects(join('late'),/kicked.*Rejoin in/);
    await assert.rejects(late.sendChat('cannot send'),/cannot chat/);
    for(let i=0;i<10;i++)write('rooms/CODE1234/members/p'+i,{name:'Player '+i,joinedAt:i+10});
    await assert.rejects(join('overflow'),/full/);
    await host.send({type:'close'});await host.pump();
    await assert.rejects(join('closed'),/closed/);
    assert.equal(read('rooms/CODE1234/members/closed'),null);
  }finally{await late?.leave();await host.leave();await guest.leave();}
});
test('Firebase member write rule allows own new member in playing and finished but retains bans and host-only state',()=>{
  const rules=JSON.parse(readFileSync(new URL('../database.rules.json',import.meta.url),'utf8')).rules.rooms.$code;
  const join=rules.members.$uid['.write'];
  assert.match(join,/auth.uid === \$uid/);
  for(const phase of ['lobby','playing','finished'])assert.ok(join.includes("state/phase').val() === '"+phase+"'"));
  assert.match(join,/!root.*state\/banned/);
  assert.ok(!join.includes("state/phase').val() === 'closed'"));
  assert.match(rules.state['.write'],/meta\/host/);
  assert.match(rules.chat.$message['.write'],/members.*auth.uid/);
  assert.match(rules['.write'],/ZNj907JIbrNnNnfzb3vAVMZppPw2/);
});
test('host kick removes member from lobby and scoreboard plus history, preserving bans in rematch',async()=>{
  const {host,guest,join,read,write,errors}=mockRoom();
  let third;
  try{
    third=await join('third','Third player');
    await host.send({type:'start'});await host.pump();
    let s=host.latest.state;
    const reduce=(type,actor,extra={},dice)=>applyAction(s,{type,rev:s.rev,...extra},actor,{host:'host',members:host.members,now:Date.now(),roll:dice?()=>dice:undefined});
    // A standard straight makes the guest a scoring player.
    s=reduce('skip','host');
    s=reduce('roll','guest',{},[1,2,3,4,5,6]);
    s=reduce('bank','guest',{indices:[0,1,2,3,4,5]});
    write('rooms/CODE1234/state',s);
    assert.equal(s.players.find(p=>p.uid==='guest').score,1500);
    assert.ok(s.history.some(h=>h.uid==='guest'));
    await host.send({type:'remove',target:'guest'});await host.pump();
    const after=read('rooms/CODE1234/state');
    assert.ok(after.banned.guest>Date.now());
    assert.equal(host.members.some(m=>m.uid==='guest'),false);
    assert.equal(third.members.some(m=>m.uid==='guest'),false);
    assert.ok(!after.players.some(p=>p.uid==='guest'));
    assert.ok(!after.history.some(h=>h.uid==='guest'));
    assert.equal(after.current,'third');
    await assert.rejects(guest.sendChat('not allowed'),/cannot chat/);
    await host.send({type:'rematch'});await host.pump();
    assert.equal(host.latest.state.phase,'lobby');
    assert.equal(host.members.some(m=>m.uid==='guest'),false);
    await host.send({type:'start'});await host.pump();
    assert.deepEqual(host.latest.state.players.map(p=>p.uid),['host','third']);
    assert.deepEqual(errors,[]);
  }finally{await third?.leave();await host.leave();await guest.leave();}
});

test('spectator joinGame flows through the host request queue and room wins synchronize through rematch',async()=>{
  const {host,guest,join,read,errors}=mockRoom();let late;
  try{
    await host.send({type:'settings',settings:{entry:0,target:100,ending:'instant'}});await host.pump();
    await host.send({type:'start'});await host.pump();
    late=await join('late','Late player',{avatarColour:'#ff00aa'});
    const before=read('rooms/CODE1234/state');
    await late.send({type:'joinGame'});await host.pump();
    const after=read('rooms/CODE1234/state');
    assert.equal(after.receipts.late.ok,true);
    assert.deepEqual(after.players.map(p=>p.uid),['host','guest','late']);
    assert.equal(after.players[2].score,0);assert.equal(after.players[2].lostTurns,0);
    assert.deepEqual(after.turn,before.turn);assert.equal(after.gameplayRev,before.gameplayRev);
    assert.deepEqual(guest.latest.state.players,after.players);
    await assert.rejects(late.send({type:'joinGame'}),/cannot join/);
    await late.send({type:'roll'});await host.pump();
    assert.equal(late.latest.state.receipts.late.ok,false);
    await host.send({type:'end'});await host.pump();
    assert.deepEqual(late.latest.state.leaderboard,[{name:'Guest',wins:1},{name:'Host',wins:1},{name:'Late player',wins:1}]);
    await host.send({type:'rematch'});await host.pump();
    assert.deepEqual(guest.latest.state.leaderboard,late.latest.state.leaderboard);
    assert.equal(guest.latest.state.phase,'lobby');
    assert.deepEqual(errors,[]);
  }finally{await late?.leave();await guest.leave();await host.leave();}
});

test('after cooling down a kicked member explicitly rejoins as spectator, chats, and joins at zero',async()=>{
  const {host,guest,join,read,write,errors}=mockRoom();let third,returned;
  try{
    third=await join('third','Third player');
    await host.send({type:'start'});await host.pump();
    await host.send({type:'remove',target:'guest'});await host.pump();
    assert.ok(host.latest.state.banned.guest>Date.now());
    assert.ok(!host.members.some(m=>m.uid==='guest'));
    await assert.rejects(join('guest'),/kicked.*Rejoin in/);
    await assert.rejects(guest.sendChat('too soon'),/cannot chat/);
    // Simulate the passage of ten seconds without slowing the test.
    write('rooms/CODE1234/state/banned/guest',Date.now()-1);
    // Expiry alone cannot restore the removed player or permit chat.
    assert.ok(!host.members.some(m=>m.uid==='guest'));
    await assert.rejects(guest.sendChat('still not returned'),/cannot chat/);
    returned=await join('guest','Guest');
    const marker=read('rooms/CODE1234/members/guest/rejoinedAt');
    assert.ok(marker>=read('rooms/CODE1234/state/banned/guest'));
    assert.ok(host.members.some(m=>m.uid==='guest'));
    let displayed;returned.listener=v=>{displayed=v;};returned.emit();
    assert.equal(displayed.state.banned.guest,undefined);
    assert.ok(!returned.latest.state.players.some(p=>p.uid==='guest'));
    await returned.sendChat('I am back');
    await returned.send({type:'joinGame'});await host.pump();
    const p=returned.latest.state.players.find(p=>p.uid==='guest');
    assert.equal(p.score,0);assert.equal(p.lostTurns,0);
    assert.equal(returned.latest.state.banned.guest,undefined);
    assert.deepEqual(errors,[]);
  }finally{await returned?.leave();await third?.leave();await host.leave();await guest.leave();}
});
test('rules permit 2-character rooms and require server-validated return after the kick deadline',()=>{
  const room=JSON.parse(readFileSync(new URL('../database.rules.json',import.meta.url),'utf8')).rules.rooms.$code;
  assert.ok(room['.read'].includes('{2,16}'));assert.ok(room['.write'].includes('{2,16}'));
  const check=room.members.$uid.rejoinedAt['.validate'];
  assert.match(check,/newData\.val\(\) <= now/);
  assert.match(check,/now >= root.*state\/banned/);
  assert.match(check,/newData\.val\(\) >= root.*state\/banned/);
  assert.match(room.requests.$uid['.write'],/rejoinedAt.*state\/banned/);
  assert.match(room.chat.$message['.write'],/rejoinedAt.*state\/banned/);
  assert.match(room.state['.write'],/meta\/host/);
  assert.match(room['.write'],/ZNj907JIbrNnNnfzb3vAVMZppPw2/);
});
