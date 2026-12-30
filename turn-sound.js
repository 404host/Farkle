// Original, short UI chime. Reuse a preloaded media element so playback
// does not depend on visual animation timers or a running Web Audio context.
export class TurnSound {
  constructor(createContext,createMedia){
    this.createContext=createContext;this.createMedia=createMedia;
    this.context=null;this.media=null;this.primed=false;this.priming=null;this.generation=0;this.nodes=new Set();
  }
  unlock(){
    try{
      if(!this.context)this.context=this.createContext?.();
      const ctx=this.context;
      if(ctx&&['suspended','interrupted'].includes(ctx.state))Promise.resolve(ctx.resume()).catch(()=>{});
    }catch{}
    try{
      if(!this.media&&this.createMedia){
        this.media=this.createMedia();
        this.media.preload='auto';this.media.playsInline=true;
      }
      // Prime once on a real gesture, without an audible test sound.
      // No continuous or looping silent audio is used.
      if(this.media&&!this.primed){
        const media=this.media,prime={};
        this.priming=prime;this.primed=true;media.muted=true;
        const finish=()=>{
          if(this.priming===prime){this.priming=null;media.pause();media.currentTime=0;media.muted=false;}
        };
        Promise.resolve(media.play()).then(finish,()=>{
          if(this.priming===prime){this.primed=false;finish();}
        });
      }
    }catch{this.primed=false;this.priming=null;}
  }
  stop(){
    this.generation++;
    try{if(this.media&&!this.priming){this.media.pause();this.media.currentTime=0;this.media.muted=false;}}catch{}
    for(const node of this.nodes){try{node.stop();}catch{}}
    this.nodes.clear();
  }
  async play(isEligible=()=>true){
    if(!isEligible())return false;
    this.priming=null;this.stop();
    const gen=this.generation,eligible=()=>gen===this.generation&&isEligible();
    if(this.media){
      try{
        this.media.muted=false;this.media.currentTime=0;
        await this.media.play();
        // stop() cancels stale playback if the player's status changes.
        return eligible();
      }catch{if(!eligible())return false;}
    }
    const ctx=this.context;
    if(!ctx||!eligible())return false;
    try{
      if(['suspended','interrupted'].includes(ctx.state))await ctx.resume();
      if(ctx.state!=='running'||!eligible())return false;
      const start=ctx.currentTime+.015;
      for(const [offset,frequency] of [[0,660],[.17,880]]){
        const at=start+offset,osc=ctx.createOscillator(),gain=ctx.createGain();
        osc.type='sine';osc.frequency.setValueAtTime(frequency,at);
        gain.gain.setValueAtTime(.0001,at);
        gain.gain.exponentialRampToValueAtTime(.075,at+.018);
        gain.gain.exponentialRampToValueAtTime(.0001,at+.145);
        osc.connect(gain);gain.connect(ctx.destination);
        this.nodes.add(osc);
        osc.onended=()=>{this.nodes.delete(osc);osc.disconnect();gain.disconnect();};
        osc.start(at);osc.stop(at+.15);
      }
      return true;
    }catch{return false;}
  }
}
