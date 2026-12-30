{
const $=i=>document.getElementById(i),esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt()+';'),fmt=n=>Math.round(n).toLocaleString('en-US');
const mmss=s=>Math.floor(s/60)+':'+String(Math.round(s%60)).padStart(2,'0'),sec=t=>{const m=/^\s*(\d+):(\d\d)\s*$/.exec(t);return m?+m[1]*60+ +m[2]:null};
const post=async(p,o)=>Engine[p](o)||{};
const G={flask:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 3h6M10 3v6L5 19q-1 2 2 2h10q3 0 2-2L14 9V3M8 15h8"/></svg>',potion:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 3h4v5a7 7 0 1 1-4 0zM6 15h12"/></svg>'};
/* no game pictures: items show the first letters of their name, flask and potion show a drawing of our own */
const icon=(name,drawing)=>`<span class="ic" aria-hidden="true">${drawing||esc(name.split(/\s+/).filter(w=>/^[A-Z]/.test(w)).slice(0,2).map(w=>w[0]).join(''))}</span>`;
let D={sources:[],off:[],last:null};

/* our own drawings, one for each tank */
const draw=shapes=>`<svg viewBox="0 0 24 24">${shapes}</svg>`,SHIELD='M12 2 20.500 5v6.500c0 5-3.500 8.500-8.500 10.500-5-2-8.500-5.500-8.500-10.500V5Z';
const TANK={
 drop:draw('<path d="M12 1.500C9.500 6 5 10.800 5 15.500a7 7 0 0 0 14 0C19 10.800 14.500 6 12 1.500Z"/><path d="M8.300 15.500a3.700 3.700 0 0 0 3.200 3.700" fill="none" stroke="#7d1226" stroke-width="1.600" stroke-linecap="round"/>'),
 blades:draw('<path d="M3 2c-1.500 8 1.500 15.500 7.800 20C7.500 15 7 9 9.500 3.500 7 5 4.800 4.500 3 2Z"/><path d="M21 2c1.500 8-1.500 15.500-7.800 20C16.500 15 17 9 14.500 3.500 17 5 19.200 4.500 21 2Z"/>'),
 paw:draw('<path d="M12 11c3.500 0 6.500 3.300 6.500 6.600 0 2.200-1.600 3.400-3.400 3.400-1.200 0-2-.6-3.100-.6s-1.900.6-3.100.6c-1.800 0-3.400-1.200-3.400-3.400C5.500 14.300 8.500 11 12 11Z"/><ellipse cx="4" cy="10.500" rx="2" ry="2.900"/><ellipse cx="9" cy="6" rx="2.100" ry="3.200"/><ellipse cx="15" cy="6" rx="2.100" ry="3.200"/><ellipse cx="20" cy="10.500" rx="2" ry="2.900"/>'),
 mug:draw('<path d="M4 9h12v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M16 11.500h2a2.500 2.500 0 0 1 2.500 2.500v2.500A2.500 2.500 0 0 1 18 19h-2" fill="none" stroke="var(--c)" stroke-width="2"/><path d="M3 8a3 3 0 0 1 3-4 4 4 0 0 1 7-.5A3 3 0 0 1 17 8Z"/>'),
 star:draw(`<path fill-rule="evenodd" d="${SHIELD}M12 6l1.500 4 4 1.500-4 1.500-1.500 4-1.500-4-4-1.500 4-1.500Z"/>`),
 split:draw(`<path fill-rule="evenodd" d="${SHIELD}M12 4.300v15.500c-3.900-1.800-6.500-4.400-6.500-8.300v-5Z"/>`)};

$('tanks').innerHTML=[['Blood Death Knight','drop'],['Vengeance','blades','#c46be0'],['Guardian','paw','#ff7c0a'],['Brewmaster','mug','#00ff98'],['Protection Paladin','star','#f48cba'],['Protection Warrior','split','#c69b6d']].map(([n,i,c],k)=>k?`<button class="off" aria-disabled="true" title="${n}: coming later" data-c="${c}">${icon(n,TANK[i])}<span><b>${n}</b><span>Coming later</span></span></button>`:`<button class="on" aria-pressed="true">${icon(n,TANK[i])}<span>${n}</span></button>`).join('');
document.querySelectorAll('#tanks [data-c]').forEach(b=>b.style.setProperty('--c',b.dataset.c));

/* ---------- setup ---------- */
const S={build:'sanlayn',prec:'quick',cpu:'balanced',off:new Set},fx={t:1,l:300},ok={t:1,l:1},BN={sanlayn:"San'layn",deathbringer:'Deathbringer'};
const SOON='<span class="tag">Coming soon</span>';
const picks=(id,key,list)=>{const draw=()=>{$(id).innerHTML=list.map(([v,t,d,no])=>`<button class="btn pick" data-v="${v}" ${no?'disabled':''} aria-pressed="${S[key]===v}">${t}<small class="m">${d}</small></button>`).join('')};draw();$(id).onclick=e=>{const b=e.target.closest('button');if(!b||b.disabled)return;S[key]=b.dataset.v;draw();sum()}};
const fname=t=>t===1?'Single target':t+' enemies';
$('f-t').value=fx.t;$('f-l').value=mmss(fx.l);
const len=v=>/^\s*\d+\s*$/.test(v)?+v*60:sec(v),okl=v=>v>=30&&v<=1800;
$('f-t').oninput=e=>{const v=+e.target.value;ok.t=Number.isInteger(v)&&v>=1&&v<=20;if(ok.t)fx.t=v;sum()};
$('f-l').oninput=e=>{const v=len(e.target.value);ok.l=okl(v);if(ok.l)fx.l=v;sum()};$('f-l').onchange=e=>{if(ok.l)e.target.value=mmss(fx.l)};
const all=()=>D.sources.flatMap(([,l])=>l),why=()=>!ok.t?'Enter 1 to 20 enemies':!ok.l?'Enter a fight length from 0:30 to 30:00':!all().some(([s])=>!S.off.has(s))?'Pick at least one loot source':'';
function sum(){const no=why();$('start').disabled=!!no;$('start').style.opacity=no?.4:1;$('start').style.cursor=no?'not-allowed':'';$('f-t').setAttribute('aria-invalid',!ok.t);$('f-l').setAttribute('aria-invalid',!ok.l);$('sum').innerHTML=no?`<b class="your">${no}</b>`:`<b>${BN[S.build]}</b>, <b>${fname(fx.t)}</b>, <b>${mmss(fx.l)}</b>. ${S.prec==='quick'?'Quick':'Full'} search`}
picks('builds','build',[['sanlayn',"San'layn","SimC's default build"],['deathbringer','Deathbringer',"SimC's second build"],['mine','Paste my own','Coming soon',1]]);
picks('prec','prec',[['quick','Quick','Roughly 10 to 30 minutes. Varies with your CPU'],['full','Full','Much longer, with a smaller margin of error']]);
picks('cpu','cpu',[['quiet','Quiet','About a quarter of your CPU'],['balanced','Balanced','About half of your CPU'],['full','Full','All of it. PC may feel slow']]);
const loot=()=>{$('srcs').innerHTML=D.sources.map(([g,l])=>`<div class="sg"><h3>${esc(g)}</h3><div class="src">${l.map(([s,n])=>`<label><input type="checkbox" data-src="${esc(s)}" ${S.off.has(s)?'':'checked'}><span>${esc(s)}${s==='Delves'?' <span class="s m">(usually too low)</span>':''}</span><span class="n">${n}</span></label>`).join('')}</div></div>`).join('');pool()};
const pool=()=>{$('pool').textContent=all().reduce((a,[s,n])=>a+(S.off.has(s)?0:n),0)};
$('srcs').onchange=e=>{const s=e.target.dataset.src;e.target.checked?S.off.delete(s):S.off.add(s);pool();sum()};
$('start').onclick=async()=>{$('start').disabled=true;$('sum').textContent='Loading SimC. This takes a moment the first time.';const r=await post('start',{build:S.build,prec:S.prec,cpu:S.cpu,targets:fx.t,length:fx.l,off:[...S.off]});if(r.error){sum();$('sum').innerHTML=`<b class="your">${esc(r.error)}</b>`}};

/* ---------- gear board ---------- */
const L=['head','neck','shoulders','back','chest','wrists','flask','potion'],R=['hands','waist','legs','feet','finger1','finger2','trinket1','trinket2'];
const SN={head:'Head',neck:'Neck',shoulders:'Shoulders',back:'Back',chest:'Chest',wrists:'Wrists',hands:'Hands',waist:'Waist',legs:'Legs',feet:'Feet',finger1:'Ring 1',finger2:'Ring 2',trinket1:'Trinket 1',trinket2:'Trinket 2',main_hand:'Weapon',flask:'Flask',potion:'Potion'},ORD=[...L,'main_hand',...R];
const it=(s,set,full)=>{const g=set[s],con=G[s],gm=g.gems&&(g.gems.length>1?g.gems.length+'x ':'')+g.gems[0].replace(/^(Flawless|Indecipherable) /,'');
 return `<button class="sl${con?' con':''}${g.kept?' kept':g.changed?' new':''}" data-slot="${s}">${icon(g.n,con)}<span><b>${esc(g.n)}</b><small>${SN[s]}${g.il?', '+ +g.il:''}${g.stats?', '+esc(g.stats):''}${g.cat?', <i class="cat">catalyze</i>':''}${g.kept?', baseline kept':''}</small>${g.emb?`<span class="ge" title="${esc(g.emb)}">${esc(g.emb)}</span>`:''}${full&&gm?`<span class="ge" title="${esc(g.gems.join(', '))}">${esc(gm)}</span>`:''}${full&&g.enchant&&!g.choice?`<span class="ge" title="${esc(g.enchant)}">${esc(g.enchant)}</span>`:''}</span></button>`};
const orb='<div class="orb"><div class="fill"><svg viewBox="0 0 200 8" preserveAspectRatio="none"><path fill="#d3203f" d="M0 8V4Q12.500 0 25 4T50 4T75 4T100 4T125 4T150 4T175 4T200 4V8Z"/></svg></div><div><strong class="n"></strong><span class="o1"></span><span class="o2 s"></span></div></div>';
const doll=(el,set,full)=>{el.innerHTML=`<div class="col">${L.map(s=>it(s,set,full)).join('')}</div><div class="mid">${orb}${it('main_hand',set,full)}</div><div class="col rt">${R.map(s=>it(s,set,full)).join('')}</div>`};
const setorb=(r,p,d,a,b)=>{const q=c=>r.querySelector(c);q('.fill').style.transform=`translateY(${100-p*100}%)`;q('strong').textContent=d==null?'…':fmt(d);q('.o1').textContent=a;q('.o2').textContent=b};
const pct=(d,b)=>`${d<b?'−':'+'}${Math.abs((d/b-1)*100).toFixed(2)}% vs baseline`;

/* ---------- live run ---------- */
const ST=['Every item','Best swaps together','Flask and potion','Tier layouts','Trinkets and weapons','Ring pairs','Embellishments'],SS=[null,null,['flask','potion'],['head','shoulders','chest','hands','legs'],['trinket1','trinket2','main_hand'],['finger1','finger2'],['wrists','waist','feet','finger1','finger2']];
const hm=s=>s<60?Math.floor(s)+' sec':s<3600?Math.floor(s/60)+' min':Math.floor(s/3600)+' h '+Math.floor(s%3600/60)+' min';
let X=null,at=0,view='',shown=null,boardKey='',leaving=false;const busy=()=>X&&['running','paused','stopping','final'].includes(X.phase);
const now=()=>X.elapsed+(X.phase==='paused'?0:(Date.now()-at)/1000);
/* more rounds creep closer to full, so the orb never drops and never pretends to know the end */
const orbP=()=>X.phase==='final'||X.phase==='stopping'?.95+.05*(X.phase==='final'?X.f:0):X.round?.95*(1-Math.pow(.5,X.round-1+(X.step+X.f)/7)):0;
const clock=()=>{if(busy()&&view==='run')$('r-s').textContent=`${hm(now())} elapsed. ${fmt(X.sims)} gear sets tried.`};setInterval(clock,1000);
const drawRun=()=>{const r=X,p=r.phase==='paused';$('r-h').textContent=p?'Paused':r.phase==='stopping'?'Stopping':r.phase==='final'?'Final check':r.b0?'Searching':'Starting';
 if(!r.gear){$('d-run').innerHTML='<p class="m loading">Loading the baseline gear.</p>';boardKey=''}
 else{const k=r.id+JSON.stringify(r.gear);if(k!==boardKey){doll($('d-run'),r.gear);boardKey=k}
  setorb($('d-run'),orbP(),r.dps,r.dps==null?'Simming the baseline':'DPS so far',r.dps==null?'':pct(r.dps,r.b0));const ts=r.phase!=='running'||!r.round?[]:r.step===0?[r.slot]:SS[r.step]||[];document.querySelectorAll('#d-run .sl').forEach(e=>e.classList.toggle('test',ts.includes(e.dataset.slot)))}
 $('d-run').classList.toggle('pz',p);$('pause').textContent=p?'Resume':'Pause';const lock=r.phase==='stopping'||r.phase==='final';$('pause').hidden=$('stop').hidden=lock;if(lock)$('stopq').hidden=true;
 $('r-r').textContent=lock?'Checking the best set against the baseline':r.round?`Round ${r.round}, up to 8`:'Getting ready';
 $('steps').innerHTML=ST.map((n,i)=>{const e=r.steps[i],on=!lock&&r.round&&i===r.step&&e==null,t=on?Math.round(r.f*100)+'%':e==null?'':e==='done'?'done':e?'+'+fmt(e):'no gain';return `<li class="${on?'now':e!=null?'ok':''}"><span>${n}</span><span class="n ${t[0]==='+'?'g':''}">${t}</span></li>`}).join('');clock();chart()};
const chart=()=>{const s=$('ch'),r=X;if(!r.pts.length){s.innerHTML='';return}const W=s.clientWidth||320,T=Math.max(now(),r.pts.at(-1)[0]+1),v=[r.b0,...r.pts.map(p=>p[1])],a=Math.min(...v),b=Math.max(...v,a+r.b0*.005),x=t=>4+(W-66)*t/T,y=d=>150-(d-a)/(b-a)*118;let d=`M${x(0)} ${y(r.pts[0][1])}`;r.pts.slice(1).forEach(([t,z])=>d+=`H${x(t)}V${y(z)}`);d+=`H${x(T)}`;const e=r.pts.at(-1)[1];
 s.innerHTML=`<line x1="4" x2="${W-4}" y1="${y(r.b0)}" y2="${y(r.b0)}" stroke="#8d7b80" stroke-dasharray="4 4"/><text x="4" y="${y(r.b0)+18}" fill="#bba9ab" font-size="13">Baseline ${fmt(r.b0)}</text><path d="${d}" fill="none" stroke="#e8405d" stroke-width="3"/><circle cx="${x(T)}" cy="${y(e)}" r="5" fill="#f3eae7"/><text x="${W-4}" y="${y(e)-11}" text-anchor="end" fill="#f3eae7" font-size="14" font-weight="600">${fmt(e)}</text>`};
let asked=false;
$('pause').onclick=()=>post(X.phase==='paused'?'resume':'pause');
$('stop').onclick=()=>{asked=false;$('stopq').hidden=false;$('stopy').focus()};
$('stopn').onclick=()=>{$('stopq').hidden=true;if(asked)post('resume')};$('stopy').onclick=()=>{$('stopq').hidden=true;post('stop')};
addEventListener('beforeunload',e=>{if(busy())e.preventDefault()});

/* ---------- results ---------- */
let F=null,sel='main_hand';
const when=d=>new Date(d).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const load=async id=>{const r=Engine.result(id);if(!r)return false;F=r;results();show('res');return true};
const detail=s=>{sel=s;const g=F.gear[s],a=F.alts[s]||[];document.querySelectorAll('#d-res .sl').forEach(e=>e.setAttribute('aria-pressed',e.dataset.slot===s));
 const link=(x,t)=>x.id?`<a href="https://www.wowhead.com/item=${+x.id}" target="_blank" rel="noopener">${t}</a>`:t,sub=x=>[x.src,x.stats,x.emb].filter(Boolean).map(esc).join(', ');
 $('det').innerHTML=`<div class="dh">${icon(g.n,G[s])}<div><h3>${esc(g.n)}</h3><p class="s m">${[SN[s],g.il&&'item level '+g.il,g.src,g.stats].filter(Boolean).map(esc).join(', ')}</p></div></div>${link(g,'Open on Wowhead')}
 ${g.cat?'<p class="cat s gap">Needs the Catalyst to become tier. It keeps these stats and effects.</p>':''}
 <dl class="gd">${g.emb?`<dt>Extra</dt><dd>${esc(g.emb)}</dd>`:''}${g.gems?`<dt>${g.gems.length>1?'Gems':'Gem'}</dt><dd>${g.gems.map(esc).join('<br>')}</dd>`:''}${g.enchant?`<dt>Enchant</dt><dd>${g.choice?'Your choice of speed, leech or avoidance. They add no DPS, so they are not tested.':esc(g.enchant)}</dd>`:''}</dl>
 ${g.kept?'<p class="keepn">None of your loot sources has an item for this slot, so the baseline item stays. It is not from a source you ticked.</p>':''}${g.miss?'<p class="keepn">SimC cannot sim this item\'s special effect. It may be better than shown.</p>':''}
 <p class="riv">Closest rivals</p>${a.length?`<p class="s m riv-s">From rough sims, which can be off by about ${fmt(F.noise)} DPS.</p>`+a.map(x=>`<div class="alt"><span>${link(x,esc(x.n))}<br><span class="s m">${sub(x)}</span>${x.miss?'<br><span class="s your">SimC cannot sim its effect. It may be better than shown.</span>':''}</span>${x.close?'<span class="tie">Too close to call</span>':`<span class="n">about ${fmt(Math.round(-x.d/100)*100)} lower</span>`}</div>`).join(''):`<p class="m s">${F.early?'Not available, because the search was stopped early.':'Your loot sources have no other item for this slot.'}</p>`}`};
const results=()=>{const f=F,k=f.kept.map(s=>SN[s]),t=f.tier,need=Math.max(0,4-t.drops);
 $('s-h').textContent=f.early?'Stopped early: best so far':'Best gear found';
 $('s-s').textContent=`${when(f.date)}. ${fname(f.targets)}, ${mmss(f.length)}, ${BN[f.hero]}. ${f.quick?'Quick':'Full'} search, ${fmt(f.sims)} sets in ${f.minutes<1?'under a minute':Math.round(f.minutes)+' min'}. SimC ${f.simc}.`;
 $('s-a').textContent=f.early?'The search did not finish, so better gear may still be out there.':'This search used one starting point, so another run can end on a slightly different set.';
 $('keepb').hidden=!k.length;$('keepb').innerHTML=`<b>Baseline item kept: ${k.join(', ')}.</b> The loot sources you ticked have nothing for ${k.length>1?'these slots':'this slot'}.`;
 doll($('d-res'),f.gear,1);const tie=Math.abs(f.dps-f.base_dps)<=f.err*1.41;setorb($('d-res'),1,f.dps,'DPS, ± '+fmt(f.err),tie?'tie with the baseline':pct(f.dps,f.base_dps));
 $('ord').innerHTML=`<div><h3>Tier set</h3><p class="m ord-t">Your 4-piece bonus is always counted. ${need?`<span class="cat">Catalyze ${need<t.catalyze?`any ${need} of the ${+t.catalyze}`:`all ${+t.catalyze}`} marked pieces</span> to get it. They keep their stats and special effects.`:'You already have enough tier drops.'}</p></div><div class="soon"><h3>Trinket order <span>Coming soon</span></h3><p class="s">Which on-use trinket to press first, when you wear two.</p></div>`;
 const ch=ORD.filter(s=>f.gear[s].changed),full=x=>esc(x.n)+(x.stats?` <span class="m">(${esc(x.stats)})</span>`:'');
 $('chg').innerHTML=ch.map(s=>`<li><span><span class="m">${SN[s]}:</span> ${full(f.gear[s])}</span><s>instead of ${full(f.baseline[s])}</s></li>`).join('')||'<li>None. The baseline is still the best set found.</li>';
 $('chn').textContent=!ch.length?'':tie?`Together these are a tie with the baseline (${fmt(f.base_dps)} DPS).`:`Together: ${f.dps<f.base_dps?'−':'+'}${fmt(Math.abs(f.dps-f.base_dps))} DPS over the baseline's ${fmt(f.base_dps)}. They were tested together, so there is no fair number for each one.`;
 $('wrn').hidden=!f.warnings.length;$('wrn').open=f.warnings.some(w=>w.startsWith('CHECK'));$('wrn').innerHTML=`<summary>Notes from SimC (${f.warnings.length})</summary><ul class="s m">${f.warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul>`;detail(sel)};
$('d-res').onclick=e=>{const b=e.target.closest('.sl');if(b)detail(b.dataset.slot)};
$('copy').onclick=async()=>{let good=true;try{await navigator.clipboard.writeText(F.paste)}catch{const a=document.createElement('textarea');a.value=F.paste;document.body.append(a);a.select();good=document.execCommand('copy');a.remove()}$('copy').textContent=good?'Copied':'Copy blocked here';setTimeout(()=>$('copy').textContent='Copy for Raidbots',1800)};
$('again').onclick=()=>show('setup');$('last').onclick=()=>D.last&&load(D.last);

/* ---------- delete saved results ---------- */
const askdel=open=>{$('del-ask').hidden=!open;$('del').hidden=open;if(open)$('del-no').focus()};
$('del').onclick=()=>{const n=Engine.count();$('del-said').textContent='';if(!n){$('del-said').textContent='There are no saved results in this browser.';return}
 $('del-q').textContent=n===1?'Delete the 1 saved result? This cannot be undone.':`Delete all ${n} saved results? This cannot be undone.`;askdel(true)};
$('del-no').onclick=()=>{askdel(false);$('del').focus()};
$('del-yes').onclick=()=>{const gone=Engine.clear();askdel(false);if(gone){D.last=null;$('last').hidden=true}$('del-said').textContent=gone?'Deleted.':'This browser did not allow deleting them.';$('del').focus()};

/* ---------- moving between pages ---------- */
function show(s){view=s;['setup','run','res'].forEach(k=>$(k).hidden=k!==s);$('tabs').hidden=s!=='res';if(s==='setup'){$('last').hidden=!D.last;sum()}if(s==='run')drawRun();scrollTo(0,0)}
const fail=t=>{$('err').hidden=!t;$('errt').textContent=t||''};$('errx').onclick=()=>fail('');
const apply=async x=>{X=x;at=Date.now();
 if(busy()){fail('');if(view!=='run'){boardKey='';$('stopq').hidden=true;show('run')}else drawRun();return}
 if(x.phase==='done'&&shown!==x.id){shown=x.id;D.last=x.id;if(await load(x.id))return}
 if(x.phase==='error'&&shown!==x.id){shown=x.id;show('setup');fail(x.error);return}
 if(!view)show('setup')};
(async()=>{const no=Engine.blocked();if(no){$('dead').hidden=false;$('deadt').innerHTML='<b>This tool cannot run here.</b> '+esc(no)}
 D=await Engine.setup();S.off=new Set(D.off);loot();sum();Engine.onchange(apply);show('setup');
 /* asks the browser not to put this tab to sleep while it is in the background */
 if(navigator.locks)navigator.locks.request('tank-bis-page',{mode:'shared'},()=>new Promise(()=>{}))})();
}
