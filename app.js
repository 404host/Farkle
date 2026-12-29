import { DEFAULT_SETTINGS,normalizeSettings,list,scoreDice,highlightIndices,selectionScore,bankMinimum,currentPlayer,describeTransition } from './game.js';
import { OnlineRoom,LocalRoom,configured,roomCode,cleanCode,cleanName } from './multiplayer.js';
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>Number(v||0).toLocaleString('en-US');
const storage={
  read(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}},
  set(key,val){try{localStorage.setItem(key,JSON.stringify(val));}catch{}}
};
const defaults={background:'#142e2a',window:'#1a2826',dice:'#f7eedc',highlight:'#adf07e'};
const colourPattern=/^#[0-9a-f]{6}$/i;
let preferences={...defaults,...storage.read('farkle.appearance',{})};
for(const k of Object.keys(defaults))if(!colourPattern.test(preferences[k]))preferences[k]=defaults[k];
let session=null,view=null,selected=[],lastRev=-1,lastReceipt='',busy=false,toastTimer,entering=false;
let rollAnimation=null,rollTimer,rollInterval,noticeTimer;
const pips={1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};
function light(hex){
  const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
  const c=rgb.map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*c[0]+.7152*c[1]+.0722*c[2]>.20;
}
function mixHex(base,other,ratio){
  return '#'+[1,3,5].map(i=>Math.round(parseInt(base.slice(i,i+2),16)*(1-ratio)+parseInt(other.slice(i,i+2),16)*ratio).toString(16).padStart(2,'0')).join('');
}
function applyColours(){
  const root=document.documentElement;
  root.style.setProperty('--bg',preferences.background);root.style.setProperty('--dice',preferences.dice);
  root.style.setProperty('--pip',light(preferences.dice)?'#17201c':'#ffffff');
  root.style.setProperty('--highlight',preferences.highlight);
  const win=preferences.window,isLight=light(win),ink=isLight?'#16211b':'#f2f5ee';
  root.style.setProperty('--panel',win);
  root.style.setProperty('--text',ink);
  root.style.setProperty('--muted',isLight?'#34483c':'#b8c5bd');
  root.style.setProperty('--line',mixHex(win,isLight?'#000000':'#ffffff',.24));
  root.style.setProperty('--panel-inset',mixHex(win,'#000000',.10));
  root.style.setProperty('--panel2',mixHex(win,isLight?'#000000':'#ffffff',.10));
  root.style.setProperty('--panel-hover',mixHex(win,isLight?'#000000':'#ffffff',.17));
  root.style.setProperty('--panel-accent',isLight?'#24592f':'#b1ed89');
  root.style.setProperty('--active-panel',mixHex(win,isLight?'#3c7c40':'#a6ce7a',.20));
  root.style.setProperty('--bad-text',isLight?'#9b2518':'#f3ba9a');
  root.style.setProperty('--page-accent',light(preferences.background)?'#24592f':'#b1ed89');
  root.style.setProperty('--page-text',light(preferences.background)?'#14261c':'#f4f6ed');
  root.style.setProperty('--page-muted',light(preferences.background)?'#314b3b':'#b8d5be');
  const surface=mixHex(preferences.window,'#101918',.22);
  root.style.setProperty('--surface',surface);
  root.style.setProperty('--surface-text',light(surface)?'#14261c':'#ebf2ed');
  for(const k of Object.keys(defaults)){ $(k+'-colour').value=preferences[k];$(k+'-value').textContent=preferences[k].toUpperCase();}
  $('colour-preview').innerHTML=die(1,{valid:true})+die(5,{valid:true})+die(3);
  storage.set('farkle.appearance',preferences);
}
function pipMarkup(value){
  return (pips[value]||[]).map(i=>'<span class="pip" style="grid-area:'+(Math.floor(i/3)+1)+'/'+(i%3+1)+'"></span>').join('');
}
function die(value,opts={}){
  const {index,valid=false,chosen=false,interactive=false,placeholder=false,disabled=false,rolling=false}=opts;
  const tag=interactive?'button':'div';
  const cls=['die',valid?'valid':'',chosen?'selected':'',placeholder?'placeholder':'',rolling?'rolling-die':''].filter(Boolean).join(' ');
  const info=placeholder?'Unrolled die':value+' pip'+(value===1?'':'s')+(valid?', part of a scoring combination':'');
  const pipHtml=pipMarkup(value);
  return '<'+tag+' class="'+cls+'" '+(interactive?'type="button" data-die="'+index+'" aria-pressed="'+chosen+'" '+(disabled?'disabled ':''):'role="img" ') +(rolling?'aria-hidden="true" ':'')+'aria-label="'+info+'">'+pipHtml+'</'+tag+'>';
}
function toast(message){
  $('message').textContent=String(message);$('message').hidden=false;clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{$('message').hidden=true;},6000);
}
function clearNotices(){
  clearTimeout(noticeTimer);
  $('game-notices').hidden=true;
  $('game-notices').replaceChildren();
}
function showNotices(notices){
  if(!notices.length)return;
  clearTimeout(noticeTimer);
  const el=$('game-notices');
  const icons={farkle:'!',hot:'🔥',turn:'→'};
  el.innerHTML=notices.map(n=>'<div class="game-notice '+n.kind+'"><div class="game-notice-icon" aria-hidden="true">'+icons[n.kind]+'</div><div><strong>'+esc(n.title)+'</strong><p>'+esc(n.body)+'</p></div></div>').join('');
  el.hidden=false;
  noticeTimer=setTimeout(clearNotices,5200);
}
function stopRoll(){
  clearTimeout(rollTimer);clearInterval(rollInterval);
  rollAnimation=null;
}
function randomFaces(count){
  // Decorative preview only. Actual results always come from the game state.
  return Array.from({length:count},()=>1+Math.floor(Math.random()*6));
}
function beginRoll(event,notices){
  stopRoll();clearNotices();
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
    showNotices(notices);return;
  }
  const animation={...event,faces:randomFaces(event.dice.length),notices};
  rollAnimation=animation;
  rollInterval=setInterval(()=>{
    if(rollAnimation!==animation)return;
    animation.faces=randomFaces(animation.dice.length);
    document.querySelectorAll('.rolling-dice .rolling-die').forEach((el,i)=>{
      el.innerHTML=pipMarkup(animation.faces[i]); 
    });
  },95);
  rollTimer=setTimeout(()=>{
    if(rollAnimation!==animation)return;
    stopRoll();render();showNotices(animation.notices);
  },760);
}
function rollMarkup(){
  return rollAnimation.faces.map(n=>die(n,{rolling:true})).join('');
}
function openDialog(id){const el=$(id);if(!el.open)el.showModal();}
function closeDialogs(){document.querySelectorAll('dialog[open]').forEach(d=>d.close());}
document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>$(b.dataset.close).close()));
document.querySelectorAll('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d)d.close();}));
for(const k of Object.keys(defaults))$(k+'-colour').addEventListener('input',e=>{preferences[k]=e.target.value;applyColours();});
$('reset-colours').addEventListener('click',()=>{preferences={...defaults};applyColours();});
$('appearance-button').addEventListener('click',()=>openDialog('appearance-dialog'));
$('rules-button').addEventListener('click',()=>{renderRules();openDialog('rules-dialog');});
function scoreTable(raw){
  const s=normalizeSettings(raw);
  const rows=[['Single 1',100],['Single 5',50],...Array.from({length:6},(_,i)=>['Three '+(i+1)+'s',i===0?s.tripleOne:(i+1)*100]),['Four of a kind',1000],['Five of a kind',2000],['Six of a kind',3000],['Straight (1–6)',1500],['Three distinct pairs',1500],['Four of a kind + pair',1500],['Two triplets',2500]];
  if(s.pairs)s.pairValues.forEach((value,i)=>{if(value)rows.push(['Pair of '+(i+1)+'s',value]);});
  return '<table class="score-table" aria-label="Scoring table"><tbody>'+rows.map(([name,value])=>'<tr><td>'+name+'</td><td>'+fmt(value)+'</td></tr>').join('')+'</tbody></table>';
}
function renderRules(){$('rules-table').innerHTML=scoreTable(view?.state?.settings||DEFAULT_SETTINGS);}
$('hero-dice').innerHTML=die(4)+die(5,{valid:true})+die(1);
applyColours();renderRules();
$('setup-note').hidden=configured();
const savedProfile=storage.read('farkle.profile',{});
$('player-name').value=typeof savedProfile.name==='string'?savedProfile.name:'';
const queryCode=cleanCode(new URLSearchParams(location.search).get('room'));
$('room-code').value=queryCode||savedProfile.code||'';
function updateView(newView){
  const previous=view;
  view=newView;
  if(lastRev!==view.state.rev){selected=[];lastRev=view.state.rev;}
  const receipt=view.state.receipts?.[view.uid];
  if(receipt&&receipt.id!==lastReceipt){lastReceipt=receipt.id;if(!receipt.ok)toast(receipt.message);}
  if(view.state.banned?.[view.uid]){toast('You were removed from the room.');exitRoom(false);return;}
  if(previous?.state.phase==='lobby'&&view.state.phase!=='lobby'&&$('settings-dialog').open)$('settings-dialog').close();
  const events=describeTransition(previous?.state,view.state,view.uid);
  if(events.roll)beginRoll(events.roll,events.notices);
  else if(previous&&previous.state.rev!==view.state.rev){
    // If an older client acts before the reveal ends, never display a stale animation.
    if(rollAnimation)stopRoll();
    if(view.state.phase==='lobby'||view.state.phase==='closed')clearNotices();
    else if(events.notices.length)showNotices(events.notices);
    else if(view.state.phase==='finished')clearNotices();
  }
  render();
}
async function enter(create,local=false){
  if(entering||session)return;
  const name=cleanName($('player-name').value);
  if(!name){$('player-name').reportValidity();$('player-name').focus();return;}
  let code=cleanCode($('room-code').value);
  if(!local&&create&&!code)code=roomCode();
  if(!local&&!create&&!code){toast('Enter the room code.');$('room-code').focus();return;}
  entering=true;
  $('join-button').disabled=$('create-button').disabled=$('practice-button').disabled=true;
  try{
    lastRev=-1;lastReceipt='';view=null;selected=[];stopRoll();clearNotices();
    session=local?new LocalRoom(name,updateView,toast):await OnlineRoom.enter({name,code,create,listener:updateView,error:toast});
    storage.set('farkle.profile',{name,code:local?'':code});
    if(!local){const url=new URL(location.href);url.searchParams.set('room',code);history.replaceState(null,'',url);}
    $('home').hidden=true;$('room').hidden=false;
    render();
  }catch(err){
    toast(err.message||String(err));view=null;session=null;
    if(!configured())$('setup-note').hidden=false;
  }finally{entering=false;$('join-button').disabled=$('create-button').disabled=$('practice-button').disabled=false;}
}
$('join-form').addEventListener('submit',e=>{e.preventDefault();enter(false);});
$('create-button').addEventListener('click',()=>enter(true));
$('practice-button').addEventListener('click',()=>enter(true,true));
async function exitRoom(ask=true){
  if(!session)return;
  if(ask&&view?.online){
    const text=view.host===view.uid?'Leave the room? The game pauses until you rejoin as host on this browser.':'Leave the room? You can rejoin with the same room code and browser.';
    if(!confirm(text))return;
  }
  const old=session;session=null;view=null;selected=[];busy=false;
  stopRoll();clearNotices();closeDialogs();$('room').hidden=true;$('home').hidden=false;
  try{await old.leave();}catch(e){console.warn(e);}
}
$('leave-button').addEventListener('click',()=>exitRoom());
async function copyInvite(){
  if(!view?.online)return;
  const url=new URL(location.href);url.search='';url.searchParams.set('room',view.code);
  try{await navigator.clipboard.writeText(url.href);toast('Invite link copied.');}
  catch{prompt('Copy this invitation link:',url.href);}
}
$('invite-button').addEventListener('click',copyInvite);
function hostActive(){return !view?.online||view.members.some(m=>m.uid===view.host&&m.online);}
function canSend(){return view?.connected&&hostActive()&&!view.pending&&!busy&&!rollAnimation&&view.state.phase!=='closed';}
async function send(action){
  if(!session||!canSend()){toast('Wait for the connection or the previous action.');return;}
  busy=true;render();
  try{await session.send(action);}catch(e){toast(e.message||String(e));}
  finally{busy=false;render();}
}
function openSettings(){
  const s=normalizeSettings(view.state.settings),f=$('settings-form');
  for(const k of ['target','entry','minimum','tripleOne','ending'])f.elements[k].value=s[k];
  for(const k of ['pairs','steal','cumulative'])f.elements[k].checked=s[k];
  $('pairs-grid').innerHTML=s.pairValues.map((v,i)=>'<div><label for="pair-'+i+'">Pair of '+(i+1)+'s</label><input id="pair-'+i+'" name="pair'+i+'" type="number" min="0" max="100000" step="1" value="'+v+'" required></div>').join('');
  togglePairs();openDialog('settings-dialog');
}
function togglePairs(){
  const on=$('pairs-toggle').checked;
  $('pairs-grid').querySelectorAll('input').forEach(i=>i.disabled=!on);
  $('pairs-grid').style.opacity=on?'1':'.45';
}
$('pairs-toggle').addEventListener('change',togglePairs);
$('settings-form').addEventListener('submit',e=>{
  e.preventDefault();if(!view||view.uid!==view.host||view.state.phase!=='lobby')return;
  const f=e.currentTarget,settings={};
  for(const k of ['target','entry','minimum','tripleOne'])settings[k]=Number(f.elements[k].value);
  settings.ending=f.elements.ending.value;
  for(const k of ['pairs','steal','cumulative'])settings[k]=f.elements[k].checked;
  settings.pairValues=Array.from({length:6},(_,i)=>Number(f.elements['pair'+i].value));
  $('settings-dialog').close();send({type:'settings',settings});
});
function actionButton(label,action,style='secondary',disabled=false,extra=''){
  return '<button class="'+style+'" data-action="'+action+'" '+(disabled?'disabled ':'')+extra+'>'+label+'</button>';
}
function renderPlayers(s){
  const lobby=s.phase==='lobby';
  const playerList=lobby?view.members.map(p=>({...p,score:0})):list(s.players);
  return '<div class="players">'+playerList.map(p=>{
    const member=view.members.find(x=>x.uid===p.uid);
    const online=!view.online||member?.online;
    const active=s.phase==='playing'&&p.uid===s.current;
    const me=p.uid===view.uid,host=p.uid===view.host;
    const status=[me?'You':'',host?'Host':'',p.removed?'Removed':online?'Connected':'Offline'].filter(Boolean).join(' · ');
    const canRemove=view.uid===view.host&&p.uid!==view.host&&!p.removed&&s.phase!=='closed';
    return '<div class="player '+(active?'active ':'')+(p.removed?'removed':'')+'">'+
      '<div class="avatar">'+esc(p.name.slice(0,1).toUpperCase())+'</div><div class="player-info"><div class="player-name" title="'+esc(p.name)+'">'+esc(p.name)+'</div><span class="player-meta">'+esc(status)+'</span>'+
      (!lobby?'<div class="progress"><i style="width:'+Math.min(100,(p.score/s.settings.target)*100)+'%"></i></div>':'')+'</div>'+
      (lobby?'': '<span class="player-score">'+fmt(p.score)+'</span>')+
      (canRemove?'<button type="button" class="quiet remove-player" data-remove="'+esc(p.uid)+'" '+(!canSend()?'disabled':'')+' title="Remove player">Remove</button>':'')+'</div>';
  }).join('')+'</div>';
}
function summary(s){
  const r=s.settings;
  return '<div class="rule-summary"><div><span class="stat-label">Winning target</span><strong>'+fmt(r.target)+' pts</strong></div><div><span class="stat-label">First bank minimum</span><strong>'+fmt(r.entry)+' pts</strong></div><div><span class="stat-label">Individual pairs</span><strong>'+(r.pairs?'Enabled':'Disabled')+'</strong></div><div><span class="stat-label">End game</span><strong>'+({round:'Finish round',all:'Final turns',instant:'Immediate'}[r.ending])+'</strong></div></div>';
}
function sidebar(s){
  const history=list(s.history);
  return '<aside class="sidebar"><section class="panel"><div class="section-head"><h3>'+(s.phase==='lobby'?'Players':'Scoreboard')+'</h3><span class="stat-label">'+(s.phase==='lobby'?view.members.length+' / '+(view.online?'12':'1'):'Target '+fmt(s.settings.target))+'</span></div>'+renderPlayers(s)+'</section>'+
    (s.phase==='lobby'?'<section class="panel"><h3>Room rules</h3>'+summary(s)+'</section>':
    '<section class="panel"><h3>Recent turns</h3><div class="history">'+(history.length?history.map(h=>'<div class="history-item"><span>'+esc(h.player)+'</span><strong class="'+(h.kind==='Banked'?'':'bad')+'">'+(h.kind==='Banked'?'+'+fmt(h.points):esc(h.kind))+'</strong></div>').join(''):'<p class="muted">No completed turns yet.</p>')+'</div></section>')+
    '<section class="panel"><div class="section-head"><h3>Scoring reference</h3></div>'+scoreTable(s.settings)+'</section></aside>';
}
function lobby(s){
  const host=view.uid===view.host,ready=view.members.filter(m=>m.online!==false).length>=(view.online?2:1);
  return '<div class="room-layout"><section class="panel lobby-main">'+
    '<div><p class="eyebrow">'+(view.online?'Invite your friends':'Solo practice')+'</p><h2>'+ (view.online?'Your room is ready.':'Try the rules offline.')+'</h2><p class="muted">'+(view.online?'Share your room code or invitation link. Start when everyone is here.':'Experiment with the scoring rules and colour selectors before connecting Firebase.')+'</p>'+
    (view.online?'<div class="lobby-code">'+esc(view.code)+'</div>':'')+'</div>'+
    '<div class="notice">'+esc(s.notice)+'</div>'+
    '<div class="lobby-controls">'+(view.online?actionButton('Copy invite','invite','secondary'):'')+
    (host?actionButton('House rules','settings','secondary',!canSend())+actionButton('Start game','start','primary',!ready||!canSend()):'<p class="muted">Waiting for the host to start.</p>')+'</div>'+
    (host&&view.online?actionButton('Close room','close-room','quiet',!canSend()):'')+
    '</section>'+sidebar(s)+'</div>';
}
function playing(s){
  const t=s.turn,player=currentPlayer(s),mine=view.uid===s.current,host=view.uid===view.host;
  const dice=list(t.dice),saved=list(t.saved),scoring=selectionScore(s,selected),rolled=t.stage==='rolled';
  const min=bankMinimum(s,player),potential=scoring?.total??t.points;
  const valid=rolled?highlightIndices(dice,s.settings):[];
  const empty=!rolled&&!dice.length;
  const available=canSend()&&(mine||!view.online);
  const diceHtml=rollAnimation?rollMarkup():empty?Array.from({length:t.remaining},()=>die(1,{placeholder:true})).join(''):dice.map((n,i)=>die(n,{index:i,valid:valid.includes(i),chosen:selected.includes(i),interactive:rolled&&mine,disabled:!available})).join('');
  let hint=rollAnimation?'Rolling the dice…':rolled?(mine?(selected.length?(scoring?'Selected combo: +'+fmt(scoring.points)+' points':'Select a complete scoring combination.'):'Select highlighted dice to save.'):'Waiting for '+player?.name+' to choose dice.'):(t.hot?'Hot dice — all six are available again.':t.remaining+' dice ready to roll.');
  const bankReady=potential>=min&&potential>0&&(!rolled||scoring!==null);
  const canSteal=s.settings.steal&&!rolled&&!t.points&&!saved.length&&s.previous?.available;
  const final=s.finalTriggered?'Final turns • '+list(s.finalRemaining).length+' remaining':'';
  const farkle=!rollAnimation&&s.lastRoll?.farkle?'<div class="saved-block"><span class="stat-label">Last Farkle · '+esc(s.lastRoll.name)+'</span><div class="small-dice">'+list(s.lastRoll.dice).map(n=>die(n)).join('')+'</div></div>':'';
  return '<div class="room-layout"><section class="panel game-board"><div class="game-head"><div><h2>'+esc(rollAnimation?(rollAnimation.uid===view.uid?'You are rolling…':rollAnimation.name+' is rolling…'):mine?'Your turn':(player?.name||'Player')+'’s turn')+'</h2><p class="muted">'+(final||'Target '+fmt(s.settings.target)+' points')+'</p></div><span class="round-tag">Round '+s.round+'</span></div>'+
    '<div class="notice '+(s.finalTriggered?'final':'')+'">'+esc(rollAnimation?'Rolling dice…':s.notice)+'</div>'+
    (!hostActive()?'<div class="setup-note">Host disconnected. The match will resume when they return on the same browser.</div>':'')+
    '<div class="score-tray"><div><span class="stat-label">Turn points</span><div class="stat">'+fmt(t.points)+'</div></div><div><span class="stat-label">'+(rolled?'Selection':'Potential bank')+'</span><div class="stat positive">'+(rolled?(scoring?'+'+fmt(scoring.points):'—'):fmt(t.points))+'</div></div></div>'+
    '<div class="table-field"><div class="dice-row '+(rollAnimation?'rolling-dice':'')+'">'+diceHtml+'</div><p class="selection-hint">'+esc(hint)+'</p></div>'+
    '<div class="saved-block"><span class="stat-label">Saved dice'+(saved.length?' · '+saved.length:'')+(t.stolen?' · '+fmt(t.stolen)+' inherited points':'')+'</span><div class="small-dice">'+(saved.length?saved.slice(-24).map(n=>die(n)).join(''):'<span class="muted">None yet</span>')+'</div></div>'+farkle+
    '<div class="action-row">'+actionButton('Roll dice','roll','secondary',!available||rolled)+actionButton('Save dice','save','secondary',!available||!rolled||scoring===null)+actionButton('Bank '+(bankReady?fmt(potential):''),'bank','primary',!available||!bankReady)+'</div>'+
    (canSteal?'<div class="steal-row">'+actionButton('Build on '+fmt(s.previous.points)+' pts · roll '+s.previous.remaining+' dice','steal','secondary',!available)+'</div>':'')+
    '<p class="bank-hint">'+(min?'Minimum to bank: '+fmt(min)+' points.':'Bank any positive turn score.')+'</p>'+
    (host?'<div class="host-controls">'+actionButton('Skip current player','skip','quiet',!canSend())+actionButton('Restart','restart','quiet',!canSend())+actionButton('End game','end','quiet',!canSend())+'</div>':'')+
    '</section>'+sidebar(s)+'</div>';
}
function finished(s){
  if(rollAnimation)return '<div class="room-layout"><section class="panel game-board"><div class="game-head"><h2>'+esc(rollAnimation.name)+' is rolling…</h2></div><div class="table-field"><div class="dice-row rolling-dice">'+rollMarkup()+'</div><p class="selection-hint">Rolling the dice…</p></div></section>'+sidebar(s)+'</div>';
  const winners=list(s.winners).map(id=>list(s.players).find(p=>p.uid===id)).filter(Boolean);
  return '<div class="room-layout"><section class="panel winner"><div class="winner-mark" aria-hidden="true">★</div><h2>'+esc(winners.length?winners.map(p=>p.name).join(' & ')+(winners.length>1?' win!':' wins!'):'Game over')+'</h2><div class="stat">'+fmt(winners[0]?.score)+' pts</div><p class="muted">'+esc(s.notice)+'</p>'+
  (view.uid===view.host?actionButton('Play again','rematch','primary',!canSend()):'<p class="muted">Waiting for the host to start a rematch.</p>')+'</section>'+sidebar(s)+'</div>';
}
function render(){
  if(!view)return;
  const s=view.state;s.settings=normalizeSettings(s.settings);
  $('room-kicker').textContent=view.online?'Online room':'Offline practice';
  $('room-title').textContent=view.online?view.code:'Practice table';
  $('connection').classList.toggle('offline',!view.connected||!hostActive());
  $('connection').innerHTML='<i></i>'+(!view.online?'Offline mode':!view.connected?'Reconnecting…':!hostActive()?'Host offline':view.pending||busy?'Syncing…':'Connected');
  $('invite-button').hidden=!view.online;
  $('room-content').innerHTML=s.phase==='lobby'?lobby(s):s.phase==='playing'?playing(s):s.phase==='finished'?finished(s):'<section class="panel"><h2>Room closed</h2><p class="muted">The host ended the room.</p>'+actionButton('Return home','leave','secondary')+'</section>';
  renderRules();
}
$('room-content').addEventListener('click',e=>{
  const button=e.target.closest('button');
  if(!button||button.disabled||!view)return;
  if(button.dataset.die!==undefined){
    const i=Number(button.dataset.die);
    selected=selected.includes(i)?selected.filter(v=>v!==i):[...selected,i];
    render();if(e.detail===0)document.querySelector('[data-die="'+i+'"]')?.focus({preventScroll:true});return;
  }
  if(button.dataset.remove){
    const p=view.members.find(m=>m.uid===button.dataset.remove);
    if(p&&confirm('Remove '+p.name+' from this room?'))send({type:'remove',target:p.uid});return;
  }
  const type=button.dataset.action;
  if(type==='invite')return copyInvite();
  if(type==='settings')return openSettings();
  if(type==='leave')return exitRoom(false);
  if(type==='close-room'){if(confirm('Close the room for all players?'))send({type:'close'});return;}
  if(['restart','skip','end'].includes(type)&&!confirm(({restart:'Return to lobby and reset all scores?',skip:'Skip the current player and lose their turn points?',end:'End the game and declare the current leader?'}[type])))return;
  if(type){const action={type};if(type==='save'||type==='bank')action.indices=[...selected];send(action);}
});
