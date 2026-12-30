import { firebaseConfig } from './firebase-config.js';
import { newRoom, applyAction, secureRoll, list, FARKLE_DELAY_MS, turnTimeout, isSpectator, canJoinGame, memberKicked, kickRemaining, effectiveBans } from './game.js';
const SDK='https://www.gstatic.com/firebasejs/13.5.1/';
let firebase;
export const configured = () => Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId && firebaseConfig.databaseURL);
export function roomCode() {
  const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes=crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map(b=>alphabet[b%alphabet.length]).join('');
}
export const cleanCode=s=>String(s||'').trim().toUpperCase().replace(/\s/g,'');
export const validCode=s=>/^[A-Z0-9]{2,16}$/.test(s);
export const cleanName=s=>String(s||'').trim().slice(0,24);
export const cleanColour=s=>/^#[0-9a-f]{6}$/i.test(s||'')?s.toLowerCase():'#3c5649';
export const CHAT_LIMIT=100;
export const CHAT_MAX_LENGTH=500;
export function orderedChat(chat){
  return Object.entries(chat||{}).filter(([,message])=>message&&typeof message.text==='string')
    .map(([id,message])=>({...message,id}))
    .sort((a,b)=>(a.createdAt||0)-(b.createdAt||0)||a.id.localeCompare(b.id));
}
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
    this.latest=null;this.serverOffset=0;this.connected=false;this.closed=false;this.running=false;
    this.unsubs=[];this.pending=false;this.farkleTimer=null;this.farkleKey=null;this.resolvingFarkle=false;this.awayTimer=null;this.awayKey=null;this.resolvingAway=false;this.trimmingChat=false;
  }
  static async enter(options){
    return OnlineRoom.enterWithFirebase(await connectFirebase(),options);
  }
  static async enterWithFirebase(fb,{name,code,create,listener,error,avatarColour}){
    const normalized=cleanName(name);
    if(!normalized)throw new Error('Enter a player name.');
    code=cleanCode(code)||(create?roomCode():'');
    if(!validCode(code))throw new Error('Enter a room code of 2–16 letters or numbers.');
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
      if(!existing||!['lobby','playing','finished'].includes(existing.state?.phase))throw new Error('Room not found or already closed. Check the code.');
      const member=existing.members?.[fb.uid];
      const kicked=memberKicked(existing.state,fb.uid,member);
      let wait=0;
      if(kicked){
        let offset=0;
        try{const snap=await db.get(db.ref(fb.database,'.info/serverTimeOffset'));const value=snap.val();if(Number.isFinite(value))offset=value;}catch{}
        wait=kickRemaining(existing.state,fb.uid,Date.now()+offset);
      }
      if(kicked&&wait>0)throw new Error('You were kicked. Rejoin in '+Math.ceil(wait/1000)+' seconds.');
      if(!member||kicked){
        const count=Object.entries(existing.members||{}).filter(([id,m])=>!memberKicked(existing.state,id,m)).length;
        if(count>=12)throw new Error('This room is full (12 members, including spectators).');
      }
      if(!member){
        // A kick always retains its member record; do not recreate or evade it.
        if(kicked)throw new Error('You have been removed from this room.');
        await db.set(room.child('members/'+fb.uid),{name:normalized,joinedAt:db.serverTimestamp(),avatarColour});
      }
      const updates={['members/'+fb.uid+'/avatarColour']:avatarColour,'activity/version':1,'activity/lastSeen':db.serverTimestamp()};
      // Firebase rules enforce the timestamp and server-side cooldown.
      // Mere expiry never adds a kicked player back into the lobby.
      if(kicked)updates['members/'+fb.uid+'/rejoinedAt']=db.serverTimestamp();
      try{await db.update(room.base,updates);}
      catch(err){
        if(kicked)throw new Error('Could not rejoin yet. Wait for the 10-second cooldown and check that the updated Firebase rules are published.');
        throw err;
      }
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
      this.emit();this.scheduleFarkle();this.scheduleAway();this.pump();this.trimChat();
    },err=>this.error('Room connection: '+err.message)));
    this.unsubs.push(db.onValue(db.ref(database,'.info/serverTimeOffset'),snap=>{
      const value=snap.val();if(Number.isFinite(value))this.serverOffset=value;
    }));
    this.unsubs.push(db.onValue(db.ref(database,'.info/connected'),async snap=>{
      this.connected=snap.val()===true;this.emit();this.scheduleFarkle();this.scheduleAway();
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
      .filter(m=>!memberKicked(this.latest?.state,m.uid,m)).sort((a,b)=>(a.joinedAt||0)-(b.joinedAt||0)||a.uid.localeCompare(b.uid));
  }
  emit(){
    if(!this.latest||this.closed)return;
    const members=this.members;
    // Present only effective kicks; the host will clear validated returns on
    // its next game transaction. No guest can write the authoritative state.
    const state={...this.latest.state,banned:effectiveBans(this.latest.state,members)};
    this.listener({state,uid:this.uid,host:this.host,members,
      code:this.code,online:true,connected:this.connected,pending:Boolean(this.latest.requests?.[this.uid])||this.pending,chat:orderedChat(this.latest.chat).slice(-CHAT_LIMIT)});
  }
  async sendChat(raw){
    if(this.closed||!this.connected)throw new Error('Connection lost. Wait for reconnection.');
    const member=this.latest?.members?.[this.uid];
    if(!member||memberKicked(this.latest.state,this.uid,member)||this.latest.state?.phase==='closed')throw new Error('You cannot chat in this room.');
    const text=String(raw??'').trim();
    if(!text||text.length>CHAT_MAX_LENGTH)throw new Error('Enter a message of 1–500 characters.');
    const {db}=this.fb;
    await db.set(this.child('chat/'+crypto.randomUUID()),{uid:this.uid,name:member.name,text,createdAt:db.serverTimestamp()});
  }
  async trimChat(){
    if(this.closed||!this.connected||this.host!==this.uid||this.trimmingChat)return;
    const old=orderedChat(this.latest?.chat).slice(0,-CHAT_LIMIT);
    if(!old.length)return;
    this.trimmingChat=true;
    try{await this.fb.db.update(this.child('chat'),Object.fromEntries(old.map(m=>[m.id,null])));}
    catch(e){if(!this.closed&&this.connected)console.warn('Chat history cleanup:',e);}
    finally{this.trimmingChat=false;}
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
  scheduleAway(retryDelay=0){
    const state=this.latest?.state,deadline=state?turnTimeout(state)?.deadline??null:null;
    if(this.closed||!this.connected||this.host!==this.uid||deadline===null){
      clearTimeout(this.awayTimer);this.awayTimer=null;this.awayKey=null;return;
    }
    const key=state.current+':'+state.turnNo+':'+deadline;
    if(this.resolvingAway||(this.awayTimer&&this.awayKey===key))return;
    clearTimeout(this.awayTimer);this.awayKey=key;
    this.awayTimer=setTimeout(()=>{
      this.awayTimer=null;this.resolveAway(key);
    },Math.max(retryDelay,deadline-Date.now(),0));
  }
  async resolveAway(key){
    if(this.closed||!this.connected||this.host!==this.uid||this.resolvingAway)return;
    // Process any already submitted return/action first.
    if(this.running||Object.keys(this.latest?.requests||{}).length){
      this.pump();this.scheduleAway(100);return;
    }
    this.resolvingAway=true;let failed=false;
    const now=Date.now();
    try{
      await this.fb.db.runTransaction(this.child('state'),current=>{
        if(!current)return;
        const timer=turnTimeout(current);
        if(!timer||now<timer.deadline||key!==current.current+':'+current.turnNo+':'+timer.deadline)return;
        return applyAction(current,{type:timer.type,rev:current.rev},this.uid,{host:this.uid,now,members:this.members});
      },{applyLocally:false});
    }catch(e){failed=true;if(!this.closed&&this.connected)this.error('Turn timer sync: '+e.message);}
    finally{this.resolvingAway=false;this.scheduleAway(failed?2000:0);}
  }
  async send(action){
    if(this.closed||!this.connected)throw new Error('Connection lost. Wait for reconnection.');
    if(this.pending||this.latest?.requests?.[this.uid])throw new Error('Your previous action is still processing.');
    if(!this.latest?.state||memberKicked(this.latest.state,this.uid,this.latest.members?.[this.uid]))throw new Error('You cannot act in this room.');
    if(action.type==='joinGame'){
      if(!canJoinGame({...this.latest.state,banned:effectiveBans(this.latest.state,this.members)},this.uid))throw new Error('You cannot join this game right now.');
    }else if(this.uid!==this.host&&isSpectator(this.latest.state,this.uid))throw new Error('You are spectating. Join the game first.');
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
        const outcomes=secureRoll(6),now=Date.now(),serverNow=now+this.serverOffset;
        await db.runTransaction(this.child('state'),current=>{
          if(!current)return;
          if(current.receipts?.[actor]?.id===action.id)return current;
          let next;
          let ok=true,message='Action applied.';
          try{
            if(!members.some(m=>m.uid===actor))throw new Error('Player is not in this room.');
            next=applyAction(current,action,actor,{host:this.uid,members,now,serverNow,roll:n=>outcomes.slice(0,n)});
          }catch(err){ok=false;message=String(err.message||'Action rejected.').slice(0,160);next=structuredClone(current);}
          next.receipts={...(next.receipts||{}),[actor]:{id:action.id,ok,message}};
          return next;
        },{applyLocally:false});
        await db.remove(this.child('requests/'+actor));
      }
    }catch(e){failed=true;if(!this.closed&&this.connected)this.error('Host sync: '+e.message);}
    finally{this.running=false;this.scheduleFarkle();this.scheduleAway();if(!this.closed&&this.connected&&Object.keys(this.latest?.requests||{}).length)setTimeout(()=>this.pump(),failed?2000:50);}
  }
  async leave(){
    this.closed=true;clearTimeout(this.farkleTimer);this.farkleTimer=null;clearTimeout(this.awayTimer);this.awayTimer=null;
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
