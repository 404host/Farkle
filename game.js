// Pure, deterministic Farkle rules. No Firebase or DOM dependencies.
export const DEFAULT_SETTINGS = Object.freeze({
  target: 10000, entry: 500, minimum: 0, tripleOne: 300,
  ending: 'round', cumulative: false, steal: false, pairs: false, farklePenalty: 0,
  pairValues: [0, 0, 0, 0, 0, 0],
});
export const ROLL_ANIMATION_MS = 760;
export const FARKLE_DELAY_MS = ROLL_ANIMATION_MS + 1000;
export const AWAY_DELAY_MS = 8000;
export const FIRST_ROLL_DELAY_MS = 15000;
export const FIRST_ROLL_WARNING_MS = 5000;
export const KICK_COOLDOWN_MS = 10000;
export const list = value => Array.isArray(value) ? value.filter(v => v != null) : Object.values(value || {});
const integer = (v, min, max, fallback) => Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : fallback;
export function normalizeSettings(s = {}) {
  const values = s.pairValues || [];
  return {
    target: integer(s.target, 1, 10000000, 10000),
    entry: integer(s.entry, 0, 10000000, 500),
    minimum: integer(s.minimum, 0, 10000000, 0),
    tripleOne: integer(s.tripleOne, 1, 100000, 300),
    ending: ['round','all','instant'].includes(s.ending) ? s.ending : 'round',
    cumulative: s.cumulative === true, steal: s.steal === true,
    farklePenalty: integer(s.farklePenalty, 0, 10000000, 0),
    pairs: s.pairs === true,
    pairValues: Array.from({length:6}, (_, i) => integer(values[i], 0, 100000, 0))
  };
}
export function secureRoll(count) {
  const dice = [];
  while (dice.length < count) {
    const byte = crypto.getRandomValues(new Uint8Array(1))[0];
    if (byte < 252) dice.push(byte % 6 + 1);
  }
  return dice;
}
const countDice = dice => {
  const counts = [0,0,0,0,0,0];
  for (const d of dice) {
    if (!Number.isInteger(d) || d < 1 || d > 6) return null;
    counts[d-1]++;
  }
  return counts;
};
// Return the maximum legal partition that consumes every selected die.
// A null score is different from zero: it means at least one die cannot score.
export function scoreDice(dice, raw = DEFAULT_SETTINGS) {
  if (!Array.isArray(dice) || !dice.length || dice.length > 6) return null;
  const counts = countDice(dice);
  if (!counts) return null;
  const s = normalizeSettings(raw);
  const memo = new Map();
  function best(c) {
    const key = c.join('');
    if (memo.has(key)) return memo.get(key);
    const total = c.reduce((a,b)=>a+b,0);
    if (!total) return 0;
    let high = -Infinity;
    if (total===6) {
      if (c.every(n=>n===1)) high=1500;
      if (c.filter(n=>n===2).length===3) high=Math.max(high,1500);
      if (c.includes(4) && c.includes(2)) high=Math.max(high,1500);
      if (c.filter(n=>n===3).length===2) high=Math.max(high,2500);
    }
    const i=c.findIndex(n=>n>0);
    const options=[];
    if (i===0) options.push([1,100]);
    if (i===4) options.push([1,50]);
    if (s.pairs && s.pairValues[i]>0) options.push([2,s.pairValues[i]]);
    options.push([3,i===0?s.tripleOne:(i+1)*100],[4,1000],[5,2000],[6,3000]);
    for (const [n, points] of options) {
      if (c[i]<n) continue;
      const rest=c.slice(); rest[i]-=n;
      const tail=best(rest);
      if (tail!==null) high=Math.max(high,points+tail);
    }
    const result=Number.isFinite(high)?high:null;
    memo.set(key,result); return result;
  }
  return best(counts);
}
export function highlightIndices(dice, settings) {
  const found = new Set();
  for(let mask=1; mask<(1<<dice.length);mask++) {
    const subset=dice.filter((_,i)=>mask&(1<<i));
    if(scoreDice(subset,settings)!==null)
      dice.forEach((_,i)=>{if(mask&(1<<i))found.add(i);});
  }
  return [...found].sort((a,b)=>a-b);
}
export function newRoom(settings=DEFAULT_SETTINGS) {
  return {phase:'lobby', rev:0, settings:normalizeSettings(settings), round:1, turnNo:0, notice:'Waiting for players.', players:[], leaderboard:[], banned:{}, receipts:{}};
}
export function turn() {
  return {stage:'ready',dice:[],remaining:6,saved:[],cycle:[],locked:0,points:0,hot:false,stolen:0};
}
export const currentPlayer = state => list(state.players).find(p=>p.uid===state.current);
// Late room members spectate until they explicitly opt into the match.
export function isSpectator(state,uid){
  return ['playing','finished'].includes(state?.phase)&&!list(state.players).some(p=>p.uid===uid&&!p.removed);
}
// A kick remains in effect until this member explicitly re-enters after the
// cooldown. A server-validated member.rejoinedAt is proof of that re-entry.
// Old boolean bans can be cleared by a new explicit rejoin after upgrading.
export function memberKicked(state,uid,member){
  const kick=state?.banned?.[uid];
  if(!kick)return false;
  const returned=member?.rejoinedAt;
  return !(Number.isFinite(returned)&&(kick===true||(Number.isFinite(kick)&&returned>=kick)));
}
export function kickRemaining(state,uid,now=Date.now()){
  const kick=state?.banned?.[uid];
  return Number.isFinite(kick)?Math.max(0,kick-now):0;
}
export function effectiveBans(state,members){
  const bans={...state?.banned};
  for(const member of list(members)){
    if(bans[member.uid]&&!memberKicked(state,member.uid,member))delete bans[member.uid];
  }
  return bans;
}
export function canJoinGame(state,uid){
  return state?.phase==='playing'&&!state.banned?.[uid]&&
    !list(state.players).some(p=>p.uid===uid)&&list(state.players).filter(p=>!p.removed).length<12;
}
function newPlayer(p){
  return {uid:p.uid,name:p.name,score:0,entered:false,removed:false,farkleStreak:0,away:false,lostTurns:0,avatarColour:p.avatarColour||'#3c5649'};
}
// The committed Farkle already has zero points. Reveal that loss only when
// the presentation finishes, without delaying the authoritative state.
export function visibleTurnPoints(state,revealingFarkle=false){
  return revealingFarkle&&state.turn?.stage==='farkled'
    ? Number(state.lastRoll?.lostPoints??state.turn.points??0)
    : Number(state.turn?.points??0);
}
export const lostTurns = player => Math.max(0,Number(player?.lostTurns)||0);
const nonnegativeScore=player=>Math.max(0,Number(player?.score)||0);
const farkleDeduction=(player,configured,streak)=>streak>=3?Math.min(nonnegativeScore(player),configured):0;
export function farkleRisk(s){
  const player=currentPlayer(s);
  if(s.phase!=='playing'||!s.turn||s.turn.stage==='farkled'||!player||player.removed){
    return {unbanked:0,penalty:0,total:0};
  }
  const configured=(player.farkleStreak||0)>=2?normalizeSettings(s.settings).farklePenalty:0;
  // The warning is reserved for the imminent third-consecutive-Farkle
  // deduction, not an ordinary risk of losing saved turn points.
  if(configured<=0)return {unbanked:0,penalty:0,total:0};
  const penalty=farkleDeduction(player,configured,(player.farkleStreak||0)+1);
  const unbanked=Math.max(0,Number(s.turn.points)||0);
  return {unbanked,penalty,total:unbanked+penalty};
}
function hasPlayed(t){
  return Boolean(t&&(t.played===true||t.stage!=='ready'||t.points>0||list(t.saved).length>0||list(t.dice).length>0||t.hot));
}
function canTimeFirstRoll(s){
  const player=currentPlayer(s);
  return s.phase==='playing'&&Boolean(s.turn)&&player&&!player.removed&&!player.away&&!hasPlayed(s.turn);
}
export function firstRollDeadline(s){
  return canTimeFirstRoll(s)&&Number.isFinite(s.turn.firstRollDeadline)?s.turn.firstRollDeadline:null;
}
export function turnTimeout(s){
  const away=awayDeadline(s),first=firstRollDeadline(s);
  return away!==null?{type:'skipAway',deadline:away}:first!==null?{type:'skipInactive',deadline:first}:null;
}
export function awayDeadline(state){
  const player=currentPlayer(state);
  return state.phase==='playing'&&state.turn?.stage!=='farkled'&&player?.away&&!player.removed&&
    list(state.players).some(p=>!p.removed&&!p.away)&&Number.isFinite(state.turn?.awayDeadline)
    ?state.turn.awayDeadline:null;
}
function refreshAwayDeadline(s,now){
  if(!s.turn)return;
  const player=currentPlayer(s);
  if(s.phase==='playing'&&s.turn.stage!=='farkled'&&player?.away&&!player.removed&&
     s.players.some(p=>!p.removed&&!p.away)){
    if(!Number.isFinite(s.turn.awayDeadline))s.turn.awayDeadline=now+AWAY_DELAY_MS;
  }else delete s.turn.awayDeadline;
}
function refreshFirstRollDeadline(s,now,local){
  if(!s.turn)return;
  if(!local&&canTimeFirstRoll(s)){
    if(!Number.isFinite(s.turn.firstRollDeadline))s.turn.firstRollDeadline=now+FIRST_ROLL_DELAY_MS;
  }else delete s.turn.firstRollDeadline;
}
function startTurn(s,uid,makeup=false){
  s.current=uid;s.turnNo++;s.turn=turn();
  if(makeup)s.turn.makeup=true;
}
// A final-round game cannot finish while an active player has earned makeup turns.
function finalCatchup(s){
  // A spectator joining during final catch-up is still entitled to one
  // regular (final) turn, not any of the earlier turns they missed.
  s.finalRemaining=list(s.finalRemaining).filter(uid=>s.players.some(p=>p.uid===uid&&!p.removed));
  if(s.finalRemaining.length){
    const next=s.players.find(p=>p.uid===s.finalRemaining[0]);
    s.catchupOnly=false;startTurn(s,next.uid);
    s.previous={available:false};s.notice=next.name+' takes their final turn.';
    return s;
  }
  const owed=s.players.filter(p=>!p.removed&&lostTurns(p)>0);
  if(!owed.length)return finish(s);
  s.catchupOnly=true;
  const next=owed.find(p=>!p.away);
  startTurn(s,next?.uid??null,Boolean(next));
  s.previous={available:false};
  s.notice=next?next.name+' is taking missed turns before the game ends.':'Waiting for away players to return and take their missed turns.';
  return s;
}

