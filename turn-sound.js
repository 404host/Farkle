// A quiet, original two-beep UI notification. No recording or music asset.
// The browser's audio context is created/resumed only on a user gesture.
export class TurnSound {
  constructor(createContext){this.createContext=createContext;this.context=null;}
  unlock(){
    try{
      if(!this.context)this.context=this.createContext?.();
      const ctx=this.context;
      if(ctx?.state==='suspended')Promise.resolve(ctx.resume()).catch(()=>{});
    }catch{}
  }
  play(){
    const ctx=this.context;
    if(ctx?.state!=='running')return false;
    try{
      const start=ctx.currentTime+.015;
      for(const [offset,frequency] of [[0,660],[.17,880]]){
        const at=start+offset,osc=ctx.createOscillator(),gain=ctx.createGain();
        osc.type='sine';osc.frequency.setValueAtTime(frequency,at);
        gain.gain.setValueAtTime(.0001,at);
        gain.gain.exponentialRampToValueAtTime(.075,at+.018);
        gain.gain.exponentialRampToValueAtTime(.0001,at+.145);
        osc.connect(gain);gain.connect(ctx.destination);
        osc.onended=()=>{osc.disconnect();gain.disconnect();};
        osc.start(at);osc.stop(at+.15);
      }
      return true;
    }catch{return false;}
  }
}
