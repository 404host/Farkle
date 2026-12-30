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
