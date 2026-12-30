import { firebaseConfig } from './firebase-config.js';
import { newRoom, applyAction, secureRoll, list, FARKLE_DELAY_MS } from './game.js';
const SDK='https://www.gstatic.com/firebasejs/13.5.1/';
let firebase;
export const configured = () => Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId && firebaseConfig.databaseURL);
export function roomCode() {
  const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes=crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map(b=>alphabet[b%alphabet.length]).join('');
}
export const cleanCode=s=>String(s||'').trim().toUpperCase().replace(/\s/g,'');
export const validCode=s=>/^[A-Z0-9]{4,16}$/.test(s);
export const cleanName=s=>String(s||'').trim().slice(0,24);
export const cleanColour=s=>/^#[0-9a-f]{6}$/i.test(s||'')?s.toLowerCase():'#3c5649';
export async function connectFirebase(){
  if(!configured())throw new Error('Online play is not configured. Follow the Firebase setup in README.md, or choose offline practice.');
  if(firebase)return firebase;
  const [a,auth,db]=await Promise.all([
    import(SDK+'firebase-app.js'),import(SDK+'firebase-auth.js'),import(SDK+'firebase-database.js')
  ]);
  const app=a.initializeApp(firebaseConfig), authClient=auth.getAuth(app);
  await authClient.authStateReady();
  if(!authClient.currentUser)await auth.signInAnonymously(authClient);
  firebase={db, database:db.getDatabase(app),uid:authClient.currentUser.uid};
  return firebase;
}
export class OnlineRoom {
  constructor(fb,code,listener,error){
    this.fb=fb;this.code=code;this.uid=fb.uid;this.listener=listener;this.error=error;
    this.base=fb.db.ref(fb.database,'rooms/'+code);
    this.child=(path)=>fb.db.child(this.base,path);
    this.latest=null;this.connected=false;this.closed=false;this.running=false;
    this.unsubs=[];this.pending=false;this.farkleTimer=null;this.farkleKey=null;this.resolvingFarkle=false;
  }
  static async enter({name,code,create,listener,error,avatarColour}){
    const fb=await connectFirebase(), normalized=cleanName(name);
    if(!normalized)throw new Error('Enter a player name.');
    code=cleanCode(code)||(create?roomCode():'');
    if(!validCode(code))throw new Error('Enter a room code of 4–16 letters or numbers.');
    const room=new OnlineRoom(fb,code,listener,error);
    const {db}=fb;
    avatarColour=cleanColour(avatarColour);room.avatarColour=avatarColour;
    const snap=await db.get(room.base), existing=snap.val();
    if(create){
      if(existing)throw new Error('That room code is taken. Try another one.');
      await db.set(room.base,{meta:{host:fb.uid,createdAt:db.serverTimestamp()},
        members:{[fb.uid]:{name:normalized,joinedAt:db.serverTimestamp(),avatarColour}},
        activity:{version:1,lastSeen:db.serverTimestamp()},state:newRoom()});
    }else{
      if(!existing||existing.state?.phase==='closed')throw new Error('Room not found or already closed. Check the code.');
      if(existing.state?.banned?.[fb.uid])throw new Error('You have been removed from this room.');
      const member=existing.members?.[fb.uid];
      if(!member){
        if(existing.state?.phase!=='lobby')throw new Error('The game has already started. Ask the host for a rematch.');
        const count=Object.keys(existing.members||{}).filter(id=>!existing.state?.banned?.[id]).length;
        if(count>=12)throw new Error('This room is full (12 players).');
        await db.set(room.child('members/'+fb.uid),{name:normalized,joinedAt:db.serverTimestamp(),avatarColour});
      }
      await db.update(room.base,{['members/'+fb.uid+'/avatarColour']:avatarColour,'activity/version':1,'activity/lastSeen':db.serverTimestamp()});
    }
    room.watch();
    return room;
  }
  watch(){
    const {db,database}=this.fb;
    this.unsubs.push(db.onValue(this.base,snapshot=>{
      if(this.closed)return;
      this.latest=snapshot.val();
      if(!this.latest){this.error('Room no longer exists.');return;}
      this.emit();this.scheduleFarkle();this.pump();
    },err=>this.error('Room connection: '+err.message)));
    this.unsubs.push(db.onValue(db.ref(database,'.info/connected'),async snap=>{
      this.connected=snap.val()===true;this.emit();this.scheduleFarkle();
      if(this.connected&&!this.closed){
        try{
          // Each connection has its own presence record. A stale connection's
          // disconnect cannot mark a newly refreshed browser offline.
          const id=crypto.randomUUID();
          const memberPath='members/'+this.uid+'/connections/'+id;
          const activityPath='activity/connections/'+this.uid+'/'+id;
          const disconnect=db.onDisconnect(this.base);
          this.presence={memberPath,activityPath};this.disconnect=disconnect;
          const removal=()=>({[memberPath]:null,[activityPath]:null,'activity/lastSeen':db.serverTimestamp()});
          // Both presence records and the inactivity timestamp change atomically.
          await disconnect.update(removal());
          if(!this.closed&&this.connected&&this.presence?.memberPath===memberPath)
            await db.update(this.base,{[memberPath]:true,[activityPath]:true,['members/'+this.uid+'/avatarColour']:this.avatarColour||'#3c5649','activity/version':1,'activity/lastSeen':db.serverTimestamp()});
        }catch(e){if(!this.closed)this.error('Presence: '+e.message);}
      }
      this.pump();
    }));
  }
  get host(){return this.latest?.meta?.host;}
  get members(){
    return Object.entries(this.latest?.members||{}).map(([uid,m])=>({...m,uid,online:Object.keys(m.connections||{}).length>0}))
      .filter(m=>!this.latest?.state?.banned?.[m.uid]).sort((a,b)=>(a.joinedAt||0)-(b.joinedAt||0)||a.uid.localeCompare(b.uid));
  }
  emit(){
    if(!this.latest||this.closed)return;
    this.listener({state:this.latest.state,uid:this.uid,host:this.host,members:this.members,
      code:this.code,online:true,connected:this.connected,pending:Boolean(this.latest.requests?.[this.uid])||this.pending});
  }
  async setAvatar(colour){
    this.avatarColour=cleanColour(colour);
    if(this.closed||!this.connected)return;
    await this.fb.db.set(this.child('members/'+this.uid+'/avatarColour'),this.avatarColour);
  }
  scheduleFarkle(){
    const state=this.latest?.state;
    if(this.closed||!this.connected||this.host!==this.uid||state?.phase!=='playing'||state?.turn?.stage!=='farkled'){
      clearTimeout(this.farkleTimer);this.farkleTimer=null;this.farkleKey=null;return;
    }
    const key=state.lastRoll?.rollRev??state.rev;
    if(this.resolvingFarkle||(this.farkleTimer&&this.farkleKey===key))return;
    clearTimeout(this.farkleTimer);this.farkleKey=key;
    // Wait the full presentation time from when the committed failed roll is seen.
    const delay=Math.max(FARKLE_DELAY_MS,Number(state.turn.resolveAt||0)-Date.now());
    this.farkleTimer=setTimeout(()=>{this.farkleTimer=null;this.resolveFarkle();},delay);
  }
  async resolveFarkle(){
    if(this.closed||!this.connected||this.host!==this.uid||this.resolvingFarkle)return;
    this.resolvingFarkle=true;
    const now=Date.now();
    try{
      await this.fb.db.runTransaction(this.child('state'),current=>{
        if(current?.phase!=='playing'||current.turn?.stage!=='farkled'||now<current.turn.resolveAt)return;
        return applyAction(current,{type:'resolveFarkle',rev:current.rev},this.uid,{host:this.uid,now,members:this.members});
      },{applyLocally:false});
    }catch(e){if(!this.closed&&this.connected)this.error('Farkle sync: '+e.message);}
    finally{this.resolvingFarkle=false;this.scheduleFarkle();}
  }
  async send(action){
    if(this.closed||!this.connected)throw new Error('Connection lost. Wait for reconnection.');
    if(this.pending||this.latest?.requests?.[this.uid])throw new Error('Your previous action is still processing.');
    if(!this.latest?.state||this.latest.state.banned?.[this.uid])throw new Error('You cannot act in this room.');
    this.pending=true;this.emit();
    try{
      const payload={...action,rev:this.latest.state.rev,id:crypto.randomUUID()};
      await this.fb.db.set(this.child('requests/'+this.uid),payload);
    }finally{this.pending=false;this.emit();}
  }
  async pump(){
    if(this.running||this.closed||!this.connected||this.host!==this.uid)return;
    this.running=true;
    let failed=false;
    const {db}=this.fb;
    try{
      while(!this.closed&&this.connected){
        const snap=await db.get(this.child('requests'));
        const pending=Object.entries(snap.val()||{}).sort(([,a],[,b])=>(a.rev||0)-(b.rev||0));
        if(!pending.length)break;
        const [actor,action]=pending[0];
        const members=this.members;
        const outcomes=secureRoll(6),now=Date.now();
        await db.runTransaction(this.child('state'),current=>{
          if(!current)return;
          if(current.receipts?.[actor]?.id===action.id)return current;
          let next;
          let ok=true,message='Action applied.';
          try{
            if(!members.some(m=>m.uid===actor))throw new Error('Player is not in this room.');
            next=applyAction(current,action,actor,{host:this.uid,members,now,roll:n=>outcomes.slice(0,n)});
          }catch(err){ok=false;message=String(err.message||'Action rejected.').slice(0,160);next=structuredClone(current);}
          next.receipts={...(next.receipts||{}),[actor]:{id:action.id,ok,message}};
          return next;
        },{applyLocally:false});
        await db.remove(this.child('requests/'+actor));
      }
    }catch(e){failed=true;if(!this.closed&&this.connected)this.error('Host sync: '+e.message);}
    finally{this.running=false;this.scheduleFarkle();if(!this.closed&&this.connected&&Object.keys(this.latest?.requests||{}).length)setTimeout(()=>this.pump(),failed?2000:50);}
  }
  async leave(){
    this.closed=true;clearTimeout(this.farkleTimer);this.farkleTimer=null;
    this.unsubs.forEach(fn=>fn());
    try{
      if(this.connected&&this.presence){
        await this.fb.db.update(this.base,{[this.presence.memberPath]:null,[this.presence.activityPath]:null,'activity/lastSeen':this.fb.db.serverTimestamp()});
        await this.disconnect?.cancel();
      }
    }catch(e){console.warn('Presence cleanup:',e);}
  }
}
// Offline mode is intentionally separate from Firebase; it uses exactly the same engine.
export class LocalRoom {
  constructor(name,listener,error,avatarColour){
    this.host='local';this.uid='local';this.code='PRACTICE';this.listener=listener;this.error=error;
    this.state=newRoom();this.members=[{uid:'local',name,online:true,avatarColour:cleanColour(avatarColour)}];this.farkleTimer=null;this.closed=false;this.emit();
  }
  emit(){this.listener({state:this.state,uid:this.uid,host:this.host,members:this.members,code:this.code,online:false,connected:true,pending:false});}
  async setAvatar(colour){this.members[0].avatarColour=cleanColour(colour);this.emit();}
  async send(action){
    if(this.closed)throw new Error('Room closed.');
    this.state=applyAction(this.state,{...action,rev:this.state.rev},this.uid,{host:this.host,members:this.members,local:true,now:Date.now()});
    this.emit();
    if(this.state.turn?.stage==='farkled'){
      clearTimeout(this.farkleTimer);
      this.farkleTimer=setTimeout(()=>{
        if(this.closed||this.state.turn?.stage!=='farkled')return;
        this.state=applyAction(this.state,{type:'resolveFarkle',rev:this.state.rev},this.uid,{host:this.host,members:this.members,local:true,now:Date.now()});
        this.emit();
      },FARKLE_DELAY_MS+10);
    }
  }
  async leave(){this.closed=true;clearTimeout(this.farkleTimer);}
}
