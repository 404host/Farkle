// Runs in GitHub Actions, NOT in a player's browser. No Admin SDK or service account.
import { pathToFileURL } from 'node:url';
import { firebaseConfig } from '../firebase-config.js';
export const ROOM_IDLE_MS=24*60*60*1000;
const values=x=>Object.values(x||{});
const timestamp=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const hasConnections=x=>values(x).some(v=>v===true);
export function cleanupDecision(room,now=Date.now()){
  if(!room||!room.meta)return 'keep';
  const members=values(room.members);
  const a=room.activity||{};
  // Honor both the original and the new presence records, even for banned players.
  const occupied=members.some(m=>hasConnections(m?.connections))||
    values(a.connections).some(hasConnections);
  const legacy=a.version!==1;
  if(occupied)return legacy&&timestamp(a.legacyEmptySince)?'reset-legacy':'keep';
  if(legacy){
    if(!timestamp(a.legacyEmptySince))return 'mark-legacy';
    return now-a.legacyEmptySince>=ROOM_IDLE_MS?'delete':'keep';
  }
  if(!timestamp(a.lastSeen))return 'keep';
  const lastJoin=Math.max(0,...members.map(m=>timestamp(m?.joinedAt)?m.joinedAt:0));
  return now-Math.max(a.lastSeen,lastJoin)>=ROOM_IDLE_MS?'delete':'keep';
}

export async function sweep({databaseURL,token,dryRun=false,fetcher=fetch,now=Date.now()}){
  const base=new URL(databaseURL);
  if(base.protocol!=='https:'||!/(\.firebaseio\.com|\.firebasedatabase\.app)$/.test(base.hostname))throw new Error('Invalid Firebase Realtime Database URL.');
  const url=(path,params={})=>{
    const u=new URL(path+'.json',base.origin);u.searchParams.set('auth',token);
    for(const [k,v] of Object.entries(params))u.searchParams.set(k,String(v));return u;
  };
  async function req(path,options={},params={}){
    // Avoid reporting full URLs, response bodies, credentials or room codes in public Actions logs.
    let response;
    try{response=await fetcher(url(path,params),options);}catch{throw new Error('Firebase database network request failed.');}
    if(response.status===412)return response;
    if(!response.ok)throw new Error('Firebase database request failed (HTTP '+response.status+'). Check the cleanup user UID and published security rules.');
    return response;
  }
  const counts={checked:0,occupiedOrRecent:0,eligible:0,deleted:0,legacyStarted:0,legacyReset:0,changedDuringCheck:0};
  const keys=await (await req('/rooms',{}, {shallow:true})).json();
  for(const key of Object.keys(keys||{})){
    if(!/^[A-Z0-9]{2,16}$/.test(key))continue;
    const path='/rooms/'+key;
    const read=await req(path,{headers:{'X-Firebase-ETag':'true'}});
    const room=await read.json();counts.checked++;
    const action=cleanupDecision(room,now);
    if(action==='keep'){counts.occupiedOrRecent++;continue;}
    if(action==='mark-legacy'){
      counts.legacyStarted++;
      if(!dryRun)await req(path+'/activity/legacyEmptySince',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({'.sv':'timestamp'})});
    }else if(action==='reset-legacy'){
      counts.legacyReset++;
      if(!dryRun)await req(path+'/activity/legacyEmptySince',{method:'DELETE'});
    }else if(action==='delete'){
      counts.eligible++;
      if(dryRun)continue;
      const etag=read.headers.get('etag');
      // Atomically refuse deletion if anyone enters, connects, or modifies the room.
      if(!etag){counts.changedDuringCheck++;continue;}
      const result=await req(path,{method:'DELETE',headers:{'If-Match':etag}});
      if(result.status===412)counts.changedDuringCheck++;
      else counts.deleted++;
    }
  }
  return counts;
}
async function main(){
  const email=process.env.FIREBASE_CLEANUP_EMAIL;
  const password=process.env.FIREBASE_CLEANUP_PASSWORD;
  if(!email||!password){console.log('Cleanup not configured: set the two GitHub Actions secrets. No rooms were deleted.');return;}
  if(!firebaseConfig.apiKey||!firebaseConfig.databaseURL)throw new Error('firebase-config.js has no Firebase connection.');
  const authURL=new URL('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword');
  authURL.searchParams.set('key',firebaseConfig.apiKey);
  let response;
  try{response=await fetch(authURL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});}
  catch{throw new Error('Firebase authentication network request failed.');}
  if(!response.ok)throw new Error('Cleanup account sign-in failed (HTTP '+response.status+'). Check Email/Password sign-in and the GitHub secrets.');
  const {idToken}=await response.json();
  if(!idToken)throw new Error('No cleanup ID token returned.');
  const dryRun=process.env.DRY_RUN==='true';
  const counts=await sweep({databaseURL:firebaseConfig.databaseURL,token:idToken,dryRun});
  console.log((dryRun?'Dry run: ':'Cleanup: ')+JSON.stringify(counts));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  main().catch(e=>{console.error(e.message||'Cleanup failed.');process.exitCode=1;});
}
