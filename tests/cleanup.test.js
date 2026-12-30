import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanupDecision,sweep,ROOM_IDLE_MS} from '../scripts/cleanup-rooms.mjs';
const now=1000000000;
const room=(last=now-ROOM_IDLE_MS,extra={})=>({meta:{host:'h',createdAt:last-1000},members:{h:{joinedAt:last-1000}},activity:{version:1,lastSeen:last,...extra}});
test('24-hour cleanup protects connected rooms, recent joins and exact boundary',()=>{
  assert.equal(cleanupDecision(room(now-ROOM_IDLE_MS+1),now),'keep');
  assert.equal(cleanupDecision(room(now-ROOM_IDLE_MS),now),'delete');
  const connected=room();connected.members.h.connections={x:true};
  assert.equal(cleanupDecision(connected,now),'keep');
  assert.equal(cleanupDecision(room(now-ROOM_IDLE_MS,{connections:{h:{x:true}}}),now),'keep');
  const recent=room();recent.members.g={joinedAt:now-5};
  assert.equal(cleanupDecision(recent,now),'keep');
  assert.equal(cleanupDecision(room(undefined,{lastSeen:null}),now),'keep');
});
test('legacy rooms start their timeout only when observed empty; active legacy resets',()=>{
  const legacy={meta:{host:'h'},members:{h:{}}};
  assert.equal(cleanupDecision(legacy,now),'mark-legacy');
  legacy.activity={legacyEmptySince:now-ROOM_IDLE_MS+1};
  assert.equal(cleanupDecision(legacy,now),'keep');
  legacy.activity.legacyEmptySince=now-ROOM_IDLE_MS;
  assert.equal(cleanupDecision(legacy,now),'delete');
  legacy.members.h.connections={x:true};
  assert.equal(cleanupDecision(legacy,now),'reset-legacy');
});
test('sweep deletes only with matching ETag and counts concurrent changes, dry run writes nothing',async()=>{
  const a=room(),b=room(),c=room(now-1000);
  const records={AAAA:a,BBBB:b,CCCC:c};
  let deletions=[];
  const fetcher=async(url,options)=>{
    const parts=url.pathname.split('/').filter(Boolean);
    if(parts.length===1)return new Response(JSON.stringify({AAAA:true,BBBB:true,CCCC:true}));
    const code=parts[1].replace('.json','');
    if(options.method==='DELETE'){
      assert.equal(options.headers['If-Match'],'"verified"');
      deletions.push(code);
      return new Response('null',{status:code==='BBBB'?412:200});
    }
    assert.equal(options.headers['X-Firebase-ETag'],'true');
    return new Response(JSON.stringify(records[code]),{headers:{etag:'"verified"'}});
  };
  const args={databaseURL:'https://test.firebaseio.com',token:'test-token',now,fetcher};
  let result=await sweep({...args,dryRun:true});
  assert.equal(result.eligible,2);assert.deepEqual(deletions,[]);
  result=await sweep(args);
  assert.deepEqual(deletions,['AAAA','BBBB']);assert.equal(result.deleted,1);assert.equal(result.changedDuringCheck,1);
  assert.equal(result.occupiedOrRecent,1);
});
test('cleanup also discovers 2- and 3-character room codes, but skips invalid keys',async()=>{
  const reads=[],deleted=[];
  const fetcher=async(url,options)=>{
    const parts=url.pathname.split('/').filter(Boolean);
    if(parts.length===1)return new Response(JSON.stringify({AB:true,ABC:true,A:true,'BAD-KEY':true}));
    const code=parts[1].replace('.json','');
    if(options.method==='DELETE'){deleted.push(code);return new Response('null');}
    reads.push(code);return new Response(JSON.stringify(room()),{headers:{etag:'"verified"'}});
  };
  const result=await sweep({databaseURL:'https://test.firebaseio.com',token:'test-token',now,fetcher});
  assert.deepEqual(reads,['AB','ABC']);assert.deepEqual(deleted,['AB','ABC']);assert.equal(result.deleted,2);
});