export const bankMinimum = (state,player=currentPlayer(state)) =>
  Math.max(state.settings.minimum,player?.entered?0:state.settings.entry);
export function canSelectDice(state){
  const t=state.turn;
  return Boolean(state.phase==='playing'&&t&&list(t.dice).length&&
    (t.stage==='rolled'||(t.stage==='ready'&&!t.hot)));
}
export function selectionScore(state, indices) {
  const t=state.turn, dice=list(t?.dice);
  if(!canSelectDice(state) || !Array.isArray(indices) || !indices.length ||
     new Set(indices).size!==indices.length || indices.some(i=>!Number.isInteger(i)||i<0||i>=dice.length))return null;
  const selected=indices.map(i=>dice[i]), points=scoreDice(selected,state.settings);
  if(points===null)return null;
  const cumulative=state.settings.cumulative;
  const cycle=[...list(t.cycle),...selected];
  const next=cumulative ? t.locked+scoreDice(cycle,state.settings) : t.points+points;
  return {points:next-t.points,total:next,selected};
}
function requireThat(condition,message) {if(!condition)throw new Error(message);}
function record(s,player,points,kind,details={}) {
  s.history=[{...details,player:player.name,uid:player.uid,points,kind,round:s.round},...list(s.history)].slice(0,40);
}
// Room history is keyed by display name rather than anonymous Firebase UID.
// An array avoids RTDB's restrictions on characters in object keys.
const nameKey=name=>String(name??'').trim().normalize('NFC').toLowerCase();
export function roomLeaderboard(state,members=[]){
  const entries=new Map();
  for(const entry of list(state.leaderboard)){
    const key=nameKey(entry?.name);
    if(key)entries.set(key,{name:String(entry.name),wins:Math.max(0,Math.floor(Number(entry.wins)||0))});
  }
  for(const member of list(members)){
    const key=nameKey(member.name);
    if(key&&!entries.has(key))entries.set(key,{name:member.name,wins:0});
  }
  return [...entries.values()].sort((a,b)=>b.wins-a.wins||(nameKey(a.name)<nameKey(b.name)?-1:nameKey(a.name)>nameKey(b.name)?1:0));
}
function creditMatch(s,winners){
  const board=new Map(roomLeaderboard(s).map(e=>[nameKey(e.name),e]));
  const names=new Map(winners.map(p=>[nameKey(p.name),p.name]));
  const previous=new Set(list(s.creditedWins).map(nameKey));
  for(const key of previous){
    if(!names.has(key)&&board.has(key))board.get(key).wins=Math.max(0,board.get(key).wins-1);
  }
  for(const [key,name] of names){
    if(!previous.has(key)){
      const entry=board.get(key)||{name,wins:0};
      entry.wins++;board.set(key,entry);
    }
  }
  s.leaderboard=roomLeaderboard({leaderboard:[...board.values()].filter(e=>e.wins>0)});
  // Recomputing a result after a kick adjusts this match's credit, not past wins.
  s.creditedWins=[...names.values()];
}
function finish(s) {
  const wasPlaying=s.phase==='playing';
  s.phase='finished';
  const active=s.players.filter(p=>!p.removed);
  const high=active.length?Math.max(...active.map(p=>p.score)):0;
  const winners=active.filter(p=>p.score===high);
  s.winners=winners.map(p=>p.uid);
  if(wasPlaying||list(s.creditedWins).length)creditMatch(s,winners);
  s.notice=active.length===0?'Game ended.':winners.map(p=>p.name).join(' & ')+' win'+(s.winners.length===1?'s':'')+' with '+high.toLocaleString('en-US')+' points!';
  s.finalRemaining=[]; s.turn=turn(); return s;
}
function advance(s,player,banked,{deferred=false,forceNext=false}={}) {
  const players=s.players, active=players.filter(p=>!p.removed), i=players.findIndex(p=>p.uid===player.uid);
  if(active.length<=1 && players.length>1) return finish(s);
  if(s.turn.makeup&&!deferred)player.lostTurns=Math.max(0,lostTurns(player)-1);
  if(!s.finalTriggered&&banked&&player.score>=s.settings.target){
    s.finalTriggered=true;
    if(s.settings.ending==='instant')return finish(s);
    const after=players.slice(i+1).filter(p=>!p.removed);
    const before=players.slice(0,i).filter(p=>!p.removed);
    s.finalRemaining=(s.settings.ending==='all'?[...after,...before]:after).map(p=>p.uid);
  }
  // Following the regular turn, run the player's earned extra turns consecutively.
  // Never reuse a previous bank from the same player when starting a makeup turn.
  if(!forceNext&&!player.removed&&!player.away&&lostTurns(player)>0){
    startTurn(s,player.uid,true);s.previous={available:false};return s;
  }
  if(s.catchupOnly)return finalCatchup(s);
  if(s.finalTriggered){
    s.finalRemaining=list(s.finalRemaining).filter(uid=>uid!==player.uid&&active.some(p=>p.uid===uid));
    if(!s.finalRemaining.length)return finalCatchup(s);
  }
  let next;
  if(s.finalTriggered) next=list(s.finalRemaining)[0];
  else {
    for(let n=1;n<=players.length;n++){
      const p=players[(i+n)%players.length];if(!p.removed){next=p.uid;break;}
    }
  }
  if(players.findIndex(p=>p.uid===next)<=i)s.round++;
  startTurn(s,next);return s;
}
function skipAway(s,player,inactive=false){
  const t=s.turn;
  // A roll already seen is never eligible for a free replacement turn.
  const played=hasPlayed(t);
  s.previous={available:false};
  if(!played){
    if(!t.makeup)player.lostTurns=lostTurns(player)+1;
    record(s,player,0,inactive?'Timed out':'Away');
    s.notice=player.name+(inactive?' did not roll in '+FIRST_ROLL_DELAY_MS/1000+' seconds and is now away':' was away')+' — '+lostTurns(player)+' missed turn'+(lostTurns(player)===1?'':'s')+' available.';
    return advance(s,player,false,{deferred:true,forceNext:true});
  }
  // Do not score unsaved dice. Keep only already secured, bankable points.
  if(t.points>0&&t.points>=bankMinimum(s,player)){
    player.score+=t.points;player.entered=true;player.farkleStreak=0;
    record(s,player,t.points,'Banked');
    s.notice=player.name+' was away — '+t.points.toLocaleString('en-US')+' saved points banked.';
    return advance(s,player,true,{forceNext:true});
  }
  record(s,player,0,'Away (played)');
  s.notice=player.name+' was away — the started turn ended without a bank.';
  return advance(s,player,false,{forceNext:true});
}
function save(s,indices) {
  const scoring=selectionScore(s,indices);
  requireThat(scoring!==null,'Select a complete scoring combination.');
  const t=s.turn;
  t.points=scoring.total;t.saved=[...list(t.saved),...scoring.selected];
  t.cycle=[...list(t.cycle),...scoring.selected];
  t.dice=list(t.dice).filter((_,i)=>!indices.includes(i));
  t.remaining=t.dice.length;t.stage='ready';t.hot=t.remaining===0;
  if(t.hot){t.remaining=6;t.locked=t.points;t.cycle=[];}
  s.notice=t.hot?'Hot dice! Roll six fresh dice or bank.':scoring.points.toLocaleString('en-US')+' points secured for this turn.';
}
function throwDice(s,player,random,now) {
  const t=s.turn;
  requireThat(t.stage==='ready','Save scoring dice before rolling again.');
  const firstRoll=t.played!==true&&!list(t.saved).length&&!list(t.dice).length&&!t.hot;
  const dice=random(t.remaining);
  requireThat(Array.isArray(dice)&&dice.length===t.remaining&&countDice(dice)!==null,'Invalid dice roll.');
  t.dice=dice;t.hot=false;t.stage='rolled';t.played=true;
  s.lastRoll={uid:player.uid,name:player.name,dice,farkle:false,rollRev:s.rev+1,lostPoints:0};
  if(!highlightIndices(dice,s.settings).length){
    s.lastRoll.farkle=true;
    s.lastRoll.instantFarkle=firstRoll;
    const lost=t.points;
    const streak=(player.farkleStreak||0)+1;
    const penalty=farkleDeduction(player,s.settings.farklePenalty,streak);
    s.lastRoll.lostPoints=lost;s.lastRoll.penalty=penalty;s.lastRoll.streak=streak;
    // Keep the failed dice and current player visible until the host resolves.
    t.stage='farkled';t.points=0;t.resolveAt=now+FARKLE_DELAY_MS;
    s.previous={available:false};
    s.notice=player.name+(firstRoll?' rolled an Instant Farkle':' Farkled')+(lost?' — '+lost.toLocaleString('en-US')+' turn points lost':'')+(penalty?' — '+penalty.toLocaleString('en-US')+' point three-Farkle penalty':'')+'.';
    return s;
  }
  s.notice=player.name+' rolled '+dice.join(', ')+'.';
  return s;
}
// A host calls this reducer for both its own actions and requests from other clients.
// It is pure except for the injected roll function. Throws instead of applying illegal actions.
export function applyAction(state, action, actor, context={}) {
  const s=structuredClone(state);
  s.settings=normalizeSettings(s.settings);s.players=list(s.players).map(p=>({...p,score:nonnegativeScore(p)}));s.banned=effectiveBans(s,context.members);s.receipts=s.receipts||{};
  s.rev=Number(s.rev)||0;
  const host=actor===context.host, type=action.type;
  const now=Number.isFinite(context.now)?context.now:0;
  const joinAction=type==='joinGame';
  const statusAction=type==='away'||type==='back'||joinAction;
  const diceAction=['roll','save','bank','steal'].includes(type);
  // Status changes don't depend on the dice, but must belong to this game.
  requireThat(action.rev===s.rev||(statusAction&&s.phase==='playing'&&Number.isInteger(s.gameStartRev)&&
    Number.isInteger(action.rev)&&action.rev>=s.gameStartRev&&action.rev<s.rev)||
    (diceAction&&Number.isInteger(s.gameplayRev)&&Number.isInteger(action.rev)&&
      action.rev>=s.gameplayRev&&action.rev<s.rev),'Game changed. Please try again.');
  requireThat(!s.banned[actor], 'You were removed from the room.');
  requireThat(host||joinAction||!isSpectator(s,actor),'You are spectating. Join the game first.');
  const hostOnly=['settings','start','restart','remove','skip','end','rematch','close','resolveFarkle','skipAway','skipInactive'];
  if(hostOnly.includes(type))requireThat(host,'Only the host can do that.');
  requireThat(s.turn?.stage!=='farkled'||type==='resolveFarkle'||statusAction,'Wait for the Farkle announcement to finish.');
  if(joinAction){
    requireThat(!context.local&&s.phase==='playing','There is no active online game to join.');
    requireThat(canJoinGame(s,actor),'You are already playing or the game is full.');
    const member=list(context.members).find(m=>m.uid===actor&&m.online!==false);
    requireThat(member,'You must be connected to the room to join.');
    // Appending never changes the current player's seat, dice, score or timer.
    // No earlier rounds are owed to a voluntary late entrant.
    s.players.push(newPlayer(member));
    if(s.finalTriggered){
      s.finalRemaining=[...list(s.finalRemaining),actor];
      if(s.catchupOnly&&!s.current)finalCatchup(s);
    }
  }else if(statusAction){
    requireThat(s.phase==='playing'&&!context.local,'Away status is only available in multiplayer games.');
    const player=s.players.find(p=>p.uid===actor&&!p.removed);
    requireThat(player,'You are not playing in this game.');
    if(type==='away'){
      requireThat(!player.away,'You are already marked away.');
      player.away=true;
    }else{
      requireThat(player.away,'You are already back.');
      player.away=false;
      if(s.catchupOnly&&!s.current&&lostTurns(player)>0)finalCatchup(s);
    }
    // Preserve the current dice and game notice while another player is acting.
  }else if(type==='skipInactive'){
    const deadline=firstRollDeadline(s);
    requireThat(!context.local&&deadline!==null&&now>=deadline,'The first-roll timer has not expired.');
    const player=currentPlayer(s);
    // Auto-away earns the same credit as a manually declared, untouched away turn.
    player.away=true;
    skipAway(s,player,true);
  }else if(type==='skipAway'){
    const deadline=awayDeadline(s);
    requireThat(deadline!==null&&now>=deadline,'The away timer has not expired.');
    skipAway(s,currentPlayer(s));
  }else if(type==='resolveFarkle'){
    requireThat(s.phase==='playing'&&s.turn?.stage==='farkled','No Farkle is pending.');
    requireThat(now>=s.turn.resolveAt,'Wait for the Farkle announcement to finish.');
    const player=currentPlayer(s);
    requireThat(player&&!player.removed,'No active player.');
    const streak=(player.farkleStreak||0)+1;
    const penalty=farkleDeduction(player,s.settings.farklePenalty,streak);
    player.farkleStreak=streak>=3?0:streak;
    player.score=Math.max(0,player.score-penalty);
    record(s,player,penalty?-penalty:0,'Farkle',{instantFarkle:s.lastRoll?.instantFarkle===true});
    advance(s,player,false);
  } else if(type==='settings'){
    requireThat(s.phase==='lobby','Rules cannot change once play begins.');
    s.settings=normalizeSettings(action.settings);s.notice='Room rules updated.';
  } else if(type==='start'){
    requireThat(s.phase==='lobby','Game already started.');
    const available=list(context.members).filter(p=>p.online!==false&&!s.banned[p.uid]);
    requireThat(available.length>=(context.local?1:2)&&available.length<=12,'You need 2–12 connected players.');
    s.players=available.map(newPlayer);
    s.phase='playing';s.gameStartRev=s.rev+1;s.round=1;s.turnNo=1;s.current=s.players[0].uid;s.turn=turn();
    s.history=[];s.finalTriggered=false;s.finalRemaining=[];s.previous={available:false};s.winners=[];
    s.notice=s.players[0].name+' starts the game.';
  } else if(type==='restart'||type==='rematch'){
    requireThat(s.phase!=='lobby','Already in the lobby.');
    const fresh=newRoom(s.settings);fresh.rev=s.rev+1;fresh.banned=s.banned;fresh.receipts=s.receipts;fresh.leaderboard=roomLeaderboard(s);
    fresh.notice='Ready for another game.';return fresh;
  } else if(type==='close'){
    s.phase='closed';s.notice='The host closed this room.';
  } else if(type==='remove'){
    const target=String(action.target||'');
    const member=list(context.members).find(m=>m.uid===target);
    requireThat(target&&target!==context.host&&member&&!s.banned[target],'Cannot kick that player.');
    // Use the host's Firebase-adjusted clock when available. Ensure a fresh
    // kick always supersedes any previous validated rejoin marker.
    const kickNow=Number.isFinite(context.serverNow)?context.serverNow:now;
    s.banned[target]=Math.max(kickNow,Number(member.rejoinedAt)||0)+KICK_COOLDOWN_MS;
    const player=s.players.find(p=>p.uid===target);
    const newest=list(s.history)[0];
    if(s.previous?.available&&(s.previous.uid===target||(!s.previous.uid&&newest?.uid===target&&newest.kind==='Banked')))s.previous={available:false};
    s.history=list(s.history).filter(h=>h.uid!==target);
    if(s.lastRoll?.uid===target)delete s.lastRoll;
    delete s.receipts[target];
    s.notice=member.name+' was kicked and can rejoin after 10 seconds.';
    if(s.phase==='playing'&&player&&!player.removed){
      // Temporarily retain the old seat so advance() can find the correct
      // next player and update round/final-turn order before purging it.
      player.removed=true;
      if(s.current===target){s.previous={available:false};advance(s,player,false);}
      else{
        s.finalRemaining=list(s.finalRemaining).filter(id=>id!==target);
        if(s.players.filter(p=>!p.removed).length<=1)finish(s);
        else if(s.catchupOnly&&!s.current)finalCatchup(s);
      }
    }
    // The kicked member is no longer a scoring participant. Keep only the
    // room-local cooldown/re-entry record; remove their score, earned turns, and recent history.
    s.players=s.players.filter(p=>p.uid!==target);
    s.finalRemaining=list(s.finalRemaining).filter(id=>id!==target);
    if(s.current===target)delete s.current;
    if(s.phase==='finished'&&player)finish(s);
  } else if(type==='end'){
    requireThat(s.phase==='playing','No active game.');
    finish(s);
  } else {
    requireThat(s.phase==='playing','The game is not active.');
    const player=currentPlayer(s);
    requireThat(player&&!player.removed,'No active player.');
    if(type==='skip'){
      // A host skip is an intentional deferral, unlike a Farkle. Even a
      // partly played regular turn receives a makeup credit; no extra
      // credit is minted for an already-earned makeup turn.
      if(!s.turn.makeup)player.lostTurns=lostTurns(player)+1;
      record(s,player,0,'Skipped');s.previous={available:false};
      s.notice=player.name+' was skipped by the host — '+lostTurns(player)+' missed turn'+(lostTurns(player)===1?'':'s')+' saved.';
      // During final turns, avoid immediately selecting the skipped player
      // again from the makeup queue. They can explicitly return when ready.
      if(s.finalTriggered)player.away=true;
      advance(s,player,false,{deferred:true,forceNext:true});
    }else{
      requireThat(actor===s.current,'It is not your turn.');
      requireThat(!player.away,'Mark yourself back before playing.');
      const t=s.turn;
      if(type==='roll'){
        throwDice(s,player,context.roll||secureRoll,now);
      }else if(type==='steal'){
        requireThat(s.settings.steal&&t.stage==='ready'&&!t.points&&!list(t.saved).length&&s.previous?.available,'No roll available to build on.');
        t.remaining=s.previous.remaining;t.points=s.previous.points;t.locked=t.points;t.stolen=t.points;
        throwDice(s,player,context.roll||secureRoll,now);
      }else if(type==='save'){
        save(s,list(action.indices));
      }else if(type==='bank'){
        if(t.stage==='rolled'||list(action.indices).length)save(s,list(action.indices));
        requireThat(t.stage==='ready'&&t.points>0&&t.points>=bankMinimum(s,player),'Not enough turn points to bank.');
        player.score+=t.points;player.entered=true;player.farkleStreak=0;
        record(s,player,t.points,'Banked');
        s.previous={available:t.remaining>0&&t.remaining<6,remaining:t.remaining,points:t.points,uid:player.uid};
        s.notice=player.name+' banked '+t.points.toLocaleString('en-US')+' points.';
        advance(s,player,true);
      }else throw new Error('Unknown action.');
    }
  }
  refreshAwayDeadline(s,now);
  refreshFirstRollDeadline(s,now,context.local);
  s.rev++;
  s.gameplayRev=!statusAction||s.turnNo!==state.turnNo?s.rev:(state.gameplayRev??state.rev);
  return s;
}

