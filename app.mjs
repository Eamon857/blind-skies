import {types,coord,shape,zone,placements,randomFleet,validFleet,create,view,resolve,validate,canGuard} from './engine.mjs'
import {chooseGuard,choosePlan,chooseCasual} from './bot.mjs'

const root = document.querySelector('#app'), dialog = document.querySelector('#dialog')
const names={S:'侦察机',F:'战斗机',B:'轰炸机'}, powers={S:'信号识别',F:'空域护航',B:'分路轰炸'}
const modes={classic:['经典模式','纯粹的纸笔对决，自选炮数与顺序','grid'],mind:['心战模式','冒险扫射、双向雷达，识破伪装','radar'],tactical:['战术模式','加入三种机型能力，击落即失效','jet']}
const actions={normal:'炮击', sweep:'冒险扫射', radar:'双向雷达',identify:'信号识别',split:'分路轰炸',guard:'护航反击',pass:'待命'}
const images={S:'./assets/S.webp',F:'./assets/F.webp',B:'./assets/B.webp'}
const codes={S:'R–05',F:'F–06',B:'B–10'}
const craft=(t,turn=0)=>`<img class="profile model-${t}" src="${images[t]}${online?'?v=2':''}" draggable="false" alt="${names[t]}" style="--rot:${turn*90}deg">`
const paths={
 jet:'M12 2c-1 0-1.5 1.5-1.5 3v4L2 14v2l8.5-2.5V19l-3 2v1l4.5-1 4.5 1v-1l-3-2v-5.5L22 16v-2l-8.5-5V5c0-1.5-.5-3-1.5-3Z',
 radar:'M18 4a10 10 0 1 0 3 4M14 7a5.5 5.5 0 1 0 3.5 5M12 12l9-9M12 12h.1',
 grid:'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18',
 help:'M4 4q5-2 8 1 3-3 8-1v16q-5-2-8 1-3-3-8-1zM12 5v16',
 sound:'M3 9h4l5-5v16l-5-5H3zM15 8q4 4 0 8M18 4q7 8 0 16',
 mute:'M3 9h4l5-5v16l-5-5H3zM16 9l6 6m-6 0 6-6',
 arrow:'M3 12h17m-7-7 7 7-7 7',back:'M21 12H4m7-7-7 7 7 7',close:'M5 5l14 14M5 19 19 5',ok:'m4 12 5 5L20 6',
 rotate:'M20 10a8 8 0 1 0 -1 7 M20 4v6h-6',shuffle:'M3 6h2c6 0 8 12 13 12h3l-3-3m3 3-3 3M3 18h2q2 0 4-3M14 9q2-3 4-3h3l-3-3m3 3-3 3',
 target:'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 1v6m0 10v6M1 12h6m10 0h6M12 12h.1',
 pen:'M4 16 17 3l4 4L8 20l-5 1ZM14 6l4 4',clear:'M4 7h16M9 4h6M6 7l1 14h10l1-14m-8 4v6m4-6v6',
 shield:'M12 2 3 6v5q1 7 9 11 8-4 9-11V6ZM8 12l3 3 5-6',log:'M4 4h16v16H4ZM8 9h8m-8 5h6',
 copy:'M9 9h12v12H9zM5 15H3V3h12v2'
}
const icon=(k,d=19)=>`<svg aria-hidden="true" width="${d}" height="${d}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg>`
const btn=(action,label,cls='',disabled=false,title='')=>`<button type="button" data-do="${action}" class="${cls}" ${disabled?'disabled':''} ${title?'aria-label="'+title+'" title="'+title+'"':''}>${label}</button>`
const pad=n=>String(n).padStart(2,'0')
const online=/^https?:$/.test(location.protocol) && !window.OFFLINE
const all=Array.from({length:81},(_,i)=>i), templates=types.flatMap(placements)
const $=s=>document.querySelector(s)
let stage='home',play='solo',config={mode:'mind',speed:3,alternate:false},joinCode='',seat=0
let game, V, pending, fleets, plans, guards, notes, fleet, tcp=null, busy=false, pollController=null, disconnected=false, epoch=0
let selected,rot, technique, shots, identity, radar, mark, cover, myGuard, replay, lastShown='', animate=false
let sound=true, audioCtx, toastTimer
function toast(message){
 const el=$('#toast'); el.textContent=message;el.classList.add('live')
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('live'),2700)
}
function beep(hz=470,d=.05){
 if(!sound || !window.AudioContext)return
 try{
  audioCtx??=new AudioContext()
  const o=audioCtx.createOscillator(),g=audioCtx.createGain(),t=audioCtx.currentTime
  o.type='triangle';o.frequency.value=hz;g.gain.setValueAtTime(.08,t)
  g.gain.exponentialRampToValueAtTime(.0001,t+d);o.connect(g);g.connect(audioCtx.destination);o.start(t);o.stop(t+d)
 }catch{}
}
function showPopup(title,body){
 dialog.innerHTML=`<div class="popHead"><h2>${title}</h2>${btn('close',icon('close'),'ico',false,'关闭')}</div>${body}`
 if(!dialog.open)dialog.showModal()
 dialog.scrollTop=0
}
function mini(t,r=0){
 const p=shape(t,r), w=1+Math.max(...p.map(a=>a[0])),h=1+Math.max(...p.map(a=>a[1]))
 return `<svg class="mini ${t}" viewBox="0 0 52 48" fill="currentColor" aria-hidden="true">${p.map(([x,y])=>`<rect x="${26+(x-w/2)*10}" y="${24+(y-h/2)*10}" width="9" height="9" rx="1.6"/>`).join('')}</svg>`
}
function hangar(t='F',angle=0){
 const stories={
  S:'十字形的侦察机可以藏进另两架飞机的轮廓。试试让机翼与战斗机的机头连成一线。',
  F:'十字的一端多出一格机身。对手打完五格却没收到击落消息时，就得重新判断方向。',
  B:'两翼展开足有五格，尾翼却只有三格。把另一架飞机紧贴尾翼，能骗对手追打一条假主翼。'
 }
 const tactics={S:'比较两个已命中的位置，确认是否属于同一架飞机。',F:'提前公开一片 3 × 3 空域。对方打进来，你就有一发反击炮。',B:'分两路打出 3 发和 2 发。一路落空，另一路照常执行。'}
 showPopup('机库',`<section class="hangar"><div class="hangarTop"><div class="displayJet">${craft(t,angle)}</div>
 <div class="sideSpec"><em>${codes[t]}</em><h2>${names[t]}</h2><div class="footprint">${mini(t,angle)}<b>${shape(t).length} 格</b></div>
 ${btn('look:'+t+((angle+1)%4),icon('rotate',16)+' 转向','small')}</div></div>
 <p>${stories[t]}</p><p><b>战术专属 · ${powers[t]}</b><br>${tactics[t]}</p>
 ${segment('look',names,t)}</section>`)
}
function rules(){
 showPopup('飞行手册',`<div class="prose"><h3>01　秘密布阵</h3><p>每人一块 9 × 9 棋盘，三架飞机共 21 格。允许旋转和紧贴，不能重叠或越界。锁定后不能移动。每格都要打中，才能击落一架。击落只公布机型，先全歼者获胜，同轮全歼为平局。</p>
 <div class="samples">${types.map(t=>`<div>${mini(t)}<b>${names[t]} · ${shape(t).length} 格</b></div>`).join('')}</div>
 <h3>02　经典模式</h3><p>点选敌方棋盘上的未知格，再点一次可以撤销。先选完本轮全部坐标，再揭晓结果。可选 1、3、5 发，支持同时或轮流行动。标记笔只给自己看，不影响攻击。机型图上的着色格是实际边界，飞机图像用于认出机型。四个角都放不下机体，别浪费炮弹。</p>
 <h3>03　心战模式</h3><p>双方同时行动。每回合从下列行动中选一个。</p><p><b>炮击</b>　任选 3 格，无论命中与否都发射。</p><p><b>冒险扫射</b>　按顺序选 5 个未知格，必须能套进同一种机型的一个轮廓。首次打空就停止，后续未射格仍然未知。浅蓝提示仅表示几何上可选。</p><p><b>双向雷达</b>　每人每局两次。选择 3 × 3 中心，另打两炮。结算时双方都看到各自相同区域内的飞机总格数，包含已命中格。</p>
 <h3>04　战术模式</h3><p>保留心战规则。也可改用一个机型技能，三架共享冷却。使用后休息三个完整回合。飞机只剩一格也能用，本轮被击落不撤销已下达指令。</p>
 <p><b>侦察机 · 信号识别</b>　选两个旧命中点，结算后得知是否同机。仍打三炮。</p>
 <p><b>战斗机 · 空域护航</b>　选炮前可公开圈定己方 3 × 3 区域，空地也行。三发普通炮后预设一发反击。对方实际落弹进圈，即使落空也触发一次。反击不连锁，没触发也冷却。</p>
 <p><b>轰炸机 · 分路轰炸</b>　五发分为 3 + 2，各自匹配一个机型轮廓。每路首次打空独立停火。</p></div>${btn('close','明白了','primary')}`)
}
const segment=(tag,choices,current)=>`<div class="seg">${Object.entries(choices).map(([key,label])=>btn(tag+':'+key,label,key===String(current)?'on':'')).join('')}</div>`
const tag=()=>`${modes[config.mode][0]}　·　${config.alternate?'轮流':'同步'} ${config.speed} 发`
function head(home=false){
 return `<header>${home?`<div class="brand"><i>${icon('jet',23)}</i>BLIND SKIES</div>`:`<div class="top">${btn('exit',icon('back'),'ico',false,'返回大厅')}<b>盲空</b><span>${tag()}</span></div>`}
 <div class="top">${btn('sound',icon(sound?'sound':'mute'),'ico',false,sound?'关闭音效':'打开音效')}${btn('rules',icon('help')+' 玩法','help')}</div></header>`
}
function lobby(){
 const classic=config.mode==='classic',net=play==='net'
 const invited=net&&!!invitationCode()
 return head(true)+`<section class="home"><div class="poster"><div class="art"></div>
 <div class="title"><h1>盲空<span></span></h1><div class="sub">双人空战推理棋</div></div>
 <div class="hangarbar">${types.map(t=>btn('look:'+t,craft(t)+`<span><b>${names[t]}</b><small>${shape(t).length} 格</small></span>`,'roster',false,'查看'+names[t])).join('')}</div></div>
 <div class="panel setup"><h2>${invited?'好友邀请':'准备出击'}<i class="stripes"></i></h2>
 ${segment('play',{solo:'人机练习',local:'同屏双人',...(online?{net:'好友房'}:{})},play)}
 ${play==='solo'?`<div class="level">电脑难度 ${segment('level',{casual:'普通',pro:'高手'},difficulty)}</div>`:''}
 ${net?`<form id="join"><input autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go" maxlength="6" aria-label="房间号" placeholder="输入 6 位房间号" value="${joinCode}"><span>${btn('join','加入房间',invited?'small primary':'small')}</span></form>`:''}
 <div class="label">${net?'创建房间 · ':''}游戏模式</div>
 <div class="modes">${Object.entries(modes).map(([m,[title,desc,i]])=>btn('mode:'+m,`<span class="modepic">${icon(i,25)}</span><span><b>${title}</b><small>${desc}</small></span><i></i>`,m===config.mode?'picked':'')).join('')}</div>
 ${classic?`<div class="row options"><b>每回合</b>${segment('speed',{1:'1 发',3:'3 发',5:'5 发'},config.speed)}</div><div class="row options"><b>行动</b>${segment('order',{sync:'同时',turn:'轮流'},config.alternate?'turn':'sync')}</div>`:`<div class="parameters"><span>9 × 9 棋盘</span><span>3 架飞机</span><span>同步 3 发</span></div>`}
 ${btn('begin',(net?'创建好友房':'开始布阵')+icon('arrow',23),invited?'small wide':'primary')}</div></section>`
}


// The two seats never share notes, drafts or a visible screen between turns.
let showImpacts=true, drag=null, cancelTap=false
let difficulty='casual', sketch=null, layers=[0,0]
const pilot=(s=seat)=>play==='solo'?(s?'电脑':'我方'):('飞行员 '+(s+1))
const other=()=>pilot(1-seat)
function cleanMatch(){
 fleets=[];plans=[];guards=[null,null];game=V=null;notes=[[{},{}],[{},{}]];layers=[0,0];seat=0
 showImpacts=true;lastShown=''; animate=false;replay=0;pending=null
}
function resetAim(){
 technique=myGuard!=null?'guard':'normal'; shots=[];identity=[];radar=null;mark=false;sketch=null
}
function spawn(){
 stage='place';fleet=randomFleet();selected=null;rot=0;cover=null
}
function hand(next,fn){
 stage='pass';seat=next;V=null;pending=fn;$('#toast').classList.remove('live');render(true)
}
function startLocal(){
 cleanMatch(); spawn(); render(true)
}
function commitFleet(){
 if(!validFleet(fleet))return toast('请先放好全部飞机')
 if(tcp)return request('place',{fleet})
 fleets[seat]=fleet
 if(play==='local' && seat===0)return hand(1,spawn)
 if(play==='solo')fleets[1]=randomFleet()
 game=create(config,fleets)
 beginRound()
}
function moveTo(s,phase,pass=false){
 function arrive(){
  seat=s;stage=phase;V=view(game,s);myGuard=guards[s];V.guard=stage==='plan'?guards[1-s]:null
  resetAim();cover=null;enterReport()
 }
 if(pass)return hand(s,arrive)
 arrive();render(true)
}
function beginRound(){
 plans=[null,null];guards=[null,null]
 if(game.winner!==null){replay=game.round-1;return moveTo(0,'end')}
 if(play==='solo'){
  const botV=view(game,1)
  guards[1]=chooseGuard(botV)
  if(!view(game,0).turn)return afterPlan(0,null)
  return moveTo(0,canGuard(view(game,0))?'declare':'plan')
 }
 if(config.alternate)return moveTo((game.round-1)%2,'plan',true)
 const first=[0,1].find(s=>canGuard(view(game,s)))
 moveTo(first??0,first==null?'plan':'declare',true)
}
function declare(c){
 if(c!==null&&!zone(c).length)return toast('请在己方棋盘选一个 3 × 3 中心')
 if(tcp)return request('declare',{guard:c})
 guards[seat]=c
 if(play==='local'&&seat===0&&canGuard(view(game,1)))return moveTo(1,'declare',true)
 moveTo(0,'plan',seat!==0)
}
function afterPlan(s,p){
 plans[s]=p
 if(play==='local'&&s===0&&!config.alternate)return moveTo(1,'plan',true)
 if(play==='solo'){
  const botV=view(game,1); botV.guard=guards[0]
  plans[1]=(difficulty==='casual'?chooseCasual:choosePlan)(botV,Math.random,guards[1])
 }
 game=resolve(game,plans)
 beginRound()
}
function enterReport(){
 if(!V?.history.length)return
 const key=seat+'-'+V.round
 animate=key!==lastShown;lastShown=key
 if(animate){beep(V.history.at(-1).me.hits.length?760:170,.14)}
}
function invitationCode(){
 return online&&/^#[A-Za-z0-9]{6}$/.test(location.hash)?location.hash.slice(1).toUpperCase():''
}
function roomHash(room=''){
 const hash=room?'#'+room:''
 if(!online||location.hash===hash)return
 try{history.replaceState(history.state,'',location.pathname+location.search+hash)}catch{}
}
function revealJoin(){
 requestAnimationFrame(()=>{
  const form=$('#join')
  if(!form)return
  const {top,bottom}=form.getBoundingClientRect()
  if(top<8||bottom>innerHeight-16)form.scrollIntoView({block:'center'})
 })
}
function goHome(){
 epoch++;busy=false;tcp=null;disconnected=false;joinCode='';cleanMatch();stage='home'
 pollController?.abort();pollController=null
 try{sessionStorage.removeItem('bs-seat')}catch{}
 roomHash()
 if(dialog.open)dialog.close()
 render(true)
}
function networkUpdate(s){
 if(tcp?.version>s.version)return
 const restart=!tcp?.version||s.match!==tcp.match
 if(!restart&&s.version===tcp.version&&s.online.join()===tcp.online.join()&&!disconnected)return
 if(restart)cleanMatch()
 disconnected=false;tcp=s;play='net';config=s.config;seat=s.seat
 roomHash(s.room)
 try{sessionStorage.setItem('bs-seat',JSON.stringify({room:s.room,token:s.token}))}catch{}
 const old=stage,prev=V;V=s.view;myGuard=s.myGuard
 if(!V){
  if(!s.placed[seat]){
   if(restart||old!=='place')spawn()
  }else stage='wait'
 }else if(V.winner!==null){
  stage='end'
  if(old!=='end')replay=V.history.length
 }else if(s.phase==='declare'){
  stage=s.declared[seat]?'wait':'declare'
  if(stage==='declare'&&!canGuard(V)){
   stage='wait'
   setTimeout(()=>{if(tcp===s)request('declare',{guard:null})},0)
  }
 }else stage=s.submitted[seat]||!V.turn?'wait':'plan'
 if(prev?.round!==V?.round||old!==stage){
  cover=null;resetAim()
  if(V&&stage!=='wait')enterReport()
 }
 render(old!==stage)
}
async function request(action,extra={}){
 const poll=action==='poll',current=epoch
 if(busy||poll&&pollController)return
 const controller=new AbortController()
 const timer=setTimeout(()=>controller.abort(),10000)
 if(poll)pollController=controller;else busy=true
 try{
  const payload=tcp?{room:tcp.room,token:tcp.token}:{}
  if(tcp&&!poll&&action!=='leave')payload.match=tcp.match
  if(action==='plan'||action==='declare')payload.round=V.round
  const res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...payload,...extra}),signal:controller.signal})
  const s=await res.json()
  if(current!==epoch)return
  if(!res.ok){
   if(s.code==='gone'||action==='leave')goHome()
   toast(s.error||'请求失败');return
  }
  if(action==='leave')return goHome()
  networkUpdate(s)
 }catch{
  if(current!==epoch)return
  if(action==='leave')goHome()
  if(!poll||!disconnected)toast(tcp?'连接中断，正在自动重连':'无法连接房间服务')
  if(tcp)disconnected=true
 }finally{
  clearTimeout(timer)
  if(current===epoch){if(poll)pollController=null;else busy=false}
 }
}
if(online)setInterval(()=>{if(tcp)request('poll')},1100)
function roomLabel(){
 return tcp?`<div class="room">${btn('copy',icon('copy',15)+' 房间 '+tcp.room,'small')}${tcp.names[1]?(tcp.online[1-seat]?'对手在线':'等待对手重连'):'等待好友加入'}</div>`:''
}
function overlay(t,r,i){
 // Position the intersection of the fuselage and main wing under the pointer.
 const p=shape(t,r), [cx,cy]=p.find(([x,y])=>[[1,0],[-1,0],[0,1],[0,-1]].every(([a,b])=>p.some(([u,v])=>x+a===u&&y+b===v)))
 const x=i%9-cx,y=Math.floor(i/9)-cy
 if(p.some(([a,b])=>x+a<0||x+a>8||y+b<0||y+b>8))return []
 return p.map(([a,b])=>x+a+9*(y+b))
}
function canPlace(ids){return ids.length&&types.every(t=>t===selected||!ids.some(i=>fleet[t]?.includes(i)))}
function heading(t,cells){
 const x0=Math.min(...cells.map(i=>i%9)),y0=Math.min(...cells.map(i=>Math.floor(i/9)))
 return [0,1,2,3].find(r=>shape(t,r).every(([x,y])=>cells.includes(x+x0+(y+y0)*9)))??0
}
function airframe(t,cells,down=false){
 const x=cells.map(i=>i%9),y=cells.map(i=>Math.floor(i/9)),left=Math.min(...x),top=Math.min(...y)
 const w=Math.max(...x)-left+1,h=Math.max(...y)-top+1
 const r=heading(t,cells)
 return `<div class="airframe ${t} ${down?'down':''}" style="grid-area:${top+2}/${left+2}/span ${h}/span ${w};--w:${r%2?h/w:1};--h:${r%2?w/h:1}" aria-hidden="true">${craft(t,r)}</div>`
}
function rotateInPlace(){
 if(!selected||selected==='S')return
 const t=selected, placed=fleet[t]
 rot=(rot+1)%4
 if(!placed)return
 const anchor=placed.find(i=>[1,-1,9,-9].every(delta=>placed.includes(i+delta)))
 const next=overlay(t,rot,anchor)
 if(canPlace(next))fleet[t]=next
 else toast('原位转不开，请另选新中心')
}
function placement(i){
 if(!selected){
  selected=types.find(t=>fleet[t]?.includes(i))
  if(!selected)return toast('先选择要移动的机型')
  const cells=fleet[selected]
  rot=heading(selected,cells)
 }else{
  const cells=overlay(selected,rot,i)
  if(!canPlace(cells))return toast(cells.length?'不能与其他飞机重叠':'机身超出边界，请往里移')
  fleet[selected]=cells;selected=types.find(t=>!fleet[t])||null;rot=0
 }
 render()
}
function placementUI(){
 return `<section class="desk deploy"><div class="paper"><div class="row"><h2>秘密布阵</h2><span class="eyebrow">${pilot()}　${Object.keys(fleet).length} / 3</span></div>
 ${board('place',fleet,[],[])}
 <div class="caption">${selected?'以主翼交点为中心，点棋盘放置'+names[selected]:'可拖动机身，或先选机型再点棋盘放置'}</div></div>
 <div class="panel fleet"><h2>我的机队<i class="stripes"></i></h2>
 ${types.map(t=>btn('pick:'+t,craft(t,t===selected?rot:fleet[t]?heading(t,fleet[t]):0)+`<span><b>${names[t]}<em>${shape(t).length} 格</em></b><small>${config.mode==='tactical'?powers[t]:({S:'十字形，容易藏匿',F:'机身修长，可四向旋转',B:'宽机翼，适合制造伪装'}[t])}</small></span>${mini(t,t===selected?rot:fleet[t]?heading(t,fleet[t]):0)}<i>${fleet[t]?icon('ok',16):''}</i>`,t===selected?'air chosen':'air')).join('')}
 <div class="toolbar">${btn('rotate',icon('rotate')+' 旋转','small',!selected||selected==='S')}${btn('shuffle',icon('shuffle')+' 随机','small')}${btn('clear',icon('clear')+' 清空','small')}</div>
 <p class="tip">着色格是实际机体范围。锁定后不能移动，全部格子被命中才会击落。</p>
 ${btn('lock','锁定布阵 '+icon('arrow',21),'primary',!validFleet(fleet))}</div></section>`
}
function candidates(){
 if(!['sweep','split'].includes(technique))return null
 const line=technique==='split'&&shots.length>=3?shots.slice(3):shots
 const limit=technique==='sweep'?5:shots.length>=3?2:3
 const out=new Set()
 if(line.length===limit)return out
 for(const p of templates){
  if(!line.every(x=>p.includes(x)))continue
  if(p.filter(c=>!V.shots.includes(c)&&!shots.includes(c)).length<limit-line.length)continue
  for(const i of p)out.add(i)
 }
 return out
}
function board(key,planes,attempts,hit,latest=[]){
 const attack=key==='attack', own=key==='own'
 const aim=attack&&stage==='plan', def=own&&stage==='declare'
 const opts=aim?candidates():null
 const ring=attack?V.guard:own?(def?cover:myGuard):null
 const area=zone(ring),scan=aim?zone(radar):[]
 let html='<i></i>'+[...'ABCDEFGHI'].map(l=>'<i>'+l+'</i>').join('')
 for(const i of all){
  if(i%9===0)html+='<i>'+(1+Math.floor(i/9))+'</i>'
  const t=planes&&types.find(t=>planes[t]?.includes(i))
  const struck=hit.includes(i), tried=attempts.includes(i), target=aim?shots.indexOf(i):-1
  let cl='cell',label=coord(i),value=''
  if(t){cl+=' plane '+t;label+=names[t];if(t===selected&&stage==='place')cl+=' current'}
  if(tried){cl+=struck?' hit':' miss';label+=struck?'命中':'未命中'}
  if(area.includes(i)){cl+=' zone';label+='护航区'}
  if(scan.includes(i))cl+=' scan'
  if(ring===i||aim&&radar===i)cl+=' center'
  if(aim&&identity.includes(i))cl+=' linked'
  if(aim&&opts?.has(i)&&!tried)cl+=' available'
  if(attack&&notes[seat][layers[seat]][i]&&!tried)cl+=' note'+notes[seat][layers[seat]][i]
  if(attack&&notes[seat][layers[seat]].ghost?.includes(i)&&!tried)cl+=' ghost'
  if(target>=0){cl+=' aim';value=technique==='guard'&&target===3?'反':technique==='split'?(target>2?'B'+(target-2):'A'+(target+1)):target+1}
  const j=latest.indexOf(i)
  if(j>=0){
   cl+=' recent'+(animate?' reveal':'')
   if(animate)value='<span aria-hidden="true" class="impact"></span>'
  }
  const active=aim||def||key==='place',tag=active?'button':'span'
  html+=`<${tag} class="${cl}" data-cell="${i}" aria-label="${label}" ${j>=0?'style="--delay:'+j*115+'ms"':''}>${value}</${tag}>`
 }
 if(planes)for(const t of types)if(planes[t])html+=airframe(t,planes[t],planes[t].every(i=>hit.includes(i)))
 return `<div class="board ${key}" data-board="${key}">${html}</div>`
}
function draft(){
 const plan={kind:['split','sweep'].includes(technique)?technique:'normal',shots:shots.slice()}
 if(technique==='guard'){plan.guard=myGuard;plan.counter=plan.shots.pop()}
 if(technique==='radar')plan.radar=radar
 if(technique==='identify')plan.identify=identity
 return plan
}
function needed(){
 if(['split','sweep'].includes(technique))return 5
 return Math.min(config.speed,81-V.shots.length)+(technique==='guard'?1:technique==='radar'?-1:0)
}
function chooseCell(i,key){
 if(stage==='place'&&key==='place')return placement(i)
 if(stage==='declare'&&key==='own'){
  if(!zone(i).length)return toast('请选择 B2 到 H8 范围内的中心')
  cover=cover===i?null:i;render();return
 }
 if(stage!=='plan'||key!=='attack')return
 if(sketch){
  const cells=overlay(sketch,rot,i);if(!cells.length)return toast('轮廓超出棋盘')
  notes[seat][layers[seat]].ghost=cells;sketch=null;mark=false
 }else if(mark){
  if(!V.shots.includes(i))notes[seat][layers[seat]][i]=((notes[seat][layers[seat]][i]||0)+1)%3
 }else if(technique==='identify'&&V.hits.includes(i)){
  if(identity.includes(i))identity=identity.filter(x=>x!==i)
  else if(identity.length<2)identity.push(i)
  else return toast('请先取消一个识别坐标')
 }else if(technique==='radar'&&radar===null){
  if(!zone(i).length)return toast('雷达中心要离边缘至少一格')
  radar=i
 }else if(shots.includes(i))shots=shots.filter(n=>n!==i)
 else{
  if(V.shots.includes(i))return toast('这里已经打过了')
  if(shots.length>=needed())return toast('已选满。再点一次数字可以撤销')
  if(candidates()?.has(i)===false)return toast('请选择同一轮廓内的浅蓝格')
  shots.push(i)
 }
 render()
}


const countHit=(own,incoming)=>incoming.filter(i=>types.some(t=>own[t].includes(i)))
function line(o,who='我',mine=true){
 if(o.kind==='pass')return ''
 const main=o.shots.map(i=>`<b class="${o.hits.includes(i)?'red':''}">${coord(i)}${o.hits.includes(i)?'×':'·'}</b>`).join(' ')
 const info=[]
 if(o.kills.length)info.push('击落'+o.kills.map(t=>names[t]).join('、'))
 if(o.radar)info.push(`雷达 ${coord(o.radar.center)} 附近　我 ${mine?o.radar.own:o.radar.enemy} 格 / 敌 ${mine?o.radar.enemy:o.radar.own} 格`)
 if(o.identify)info.push(o.identify.cells.map(coord).join('、')+(o.identify.same?' 属于同一架':' 来自不同飞机'))
 if(o.guard!=null)info.push('护航 '+coord(o.guard)+(o.counter!=null?' 反击 '+coord(o.counter):' 未触发'))
 if(['sweep','split'].includes(o.kind)&&o.shots.length<5)info.push('取消 '+(5-o.shots.length)+' 发')
 return `<div class="rec"><span>${who} · ${actions[o.kind]}</span> ${main}${info.length?'<strong>'+info.join('　')+'</strong>':''}</div>`
}
function report(r){
 return r?`<div class="report">${line(r.me)}${line(r.them,'敌',false)}</div>`:''
}
function summary(){
 const prev=V.history.at(-1)
 if(!prev)return ''
 const a=prev.me,b=prev.them,parts=[]
 if(a.kind!=='pass')parts.push('我方命中 '+a.hits.length+'/'+a.shots.length)
 if(b.kind!=='pass')parts.push('敌方命中 '+b.hits.length+'/'+b.shots.length)
 if(a.kills.length)parts.push('击落'+a.kills.map(t=>names[t]).join('、'))
 if(b.kills.length)parts.push('损失'+b.kills.map(t=>names[t]).join('、'))
 if(a.identify)parts.push(a.identify.cells.map(coord).join(' 与 ')+(a.identify.same?' 同机':' 不同机'))
 if(a.radar)parts.push(coord(a.radar.center)+' 雷达 · 敌 '+a.radar.enemy+' 格 / 我 '+a.radar.own+' 格')
 if(b.radar)parts.push('对方扫描 '+coord(b.radar.center)+' · 敌 '+b.radar.own+' 格 / 我 '+b.radar.enemy+' 格')
 if(a.counter!=null)parts.push('已反击 '+coord(a.counter))
 return '<div class="debrief" role="status">'+parts.join('　')+'</div>'
}
function bar(){
 return `<div class="row round"><b>第 ${pad(V.round)} 回合</b><span>${pilot()}下令</span>${config.mode==='tactical'?'<span>指挥冷却　我 '+V.cooldown+' / 敌 '+V.enemyCooldown+'</span>':''}
 ${btn('history',icon('log',16)+' 战报','small',!V.history.length)}</div>${summary()}`
}
function defense(){
 const incomingHits=countHit(V.own,V.incoming)
 return `<div class="defense"><div class="row"><h3>我方空域</h3><b>余 ${21-incomingHits.length} 格</b></div>
 ${board('own',V.own,V.incoming,incomingHits,V.history.at(-1)?.them.shots)}
 <div class="squad">${types.map(t=>btn('look:'+t,craft(t)+names[t]+'<b>'+V.own[t].filter(i=>!V.incoming.includes(i)).length+'</b>',V.lost.includes(t)?'lost':'')).join('')}</div></div>`
}
function declareUI(){
 return bar()+`<section class="desk deploy"><div class="paper">${defense()}</div>
 <div class="panel fleet escort"><div class="row"><h2>空域护航</h2>${craft('F')}</div>
 <p class="tip">在己方棋盘点选 3 × 3 的中心，向对手公开这片空域。可以圈住空地。</p><p class="tip">若对方炮弹落入圈内，你预设的反击炮会额外发射一次。使用后所有机型技能冷却 3 回合。</p>
 ${report(V.history.at(-1))}
 ${btn('declare',cover==null?'选择护航区域':('护航 '+coord(cover)+' 周围'),'primary',cover==null)}
 ${btn('skip','本轮不护航，进入瞄准 '+icon('arrow',17),'small wide')}</div></section>`
}
function controls(){
 const skill=technique==='guard',special=config.mode!=='classic',tactical=config.mode==='tactical'
 let max=needed(),error=validate(V,draft())
 const remaining=81-V.shots.length
 const option=(id,ico,fail='',n='')=>btn('action:'+id,icon(ico,17)+actions[id]+n,'act '+(technique===id?'on':''),!!fail,fail?actions[id]+' · '+fail:'')
 const hint=mark?sketch?'以主翼交点为中心，点一格套上轮廓。':'A、B 可分别记两套猜想。点格标记或排除。':({
  normal:'点敌方未知格，再点一次撤销。',
  guard:'头三发照常打，第 4 格是备用反击炮。',
  radar:radar==null?'先点雷达中心，覆盖完整 3 × 3。':'扫描 '+coord(radar)+' 周围，再选择炮击点。',
  identify:'点两个旧命中点辨别是否同机，再选三发炮击。',
  sweep:'顺序点选一个轮廓内的五格，首空即停。',
  split:'先选 A 线三格，再选 B 线两格。分路停火。'
 })[technique]
 const cooldown=t=>V.lost.includes(t)?'已击落':V.cooldown?'冷却 '+V.cooldown+' 轮':''
 return `<div class="orders">
 ${V.guard!=null?'<div class="alert">敌方护航 '+coord(V.guard)+' 周围，打进黄区会触发反击。</div>':''}
 ${!skill&&special?`<div class="acts">${option('normal','target')}${option('sweep','jet',remaining<5?'未知格不足':'')}${option('radar','radar',V.radars?'':'已用尽',' '+V.radars)}
 ${tactical?option('identify','grid',cooldown('S')||(V.hits.length<2?'需两个命中点':''))+option('split','jet',cooldown('B')||(remaining<5?'未知格不足':'')):''}</div>`:''}
 ${skill?'<div class="alert">我方护航 '+coord(myGuard)+' 周围</div>':''}
 <div class="caption">${hint}</div>
 ${mark?`<div class="tools">${segment('layer',{0:'A',1:'B'},layers[seat])}${types.map(t=>btn('sketch:'+t,mini(t),'small '+(sketch===t?'on':''),false,'套用'+names[t])).join('')}${btn('rotGhost',icon('rotate',16)+' '+rot*90+'°','small',!sketch)}${btn('erase','清空','small')}</div>`:''}
 ${technique==='identify'?'<div class="caption">辨识　'+(identity.map(coord).join('、')||'未选择')+'</div>':''}
 <div class="salvo"><div class="row"><b>${actions[technique]}　${shots.length} / ${max}</b>${btn('undo','重选','link')}</div>
 <div class="slots">${Array.from({length:max},(_,i)=>`<span class="${shots[i]!=null?'filled':''}">${shots[i]==null?(skill&&i===3?'反':technique==='split'?i<3?'A':'B':'·'):coord(shots[i])}</span>`).join('')}</div></div>
 ${btn(mark?'mark':'fire',mark?'完成标记':icon('target',21)+' 确认开火','primary',!mark&&!!error)}
 ${!mark&&shots.length===max&&error?'<small>'+error+'</small>':''}</div>`
}
function battleUI(){
 return bar()+`<section class="desk combat"><div class="paper target"><div class="row"><h2>敌方空域</h2><span>命中 ${V.hits.length} / 21</span>${btn('mark',icon('pen',16)+(mark?' 退出标记':' 标记'),'small '+(mark?'on':''))}</div>
 ${board('attack',null,V.shots,V.hits,V.history.at(-1)?.me.shots)}
 <div class="legend"><b class="red">×</b> 命中　<b>●</b> 打空 <span>${V.kills.length?'已击落 '+V.kills.map(t=>names[t]).join('、'):'暂无击落'}</span></div></div>
 <div class="panel command">${controls()}${defense()}</div></section>
 ${report(V.history.at(-1))}`
}
function accuracy(o){
 return o.length?Math.round(o.filter(Boolean).length*100/o.length)+'%':'—'
}
function endUI(){
 const v=V,rounds=v.history.length, records=v.history.slice(0,replay),r=records.at(-1)
 function map(title,key,planes){
  const s=records.flatMap(row=>row[key].shots),h=records.flatMap(row=>row[key].hits)
  return `<div class="paper"><div class="row"><h3>${title}</h3><b>已中 ${h.length} / 21</b></div>${board('review',planes,showImpacts?s:[],showImpacts?h:[],showImpacts?r?.[key].shots:[])}</div>`
 }
 const winner=V.winner==='draw'?'同归于尽 · 平局':play==='solo'?(V.winner===0?'全机击落 · 胜利':'机队全灭 · 败北'):(pilot(V.winner)+' 获胜')
 return `<section class="finish"><div class="row"><h2>${winner}</h2>${btn('again',tcp?.rematch[seat]?'等待对方同意':'再来一局 '+icon('rotate'),'primary',!!tcp?.rematch[seat])}</div>
 <div class="reviewTools"><span>第 ${replay} 轮 · ${replay?'弹着记录':'初始布阵'}</span>${btn('impacts',icon(showImpacts?'jet':'target',16)+(showImpacts?' 只看布阵':' 显示弹痕'),'small')}</div>
 <div class="desk">${map(other(),'me',v.enemy)}${map(pilot(),'them',v.own)}</div>
 <div class="row film">${btn('prev',icon('back'),'ico',!replay,'上一回合')}<input aria-label="回放回合" type="range" min="0" max="${rounds}" value="${replay}"><b>复盘 ${replay} / ${rounds}</b>${btn('next',icon('arrow'),'ico',replay===rounds,'下一回合')}</div>${report(r)}<div class="summaryStats"><span>${rounds} 回合</span>${['me','them'].map((key,id)=>{const all=v.history.flatMap(row=>row[key].shots.map(i=>row[key].hits.includes(i)));return '<span>'+ (id?other():pilot())+'命中率 '+accuracy(all)+'</span>'}).join('')}</div>${btn('home','返回大厅','small wide')}</section>`
}
function middle(){
 if(stage==='pass')return `<div class="panel centerbox">${icon('shield',54)}<h2>请交给${pilot()}</h2><p>请上一位玩家移开视线</p>${btn('ready','我已接手 '+icon('arrow'),'primary')}</div>`
 return `<div class="panel centerbox">${icon('radar',54)}<h2>${V?'等待对手行动':'已锁定布阵'}</h2><p>${tcp?.names[1]?'对手准备好后自动继续。':'把邀请链接发给好友，等对方加入房间。'}</p>
 ${tcp?btn('copy','复制邀请链接 '+icon('copy'),'small wide'):''}${V?report(V.history.at(-1)):''}</div>`
}
function render(reset=false){
 const y=window.scrollY
 document.body.className=stage==='home'?'lobby':'playing '+stage
 if(stage==='restore'){
  root.innerHTML=`<section class="panel centerbox">${icon('radar',54)}<h2 role="status">正在回到房间 ${tcp.room}</h2><p>连接中断后会自动重试。放弃回座会清除本机的座位记录。</p>${btn('cancelRestore','放弃回座，返回大厅','small wide')}</section>`
  return
 }
 root.innerHTML=stage==='home'?lobby():head()+roomLabel()+(stage==='place'?placementUI():stage==='declare'?declareUI():stage==='plan'?battleUI():stage==='end'?endUI():middle())
 animate=false
 if(reset||window.scrollY!==y)window.scrollTo(0,reset?0:y)
}
function manualInvite(link){
 showPopup('邀请好友','<p>复制链接发给好友。对方打开链接后，点「加入房间」即可。</p><div><input class="wide" readonly aria-label="邀请链接"></div>')
 const field=dialog.querySelector('input')
 field.value=link
 field.select()
}
function roomInvite(){
 const url=new URL(location.pathname,location.origin);url.hash=tcp.room
 if(['localhost','127.0.0.1','[::1]'].includes(url.hostname)){
  return showPopup('同网邀请', '<p>房间号 <b>'+tcp.room+'</b></p><p>当前是本机地址。请从启动服务时显示的同网地址进入大厅，选择好友房，输入房间号。以同网地址进入的玩家可直接复制邀请链接。</p>'+btn('close','知道了','small wide'))
 }
 const link=url.href
 if(navigator.clipboard?.writeText)navigator.clipboard.writeText(link).then(()=>toast('邀请链接已复制')).catch(()=>manualInvite(link))
 else manualInvite(link)
}
function doAction(input){
 const [key,value]=input.split(':')
 switch(key){
  case 'look':return hangar(value[0],Number(value[1]||0))
  case 'layer':layers[seat]=+value;sketch=null;break
  case 'rules':return rules()
  case 'close':return dialog.close()
  case 'history':return showPopup('逐轮战报',V.history.slice().reverse().map(r=>'<h3>第 '+r.round+' 轮</h3>'+report(r)).join(''))
  case 'sound':sound=!sound;break
  case 'exit':return showPopup('返回大厅？',`<p>${tcp?'离开会结束双方的好友房。':'当前对局进度将丢失。'}</p><div class="toolbar">${btn('close','继续对局','small')}${btn('home','确认离开','small red')}</div>`)
  case 'home':if(tcp)return request('leave');return goHome()
  case 'cancelRestore':return goHome()
  case 'play':play=value;break
  case 'mode':config={mode:value,alternate:false,speed:3};break
  case 'speed':config.speed=Number(value);break
  case 'level':difficulty=value;break
  case 'order':config.alternate=value==='turn';break
  case 'begin':if(play==='net')return request('create',{config});return startLocal()
  case 'join':if(!/^[A-Z0-9]{6}$/.test(joinCode))return toast('请输入六位房间号');return request('join',{room:joinCode})
  case 'copy':return roomInvite()
  case 'ready':{const fn=pending;pending=null;fn();return render(true)}
  case 'pick':selected=selected===value?null:value;rot=fleet[value]?heading(value,fleet[value]):0;break
  case 'rotate':rotateInPlace();break
  case 'shuffle':spawn();break
  case 'clear':fleet={};selected='B';rot=0;break
  case 'lock':return commitFleet()
  case 'declare':return declare(cover)
  case 'skip':return declare(null)
  case 'mark':mark=!mark;sketch=null;break
  case 'erase':notes[seat][layers[seat]]={};sketch=null;break
  case 'sketch':sketch=sketch===value?null:value;rot=0;break
  case 'rotGhost':rot=(rot+1)%4;break
  case 'action':resetAim();technique=value;break
  case 'undo':shots=[];identity=[];radar=null;break
  case 'fire':{
   const plan=draft(),why=validate(V,plan);if(why)return toast(why)
   beep(148,.16)
   if(tcp)return request('plan',{plan})
   return afterPlan(seat,plan)
  }
  case 'impacts':showImpacts=!showImpacts;break
  case 'prev':replay--;break
  case 'next':replay++;break
  case 'again':if(tcp)return request('rematch');return startLocal()
 }
 render()
}
// Dragging uses the original wing joint as the anchor, including when grabbing a wing tip.
root.addEventListener('pointerdown',e=>{
 cancelTap=false
 if(busy||stage!=='place'||e.button!==0)return
 const square=e.target.closest('.place .plane')
 const card=e.target.closest('.air')
 if(!square&&!card)return
 const i=square?Number(square.dataset.cell):null
 const t=card?card.dataset.do.split(':')[1]:types.find(t=>fleet[t]?.includes(i))
 if(!t)return
 const anchor=fleet[t]?.find(c=>[1,-1,9,-9].every(delta=>fleet[t].includes(c+delta)))
 const dx=square?anchor%9-i%9:0,dy=square?Math.floor(anchor/9)-Math.floor(i/9):0
 drag={id:e.pointerId,t,dx,dy,x:e.clientX,y:e.clientY,active:false,origin:selected,initialRot:rot}
})
function dragging(e){
 if(!drag||e.pointerId!==drag.id||stage!=='place')return
 if(!drag.active){
  if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<7)return
  drag.active=true
  if(selected!==drag.t)rot=fleet[drag.t]?heading(drag.t,fleet[drag.t]):0
  selected=drag.t
 }
 clearPreview()
 const c=document.elementFromPoint(e.clientX,e.clientY)?.closest('.place [data-cell]')
 drag.target=null
 if(!c)return
 const i=+c.dataset.cell,x=i%9+drag.dx,y=Math.floor(i/9)+drag.dy
 const ids=x>=0&&x<9&&y>=0&&y<9?overlay(selected,rot,y*9+x):[]
 const valid=canPlace(ids)
 if(valid)drag.target=y*9+x
 for(const n of (ids.length?ids:[i]))document.querySelector('.place [data-cell="'+n+'"]').classList.add(valid?'preview':'blocked')
}
function releaseDrag(e){
 if(!drag||e.pointerId!==drag.id)return
 const d=drag;drag=null
 if(!d.active||stage!=='place')return
 cancelTap=true
 clearPreview()
 if(e.type==='pointerup'&&d.target!==null){placement(d.target);beep()}
 else{selected=d.origin;rot=d.initialRot;render()}
}
document.addEventListener('pointermove',dragging)
document.addEventListener('pointerup',releaseDrag)
document.addEventListener('pointercancel',releaseDrag)
document.addEventListener('click',e=>{
 if(cancelTap&&e.detail!==0){cancelTap=false;return}
 const b=e.target.closest('button')
 if(!b||b.disabled||busy)return
 beep()
 if(b.dataset.do)doAction(b.dataset.do)
 else if(b.dataset.cell)chooseCell(Number(b.dataset.cell),b.closest('.board').dataset.board)
})
document.addEventListener('input',e=>{
 if(e.target.matches('#join input')){
  joinCode=e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,'');e.target.value=joinCode
 }
})
document.addEventListener('change',e=>{
 if(e.target.type==='range'){replay=+e.target.value;render()}
})
document.addEventListener('submit',e=>{e.preventDefault();doAction('join')})
document.addEventListener('keydown',e=>{
 if(dialog.open||busy||e.target.matches('input'))return
 if(e.key.toLowerCase()==='r'&&stage==='place'&&selected)doAction('rotate')
})
function clearPreview(){document.querySelectorAll('.preview,.blocked').forEach(el=>el.classList.remove('preview','blocked'))}
root.addEventListener('pointerover',e=>{
 if(e.pointerType==='touch'||drag?.active)return
 clearPreview()
 const c=e.target.closest('[data-cell]');if(!c)return
 const board=c.closest('.board'), i=+c.dataset.cell, key=board.dataset.board
 let ids=[],bad=false
 if(stage==='place'&&selected&&key==='place'){ids=overlay(selected,rot,i);bad=!canPlace(ids)}
 else if(stage==='plan'&&key==='attack'&&sketch)ids=overlay(sketch,rot,i)
 else if(stage==='declare'&&key==='own'||stage==='plan'&&key==='attack'&&technique==='radar'&&radar==null)ids=zone(i)
 else return
 if(!ids.length){ids=[i];bad=true}
 for(const j of ids)board.querySelector('[data-cell="'+j+'"]').classList.add(bad?'blocked':'preview')
})
root.addEventListener('pointerleave',clearPreview)
cleanMatch()
if(online){
 joinCode=invitationCode()
 if(joinCode)play='net'
 try{
  const saved=JSON.parse(sessionStorage.getItem('bs-seat'))
  if(typeof saved?.room==='string'&&/^[A-Z0-9]{6}$/.test(saved.room)&&saved.token&&(!joinCode||joinCode===saved.room)){
   tcp=saved;play='net';stage='restore'
  }
 }catch{}
 window.addEventListener('hashchange',()=>{
  const code=invitationCode()
  if(stage!=='home'||busy||!code)return
  joinCode=code;play='net';render();revealJoin()
 })
}
render()
if(stage==='restore')request('poll')
else if(joinCode)revealJoin()

