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
  return {host:clients[0],guest:clients[1],read,write,errors};
}
test('room codes and configuration detection',()=>{
  assert.equal(cleanCode(' aB 12 '),'AB12');assert.ok(validCode(roomCode()));
  assert.equal(validCode('A/BC12'),false);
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