// Presentation-only events derived from authoritative room snapshots.
// Receipt/presence-only updates must not replay animations or notices.
export function describeTransition(previous,next,viewer) {
  const events={roll:null,notices:[]};
  if(!previous||!next||previous.rev===next.rev)return events;
  const turnChanged=next.phase==='playing'&&(
    previous.phase!=='playing'||previous.current!==next.current||previous.turnNo!==next.turnNo
  );
  const incoming=next.lastRoll;
  if(incoming&&previous.phase==='playing'&&['playing','finished'].includes(next.phase)){
    const prior=previous.lastRoll;
    // The fallback also supports state written by a host on the older version.
    const newRoll=incoming.rollRev!==undefined
      ? incoming.rollRev!==prior?.rollRev
      : JSON.stringify(incoming)!==JSON.stringify(prior)||
        (previous.turn?.stage==='ready'&&next.turn?.stage==='rolled'&&previous.current===next.current)||
        (incoming.farkle&&turnChanged&&previous.turn?.stage==='ready'&&list(next.history)[0]?.kind==='Farkle');
    if(newRoll&&(incoming.rollRev===undefined||incoming.rollRev===(next.gameplayRev??next.rev))&&list(incoming.dice).length){
      events.roll={uid:incoming.uid,name:incoming.name,dice:list(incoming.dice),farkle:incoming.farkle===true};
      if(incoming.farkle){
        const lost=Number(incoming.lostPoints??previous.turn?.points??0);
        const subject=incoming.uid===viewer?'You':incoming.name;
        events.notices.push({kind:'farkle',title:incoming.instantFarkle?'INSTANT FARKLE!':'FARKLE!',body:subject+' rolled no scoring dice'+(incoming.instantFarkle?' on the first roll':'')+'. '+(lost>0?lost.toLocaleString('en-US')+' unbanked points lost.':'Turn ended.')+(incoming.penalty?' Third consecutive Farkle: −'+incoming.penalty.toLocaleString('en-US')+' points.':'')});
      }
    }
  }
  if(next.phase==='playing'&&next.turn?.hot&&!previous.turn?.hot&&!turnChanged){
    const player=currentPlayer(next);
    events.notices.push({kind:'hot',title:'HOT DICE!',body:player?.uid===viewer?'All six dice scored! Roll six fresh dice or bank.':(player?.name||'Player')+' scored all six dice and can roll again or bank.'});
  }
  if(turnChanged){
    const player=currentPlayer(next);
    const mine=next.current===viewer;
    if(!player){
      events.notices.push({kind:'turn',title:'WAITING FOR PLAYERS',body:'The remaining missed turns can be taken when players return.'});
    }else if(player.away){
      events.notices.push({kind:'turn',title:player.name+' is away',body:'Their missed turn is saved when the away timer expires.'});
    }else if(next.turn?.makeup){
      events.notices.push({kind:'turn',title:mine?'CATCH-UP TURN!':player.name+'’s catch-up turn',body:lostTurns(player)+' missed turn'+(lostTurns(player)===1?'':'s')+' to take.'});
    }else events.notices.push({kind:'turn',title:mine?'YOUR TURN!':player.name+'’s turn',body:mine?'Roll the dice when you’re ready.':'Waiting for '+player.name+' to roll.'});
  }
  return events;
}
