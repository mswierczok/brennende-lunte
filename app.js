'use strict';
const $=id=>document.getElementById(id);
const minLimit=30;
let count=4,base=60,player=0,deadline=0,active=false,expired=false,gameComplete=false,finished=new Set(),lastSecond=null,interval=null,noticeTimer=null,wakeLock=null,audio=null;
const setup=$('setup'),game=$('game'),clock=$('clock'),reduce=$('reduce'),media=$('countdownAudio');
let mediaFailed=false,mediaRequest=0,mediaUrl=null,mediaStartedAt=0,mediaLength=0,mediaOffset=0,mediaBegan=false,mediaMode='idle';
let nameDrafts=[],playerNames=[];
function playerName(i){return playerNames[i]||`Spieler ${i+1}`;}
// Each turn owns a fresh, self-contained audio track. No seeking through a reused
// 10-minute file, especially after an ended/stalled stream in mobile Safari.
const sampleRate=16000;
function usePlaybackSession(){try{if(navigator.audioSession)navigator.audioSession.type='playback';}catch{}}
function makeTurnTrack(seconds){
  const duration=Math.max(0,seconds), length=Math.ceil((duration+.82)*sampleRate), buffer=new ArrayBuffer(44+length*2), dv=new DataView(buffer), pcm=new Int16Array(buffer,44);
  function ascii(at,str){for(let i=0;i<str.length;i++)dv.setUint8(at+i,str.charCodeAt(i));}
  ascii(0,'RIFF');dv.setUint32(4,36+length*2,true);ascii(8,'WAVE');ascii(12,'fmt ');dv.setUint32(16,16,true);dv.setUint16(20,1,true);dv.setUint16(22,1,true);dv.setUint32(24,sampleRate,true);dv.setUint32(28,sampleRate*2,true);dv.setUint16(32,2,true);dv.setUint16(34,16,true);ascii(36,'data');dv.setUint32(40,length*2,true);
  function writeCue(pos,buzzer){const at=Math.round(pos*sampleRate), n=Math.round((buzzer?.76:.09)*sampleRate);for(let i=0;i<n&&at+i<length;i++){const t=i/sampleRate;let envelope,signal;if(buzzer){envelope=Math.min(1,t/.01,(.76-t)/.025);signal=.52*Math.sin(2*Math.PI*330*t)+.21*Math.sin(2*Math.PI*440*t)+.13*Math.sin(2*Math.PI*660*t)+.06*Math.sin(2*Math.PI*990*t);}else{envelope=Math.min(1,t/.0015)*Math.exp(-t*45);signal=.75*Math.sin(2*Math.PI*1550*t)+.17*Math.sin(2*Math.PI*2800*t);}pcm[at+i]=Math.round(30000*envelope*signal);}}
  for(let second=10;second>=1;second--)if(duration>=second-.05)writeCue(Math.max(0,duration-second),false);
  writeCue(duration,true);return new Blob([buffer],{type:'audio/wav'});
}
function releaseMedia(){media.pause();media.removeAttribute('src');if(mediaUrl){URL.revokeObjectURL(mediaUrl);mediaUrl=null;}}
function stopMedia(){++mediaRequest;mediaMode='idle';mediaBegan=false;mediaFailed=false;releaseMedia();}
function finalFallback(request,test){if(request!==mediaRequest||mediaFailed)return;mediaFailed=true;mediaBegan=false;mediaMode='fallback';releaseMedia();unlockAudio();if(test){tickSound();tone(1000,.065,.16,'triangle',1);tone(210,.64,.20,'sawtooth',2);tone(315,.64,.13,'square',2);$('soundHint').textContent='Falls kein Ton: Medienlautstärke prüfen und in Safari öffnen.';}else{showNotice('Ton wird über Ersatz-Audio abgespielt.');}}
function playTrack(request,test,backup){try{const playing=media.play();if(playing&&playing.then)playing.then(()=>{if(request!==mediaRequest)return;mediaBegan=true;mediaMode=backup?'backup-playing':'playing';if(test)$('soundHint').textContent='Hörst du das Ticken und den Alarm?';}).catch(()=>mediaFallback(request,test));else{mediaBegan=true;mediaMode=backup?'backup-playing':'playing';}}catch{mediaFallback(request,test);}}
function mediaFallback(request,test){if(request!==mediaRequest||mediaFailed||mediaMode==='idle')return;if(mediaMode.startsWith('backup')||(!test&&remaining()<1800)){finalFallback(request,test);return;}
  // The original, proven media file is a second route if Blob playback is blocked.
  const backupRequest=++mediaRequest;releaseMedia();mediaMode='backup-starting';mediaBegan=false;mediaLength=test?2:remaining()/1000;mediaOffset=600-mediaLength;mediaStartedAt=performance.now();
  try{media.src='countdown.mp3';media.muted=false;media.volume=1;media.addEventListener('loadedmetadata',()=>{if(backupRequest===mediaRequest){try{media.currentTime=mediaOffset;}catch{finalFallback(backupRequest,test);}}},{once:true});media.load();try{media.currentTime=mediaOffset;}catch{}playTrack(backupRequest,test,true);}catch{finalFallback(backupRequest,test);}
}
function startMedia(seconds,test=false){
  ++mediaRequest;const request=mediaRequest;mediaMode='starting';mediaFailed=false;mediaBegan=false;releaseMedia();usePlaybackSession();mediaLength=Math.max(0,seconds);mediaStartedAt=performance.now();mediaOffset=0;
  try{mediaUrl=URL.createObjectURL(makeTurnTrack(mediaLength));media.src=mediaUrl;media.muted=false;media.volume=1;media.load();playTrack(request,test,false);}catch{mediaFallback(request,test);}
}
function syncMedia(){if(active&&!gameComplete)startMedia(remaining()/1000);}
// A resolved play() alone does not guarantee playback; check its progress each turn.
function checkMedia(ms){if(mediaFailed||mediaMode==='idle'||mediaMode==='fallback')return;const age=performance.now()-mediaStartedAt;if(age<900)return;const expected=Math.max(0,mediaLength-ms/1000);if((!mediaBegan&&age>1500)||(mediaBegan&&((media.paused&&!media.ended)||(media.ended&&ms>400)||(!media.ended&&expected-(media.currentTime-mediaOffset)>1.0))))mediaFallback(mediaRequest,false);}
$('soundTest').addEventListener('click',()=>{usePlaybackSession();unlockAudio();startMedia(2,true);});
$('soundReset').addEventListener('click',()=>{if(!active||gameComplete)return;unlockAudio();if(expired)startMedia(0);else syncMedia();showNotice('Tonausgabe wird neu gestartet.');});
function clamp(n,min,max,fallback){return Number.isFinite(n)?Math.min(max,Math.max(min,Math.round(n))):fallback;}
function read(id){const el=$(id);return clamp(el.valueAsNumber,Number(el.min),Number(el.max),id==='players'?4:60);}
function normalize(id){$(id).value=read(id);if(id==='players')renderNameFields();}
function renderNameFields(){const fields=$('nameFields');fields.replaceChildren();for(let i=0;i<read('players');i++){const input=document.createElement('input');input.type='text';input.id=`playerName${i+1}`;input.placeholder=`Spieler ${i+1}`;input.setAttribute('aria-label',`Name von Spieler ${i+1}`);input.maxLength=30;input.autocomplete='off';input.autocapitalize='words';input.value=nameDrafts[i]||'';input.addEventListener('input',()=>nameDrafts[i]=input.value);fields.append(input);}}
for(const el of document.querySelectorAll('[data-step]'))el.addEventListener('click',()=>{$(el.dataset.step).value=read(el.dataset.step)+Number(el.dataset.delta);normalize(el.dataset.step);});
for(const id of ['players','initial'])$(id).addEventListener('change',()=>normalize(id));
renderNameFields();
function unlockAudio(){try{usePlaybackSession();const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;if(!audio||audio.state==='closed')audio=new AC();if(audio.state!=='running'&&audio.state!=='closed')audio.resume().catch(()=>{});}catch{}}
function tone(freq,duration,volume,type='sine',offset=0){if(!audio||audio.state!=='running')return;try{const t=audio.currentTime+offset;const o=audio.createOscillator(),g=audio.createGain();o.type=type;o.frequency.value=freq;g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(volume,t+.008);g.gain.exponentialRampToValueAtTime(.0001,t+duration);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+duration+.01);o.onended=()=>{o.disconnect();g.disconnect();};}catch{}}
function tickSound(){tone(1000,.065,.16,'triangle');tone(1600,.035,.035,'square');}
function alarmSound(){tone(210,.64,.20,'sawtooth');tone(315,.64,.13,'square');if(navigator.vibrate)navigator.vibrate([220,120,220]);}
async function keepAwake(){if(!active||document.visibilityState!=='visible'||!('wakeLock'in navigator)||wakeLock)return;try{const lock=await navigator.wakeLock.request('screen');if(!active){await lock.release();return;}wakeLock=lock;lock.addEventListener('release',()=>{if(wakeLock===lock)wakeLock=null;});}catch{}}
function showNotice(message){clearTimeout(noticeTimer);$('notice').textContent=message;if(message)noticeTimer=setTimeout(()=>$('notice').textContent='',2500);}
function displayTime(n){return `${Math.floor(n/60).toString().padStart(2,'0')}:${(n%60).toString().padStart(2,'0')}`;}
function remaining(){return Math.max(0,deadline-performance.now());}
function render(){if(!active||gameComplete)return;const ms=remaining(),seconds=Math.ceil(ms/1000);checkMedia(ms);clock.textContent=displayTime(seconds);$('fuse').style.width=`${Math.min(100,ms/(base*1000)*100)}%`;game.classList.toggle('urgent',seconds<=10&&seconds>0);if(seconds===0){if(!expired){expired=true;game.classList.add('expired');$('status').textContent='ZEIT ABGELAUFEN';$('tapHint').textContent='Tippen · nächsten Spieler starten';if(mediaFailed)alarmSound();else{if(mediaBegan&&media.currentTime<mediaOffset+mediaLength-.30){try{media.currentTime=mediaOffset+mediaLength;}catch{alarmSound();}}else if(!mediaBegan)alarmSound();if(navigator.vibrate)navigator.vibrate([220,120,220]);}}lastSecond=0;return;}if(seconds!==lastSecond){if(seconds<=10&&mediaFailed)tickSound();$('status').textContent=seconds<=10?'LETZTE SEKUNDEN':'NOCH ZEIT';lastSecond=seconds;}}
function nextAvailable(){for(let step=1;step<=count;step++){const candidate=(player+step)%count;if(!finished.has(candidate))return candidate;}return -1;}
function drawPlayers(){const dots=$('playersDots');dots.replaceChildren();for(let i=0;i<count;i++){const dot=document.createElement('span');dot.className='dot'+(finished.has(i)?' finished':i===player?' active':'');dot.textContent=playerName(i);dot.title=`${playerName(i)}${finished.has(i)?' – fertig':''}`;dots.append(dot);}$('turnLabel').textContent=gameComplete?'SPIEL BEENDET':'AM ZUG';$('activePlayer').textContent=gameComplete?`${playerName(player)} bleibt übrig`:playerName(player);const next=nextAvailable();$('nextPlayer').textContent=gameComplete||next<0?'—':playerName(next);}
function drawLimit(){$('limit').textContent=`${base} s`;const amount=Math.max(0,Math.min(10,base-minLimit));reduce.disabled=amount<=0||gameComplete;$('reduceAmount').textContent=amount>0?`−${amount} s`:'MIN.';reduce.querySelector('.sub').textContent=amount>0?'Zeit für alle kürzen':'Untergrenze erreicht (30 s)';$('rummy').disabled=gameComplete;$('soundReset').disabled=gameComplete;}
function newTurn(){expired=false;lastSecond=null;deadline=performance.now()+base*1000;game.classList.remove('expired','urgent');$('tapHint').textContent='Bildschirm antippen · nächster Spieler';drawPlayers();drawLimit();syncMedia();render();}
function nextTurn(){if(!active||gameComplete||$('endDialog').open)return;unlockAudio();const next=nextAvailable();if(next<0)return;player=next;showNotice('');newTurn();}
function finishPlayer(){if(!active||gameComplete||finished.has(player))return;unlockAudio();const done=player;finished.add(done);const next=nextAvailable();if(count-finished.size<=1){if(next>=0)player=next;gameComplete=true;expired=false;stopMedia();clearInterval(interval);interval=null;game.classList.remove('expired','urgent');game.classList.add('complete');$('clock').textContent='✓';$('status').textContent='RUNDE BEENDET';$('tapHint').textContent='Nur noch ein Spieler übrig.';$('fuse').style.width='0%';$('quit').textContent='Neues Spiel';$('quit').setAttribute('aria-label','Neues Spiel');drawPlayers();drawLimit();showNotice('');return;}player=next;newTurn();showNotice(`${playerName(done)} hat Rummy!`);}
function start(){if(active)return;normalize('players');normalize('initial');count=read('players');base=read('initial');playerNames=Array.from({length:count},(_,i)=>(nameDrafts[i]||'').trim()||`Spieler ${i+1}`);player=0;finished.clear();gameComplete=false;game.classList.remove('complete');$('quit').textContent='Beenden';$('quit').setAttribute('aria-label','Spiel beenden');active=true;setup.hidden=true;game.hidden=false;unlockAudio();keepAwake();newTurn();interval=setInterval(render,50);}
function increasePressure(){if(!active||gameComplete||base<=minLimit||$('endDialog').open)return;const amount=Math.min(10,base-minLimit);base-=amount;nextTurn();showNotice(`−${amount} Sekunden für alle!`);}
function end(){active=false;stopMedia();$('soundHint').textContent='';clearInterval(interval);clearTimeout(noticeTimer);interval=null;game.hidden=true;setup.hidden=false;game.classList.remove('expired','urgent','complete');showNotice('');if(wakeLock){const lock=wakeLock;wakeLock=null;lock.release().catch(()=>{});}}
$('start').addEventListener('click',start);
// Every tap on the playing surface advances the turn, except the dedicated controls.
game.addEventListener('click',e=>{if(e.target.closest('button'))return;nextTurn();});
$('turn').addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();nextTurn();}});
reduce.addEventListener('click',increasePressure);
$('rummy').addEventListener('click',finishPlayer);
$('quit').addEventListener('click',()=>{if(gameComplete)end();else $('endDialog').showModal();});
$('endDialog').addEventListener('close',()=>{if($('endDialog').returnValue==='end')end();});
document.addEventListener('visibilitychange',()=>{if(active&&!gameComplete&&document.visibilityState==='visible'){keepAwake();unlockAudio();render();}});
