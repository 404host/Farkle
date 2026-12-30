// Short, original two-tone UI chime. Use an already-running Web Audio
// context first (Chrome), and a reusable preloaded audio element as fallback.
// No looping audio, autoplay bypass, or request to keep the browser awake.
export class TurnSound {
  constructor(createContext,createMedia,{resumeMs=350,mediaMs=850}={}){
    this.createContext=createContext;this.createMedia=createMedia;
    this.resumeMs=resumeMs;this.mediaMs=mediaMs;
    this.context=null;this.media=null;this.generation=0;this.nodes=new Set();this.waiters=new Set();
  }
  unlock(){
    // Call only from genuine user interactions, including the test button.
    try{
      if(!this.context||this.context.state==='closed')this.context=this.createContext?.();
      const ctx=this.context;
      if(ctx&&['suspended','interrupted'].includes(ctx.state))Promise.resolve(ctx.resume()).catch(()=>{});
    }catch{}
    try{
      if(!this.media&&this.createMedia){
        this.media=this.createMedia();this.media.preload='auto';this.media.playsInline=true;
      }
    }catch{}
  }
  pauseMedia(){
    try{if(this.media){this.media.pause();this.media.currentTime=0;this.media.muted=false;}}catch{}
  }
  stop(){
    this.generation++;
    for(const cancel of [...this.waiters])cancel();
    this.waiters.clear();this.pauseMedia();
    for(const node of this.nodes){try{node.stop();}catch{}}
    this.nodes.clear();
  }
  // Browser play()/resume() promises can remain pending indefinitely when
  // autoplay is blocked or a background tab is delayed. Bound each attempt
  // and cancel the wait immediately when the turn or preference changes.
  waitFor(promise,ms){
    return new Promise(resolve=>{
      let done=false,timer;
      const finish=ok=>{
        if(done)return;done=true;clearTimeout(timer);this.waiters.delete(cancel);resolve(ok);
      };
      const cancel=()=>finish(false);
      this.waiters.add(cancel);
      timer=setTimeout(cancel,ms);
      Promise.resolve(promise).then(()=>finish(true),()=>finish(false));
    });
  }
  playOscillators(ctx,eligible){
    if(ctx?.state!=='running'||!eligible())return false;
    const created=[];
    try{
      const start=ctx.currentTime+.015;
      for(const [offset,frequency] of [[0,660],[.17,880]]){
        const at=start+offset,osc=ctx.createOscillator(),gain=ctx.createGain();
        created.push([osc,gain]);this.nodes.add(osc);
        osc.type='sine';osc.frequency.setValueAtTime(frequency,at);
        gain.gain.setValueAtTime(.0001,at);
        gain.gain.exponentialRampToValueAtTime(.24,at+.012);
        gain.gain.exponentialRampToValueAtTime(.10,at+.095);
        gain.gain.exponentialRampToValueAtTime(.0001,at+.145);
        osc.connect(gain);gain.connect(ctx.destination);
        osc.onended=()=>{this.nodes.delete(osc);osc.disconnect();gain.disconnect();};
        osc.start(at);osc.stop(at+.15);
      }
      return true;
    }catch{
      for(const [osc,gain] of created){
        this.nodes.delete(osc);try{osc.stop();}catch{}
        try{osc.disconnect();gain.disconnect();}catch{}
      }
      return false;
    }
  }
  async play(isEligible=()=>true){
    if(!isEligible())return false;
    this.stop();
    const gen=this.generation,eligible=()=>gen===this.generation&&isEligible();
    const ctx=this.context;
    // Do not wait on a media element if the game-audio context is ready.
    if(this.playOscillators(ctx,eligible))return true;
    if(ctx&&['suspended','interrupted'].includes(ctx.state)&&eligible()){
      try{await this.waitFor(ctx.resume(),this.resumeMs);}catch{}
      if(!eligible())return false;
      if(this.playOscillators(ctx,eligible))return true;
    }
    if(this.media&&eligible()){
      try{
        this.media.muted=false;this.media.currentTime=0;
        const started=await this.waitFor(this.media.play(),this.mediaMs);
        if(!eligible()){if(gen===this.generation)this.pauseMedia();return false;}
        if(started)return true;
      }catch{if(!eligible())return false;}
      // Abort delayed media playback before trying an alternative.
      this.pauseMedia();
    }
    // A previous resume may have completed while media was loading.
    return this.playOscillators(ctx,eligible);
  }
}

// Track a delivery, not merely an attempt. A bounded retry is allowed only
// while this is still the same unstarted eligible turn.
export class TurnCuePlayer {
  constructor(sound,{retryMs=650,maxAttempts=3,isCurrent=()=>true}={}){
    this.sound=sound;this.retryMs=retryMs;this.maxAttempts=maxAttempts;this.isCurrent=isCurrent;
    this.key=null;this.active=false;this.unstarted=false;this.played=false;
    this.attempts=0;this.pending=null;this.timer=null;this.previewing=null;
  }
  clearRetry(){if(this.timer!==null)clearTimeout(this.timer);this.timer=null;}
  cancel(){
    this.clearRetry();this.pending=null;this.previewing=null;this.sound.stop();
  }
  reset(){
    this.cancel();this.key=null;this.active=false;this.unstarted=false;this.played=false;this.attempts=0;
  }
  eligible(){return this.active&&this.unstarted&&Boolean(this.key)&&this.isCurrent(this.key);}
  sync(key,allowed,unstarted,force=false){
    if(key!==this.key){this.reset();this.key=key;}
    const active=Boolean(key&&allowed),wasActive=this.active;
    this.active=active;this.unstarted=Boolean(unstarted);
    if(!active){
      if(wasActive)this.cancel();
      return;
    }
    if(!wasActive)this.attempts=0;
    if(!this.unstarted){
      this.clearRetry();
      // Finish a successfully started chime, but cancel pending recovery
      // if the player already rolled instead of alerting them late.
      if(this.pending){this.pending=null;this.sound.stop();}
      return;
    }
    if(force&&!this.pending){
      this.clearRetry();
      if(this.attempts>=this.maxAttempts)this.attempts=0;
    }
    this.tryCue();
  }
  tryCue(){
    if(!this.eligible()||this.played||this.pending||this.previewing||this.timer!==null||this.attempts>=this.maxAttempts)return;
    const token={};this.pending=token;this.attempts++;
    const eligible=()=>this.pending===token&&this.eligible();
    const finish=ok=>{
      if(this.pending!==token)return;
      this.pending=null;
      if(ok){this.played=true;return;}
      if(this.eligible()&&this.attempts<this.maxAttempts){
        this.timer=setTimeout(()=>{this.timer=null;this.tryCue();},this.retryMs);
      }
    };
    try{Promise.resolve(this.sound.play(eligible)).then(finish,()=>finish(false));}
    catch{finish(false);}
  }
  // A deliberate audible test is allowed even outside a match or while
  // away. Do not overlap it with an automatic turn notification.
  async preview(){
    this.cancel();
    const token={},key=this.key;this.previewing=token;
    this.sound.unlock();
    let ok=false;
    try{ok=await this.sound.play(()=>this.previewing===token);}
    catch{}
    if(this.previewing!==token)return false;
    this.previewing=null;
    if(ok&&key===this.key&&this.active)this.played=true;
    if(!ok)this.tryCue();
    return ok;
  }
}
