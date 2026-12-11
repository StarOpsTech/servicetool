{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const show=(id,on)=>{$(id).hidden=!on};
const today=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const addMonths=(iso,m)=>{const [y,mo,d]=iso.split('-').map(Number);const x=new Date(y,mo-1+m,d);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')};
const fmtDate=e=>e?String(e).slice(0,10).split('-').reverse().join('.'):'';
function sayIn(id,t,cls){const m=$(id);m.textContent=t||'';m.className='msg'+(cls?' '+cls:'');m.hidden=!t}
const say=(t,cls)=>sayIn('msg',t,cls);

// The stock dialogs live in the stock column, which is sticky on wide screens and so traps them under the top bar.
// Move them to the page itself so they always sit above everything.
['inBg','card','outBg','outCard','edBg','edCard'].forEach(id=>document.body.appendChild($(id)));
const CFG=window.APP_CONFIG||{};
if(!CFG.url||!CFG.key||!window.supabase){show('vSetup',true);throw new Error('config')}
const sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:true,autoRefreshToken:true}});

let me=null,role='',people={},stock=[],products={},devices=[],lastAct=null,pending=null;
// HASM: the database has stock_moves (migrations/2026-12-11-stock-out-purpose.sql): stock out asks what the item is used for.
let HASM=false,moves=[];
// HASL: the database has product_levels (migrations/2026-12-11-alerts-reports.sql): minimum stock and part cost per product.
let HASL=false,levels=[];

/* ================= BEREICH (CVI / DI) ================= */
// HASB: the database has the Bereich columns (migrations/2026-12-09-bereich.sql). Without them the app works as before.
const BER=['CVI','DI'];
let HASB=false,myB=BER.slice(),selB='all';
const inB=x=>!HASB||selB==='all'||x.bereich===selB;
const newB=()=>{if(selB!=='all')return selB;let l='';try{l=localStorage.getItem('inv.lastB')||''}catch(e){}return myB.includes(l)?l:myB[0]};
const bTag=x=>HASB&&selB==='all'&&x.bereich?' <span class="bb '+esc(x.bereich)+'">'+esc(x.bereich)+'</span>':'';
const bOpts=v=>myB.map(b=>'<option'+(b===v?' selected':'')+'>'+b+'</option>').join('');
function setupB(p){
  HASB=!!p&&Array.isArray(p.bereiche);
  myB=role==='admin'||!HASB?BER.slice():BER.filter(b=>p.bereiche.includes(b));if(!myB.length)myB=BER.slice();
  let s='';try{s=localStorage.getItem('inv.bereich')||''}catch(e){}
  selB=myB.length===1?myB[0]:(myB.includes(s)||s==='all'?s:'all');
  ['fBerL','dBerL','impBerL'].forEach(id=>show(id,HASB&&myB.length>1));show('teamBH',HASB);
  renderBsel();
}
function renderBsel(){
  show('bsel',HASB);if(!HASB)return;
  $('bsel').innerHTML=myB.length===1?'<span class="one">'+esc(myB[0])+'</span>':myB.concat('all').map(b=>'<button type="button" role="tab" data-b="'+b+'" aria-selected="'+(b===selB)+'" class="'+(b===selB?'on':'')+'">'+(b==='all'?'All':b)+'</button>').join('');
}
$('bsel').onclick=e=>{const b=e.target.closest('button[data-b]');if(!b||b.dataset.b===selB)return;selB=b.dataset.b;
  try{localStorage.setItem('inv.bereich',selB);if(selB!=='all')localStorage.setItem('inv.lastB',selB)}catch(e){}
  renderBsel();hideCard();pending=null;closeOut();closeEdit();lastAct=null;$('undoBtn').disabled=true;say('');
  if(cur&&!inB(cur))$('devBack').onclick();renderStock();renderDevices();renderInv();aux();if(!$('tRep').hidden)renderLevels()};

/* ================= AUTH ================= */
let signup=false;
$('aSwitch').onclick=()=>{signup=!signup;$('aName').hidden=!signup;$('aName').required=signup;$('aGo').textContent=signup?'Sign up':'Sign in';$('aSwitch').textContent=signup?'Have an account? Sign in':'No account yet? Sign up';$('aPass').autocomplete=signup?'new-password':'current-password';sayIn('aMsg','')};
$('authForm').onsubmit=async e=>{e.preventDefault();sayIn('aMsg','Please wait…');
  const email=$('aMail').value.trim(),password=$('aPass').value;
  const r=signup?await sb.auth.signUp({email,password,options:{data:{full_name:$('aName').value.trim()}}}):await sb.auth.signInWithPassword({email,password});
  if(r.error){sayIn('aMsg',r.error.message.includes('Invalid login')?'Wrong email or password.':r.error.message,'err');return}
  if(signup&&!r.data.session){sayIn('aMsg','Account created. Click the confirmation link in your email, then sign in.');return}
  sayIn('aMsg','');boot()};
document.querySelectorAll('.logout').forEach(b=>b.onclick=async()=>{await sb.auth.signOut();location.reload()});
$('pReload').onclick=()=>location.reload();

async function boot(){
  const {data:{session}}=await sb.auth.getSession();
  ['vAuth','vPending','vApp'].forEach(v=>show(v,false));
  if(!session){show('vAuth',true);return}
  me=session.user;
  const {data:p,error:pe}=await sb.from('profiles').select('*').eq('id',me.id).maybeSingle();
  if(pe){show('vAuth',true);sayIn('aMsg','Could not load your profile: '+pe.message,'err');return}
  role=p?.role||'pending';
  if(role==='pending'){show('vPending',true);return}
  setupB(p);
  $('me').textContent=(p.full_name||me.email)+(role==='admin'?' · admin':'');$('myName').value=p.full_name||'';
  show('vApp',true);show('teamBox',role==='admin');show('impBox',role==='admin');show('impStock',role==='admin');show('impDev',role==='admin');
  HASM=!(await sb.from('stock_moves').select('id').limit(1)).error;show('invBox',HASM);
  HASL=!(await sb.from('product_levels').select('id').limit(1)).error;show('repTab',role==='admin');show('lvlBox',HASL);
  await Promise.all([loadPeople(),loadStock(),loadProducts(),loadDevices(),loadMoves(),loadLevels()]);loadImports();
  live();
}
async function loadPeople(){const {data}=await sb.from('profiles').select('id,full_name,role'+(HASB?',bereiche':'')).order('full_name');people={};(data||[]).forEach(p=>people[p.id]=p);renderTeam()}
const who=id=>people[id]?.full_name||'';

/* ================= TABS ================= */
const TABS={home:'tHome',stock:'tStock',dev:'tDev',rep:'tRep',set:'tSet'};
function goTab(t){document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('on',x.dataset.t===t));Object.entries(TABS).forEach(([k,id])=>show(id,k===t));scrollTo(0,0);if(t==='rep'){renderReports();renderLevels()}}
$('tabs').onclick=e=>{const b=e.target.closest('button[data-t]');if(b)goTab(b.dataset.t)};

/* ================= REALTIME ================= */
let rt={};
function soon(k,f){clearTimeout(rt[k]);rt[k]=setTimeout(f,400)}
function live(){
  sb.channel('db').on('postgres_changes',{event:'*',schema:'public',table:'stock_items'},()=>soon('s',loadStock))
    .on('postgres_changes',{event:'*',schema:'public',table:'devices'},()=>soon('d',loadDevices))
    .on('postgres_changes',{event:'*',schema:'public',table:'stock_moves'},()=>soon('m',loadMoves))
    .on('postgres_changes',{event:'*',schema:'public',table:'product_levels'},()=>soon('l',loadLevels))
    .on('postgres_changes',{event:'*',schema:'public',table:'service_records'},p=>{if(cur&&(p.new?.device_id===cur.id||p.old?.device_id===cur.id))soon('r',loadRecords)}).subscribe();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){loadStock();loadDevices();loadMoves()}});
}

/* ---------- GS1 parsing ---------- */
const FIX={'00':18,'01':14,'02':14,'11':6,'12':6,'13':6,'15':6,'16':6,'17':6,'20':2};
const GS='\u001d';
function aiLen(s){const p=s.slice(0,2);if(/^(0[0-2]|1\d|2[0-2]|30|37|9\d)$/.test(p))return 2;if(/^(2[3-5]|4[0-3])$/.test(p))return 3;return 4}
function fixedLen(ai){if(FIX[ai])return FIX[ai];if(/^3[1-6]\d\d$/.test(ai))return 6;if(/^41[0-7]$/.test(ai))return 13;if(ai==='7003')return 10;return 0}
function validDate(d){return /^\d{6}$/.test(d)&&+d.slice(2,4)>=1&&+d.slice(2,4)<=12}
function parseRaw(s,out,guess){
  while(s.length){
    if(s[0]===GS){s=s.slice(1);continue}
    const n=aiLen(s),ai=s.slice(0,n);if(!/^\d+$/.test(ai))return false;s=s.slice(n);
    const f=fixedLen(ai);let v;
    if(f){v=s.slice(0,f);if(v.length<f)return false;s=s.slice(f)}
    else{const g=s.indexOf(GS);
      if(g>=0){v=s.slice(0,g);s=s.slice(g+1)}
      else{ // no separator: look for a later "17YYMMDD", "10" or "21" that parses cleanly
        let cut=-1;for(let i=1;i<s.length-2&&i<=20;i++){const r=s.slice(i);if((/^17\d{6}/.test(r)&&validDate(r.slice(2,8)))){const t={};if(parseRaw(r,t,{}))cut=i;if(cut>0)break}}
        if(cut>0){v=s.slice(0,cut);s=s.slice(cut);guess.g=true}else{v=s;s=''}}}
    out[ai]=v;
  }
  return true;
}
function expISO(d){if(!validDate(d))return'';let y=2000+ +d.slice(0,2),m=+d.slice(2,4),day=+d.slice(4,6);if(!day)day=new Date(y,m,0).getDate();return y+'-'+String(m).padStart(2,'0')+'-'+String(day).padStart(2,'0')}
function parseCode(raw){
  let s=String(raw||'').replace(/^\s+|[\r\n]+$/g,'').replace(/^\][A-Za-z]\d/,'').replace(/^\u001d+/,'');
  const r={raw:s,gtin:'',lot:'',exp:'',serial:'',guess:false,kind:''};
  if(!s)return r;
  if(/^\(\d{2,4}\)/.test(s)){const o={};s.replace(/\((\d{2,4})\)([^(]*)/g,(m,a,v)=>{o[a]=v.trim()});fill(r,o);r.kind='GS1';return r}
  if(/^\d{8}$|^\d{12,14}$/.test(s)){r.gtin=s.padStart(14,'0');r.kind='EAN';return r}
  if(/^(01|02)\d{14}/.test(s)||/^(17|10|21)/.test(s)&&s.includes(GS)){const o={},g={};if(parseRaw(s,o,g)){fill(r,o);r.guess=!!g.g;r.kind='GS1';return r}}
  if(s[0]==='+'){r.gtin=s.split('/')[0].slice(1,-1);r.kind='HIBC';return r}
  r.gtin=s.slice(0,60);r.kind='Other';return r;
}
function fill(r,o){r.gtin=o['01']||o['02']||'';r.lot=o['10']||'';r.exp=expISO(o['17']||'');r.serial=o['21']||''}


/* ---------- barcode reading from a photo ---------- */
const WANT=['data_matrix','code_128','ean_13','ean_8','qr_code','upc_a','code_39','itf'];
function loadImg(file){return new Promise((ok,no)=>{const u=URL.createObjectURL(file),i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error('Could not open the photo'));i.src=u})}
async function readPhoto(file){
  const img=await loadImg(file),found=[];
  if('BarcodeDetector' in window){try{const sup=await BarcodeDetector.getSupportedFormats();const d=new BarcodeDetector({formats:sup.filter(f=>WANT.includes(f))});(await d.detect(img)).forEach(b=>found.push(b.rawValue))}catch(e){}}
  if(!found.length){
    for(let t=0;!window.ZXing&&t<30;t++)await new Promise(r=>setTimeout(r,200));
    const Z=window.ZXing;if(!Z)throw new Error('The scanner module could not load. Check the internet connection.');
    const F=Z.BarcodeFormat,h=new Map();
    h.set(Z.DecodeHintType.POSSIBLE_FORMATS,[F.DATA_MATRIX,F.CODE_128,F.EAN_13,F.EAN_8,F.QR_CODE,F.UPC_A,F.CODE_39,F.ITF]);h.set(Z.DecodeHintType.TRY_HARDER,true);
    const rd=new Z.MultiFormatReader();rd.setHints(h);
    const W=img.naturalWidth,H=img.naturalHeight,c=document.createElement('canvas');
    const tries=[[1,1400],[.6,1000],[1,900],[.4,800],[1,2000]];
    for(const [crop,max] of tries){
      const cw=W*crop,ch=H*crop,k=Math.min(1,max/Math.max(cw,ch));
      c.width=Math.round(cw*k);c.height=Math.round(ch*k);
      c.getContext('2d').drawImage(img,(W-cw)/2,(H-ch)/2,cw,ch,0,0,c.width,c.height);
      try{const res=rd.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c))));found.push(res.getText());break}catch(e){}
      await new Promise(r=>setTimeout(r,0));
    }
  }
  found.sort((a,b)=>score(b)-score(a));
  return {text:found[0]||'',img};
}
function score(t){const p=parseCode(t);return (p.kind==='GS1'?10:0)+(p.exp?3:0)+(p.lot?2:0)}
function thumb(img){const c=document.createElement('canvas'),k=Math.min(1,320/Math.max(img.naturalWidth,img.naturalHeight));c.width=Math.round(img.naturalWidth*k);c.height=Math.round(img.naturalHeight*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);return c.toDataURL('image/jpeg',.6)}


/* ================= STOCK ================= */
async function fetchAll(q){let all=[];for(let f=0;;f+=1000){const {data,error}=await q().range(f,f+999);if(error)return {error};all=all.concat(data);if(data.length<1000)return {data:all}}}
async function loadStock(){const {data,error}=await fetchAll(()=>sb.from('stock_items').select('*').order('location').order('id'));if(error){say('Could not load the list: '+error.message,'err');return}stock=data;renderStock();aux()}
async function loadProducts(){const {data}=await fetchAll(()=>sb.from('products').select('*').order('gtin'));products={};(data||[]).forEach(p=>products[p.gtin]=p.name)}
const loc=()=>$('loc').value.trim();
function openCard(p,title){
  pending=p;$('card').hidden=false;$('inBg').hidden=false;$('cardTitle').textContent=title;
  $('fName').value=p.name||products[p.gtin]||'';$('fGtin').value=p.gtin||'';$('fLot').value=p.lot||'';$('fExp').value=p.exp||'';$('fSer').value=p.serial||'';$('fQty').value=1;$('fNote').value='';$('fBer').innerHTML=bOpts(p.bereich||newB());
  $('fRaw').textContent=p.raw?'Scanned code: '+p.raw.replace(/\u001d/g,'‹GS›')+(p.kind?' ('+p.kind+')':''):'';
  if(!$('fName').value)$('fName').focus();
}
function hideCard(){$('card').hidden=true;$('inBg').hidden=true}
$('inBg').onclick=()=>{hideCard();pending=null;say('')};
function handleCode(text){
  const p=parseCode(text);p.loc=loc();
  if(!p.raw){say('The code looks empty.','err');return false}
  const known=p.gtin&&products[p.gtin];
  if(p.guess)say('The code had no separator; lot and expiry were split by best guess. Please check.','warn');else say('');
  if($('auto').checked&&known&&!p.guess){p.name=known;commit(p,1,'');return true}
  openCard(p,known?known:(p.gtin?'New product: enter its name':'Scanned code'));return false;
}
async function commit(p,qty,note){
  if(!(p.gtin||'').trim()&&!(p.name||'').trim()){say('Product name or code is required.','err');return false}
  const b=p.bereich||newB();
  const before=stock.find(x=>(!HASB||x.bereich===b)&&x.location.toLowerCase()===(p.loc||'').toLowerCase()&&x.gtin===(p.gtin||'').trim()&&x.lot===(p.lot||'').trim()&&(x.expiry||'')===(p.exp||'')&&(x.gtin||x.name.toLowerCase()===(p.name||'').trim().toLowerCase()));
  const {data,error}=await sb.rpc('add_stock',{p_location:p.loc||'',p_name:(p.name||'').trim(),p_gtin:(p.gtin||'').trim(),p_lot:(p.lot||'').trim(),p_expiry:p.exp||null,p_serial:(p.serial||'').trim(),p_qty:qty,p_note:note||'',...(HASB?{p_bereich:b}:{})});
  if(error){say(error.message.includes('DUPLICATE_SERIAL')?'Serial number ('+p.serial+') was already counted. Not added twice.':error.message.includes('BEREICH_NOT_ALLOWED')?'You are not allowed to add items to '+b+'.':'Could not save: '+error.message,error.message.includes('DUPLICATE')?'warn':'err');return false}
  const row=Array.isArray(data)?data[0]:data;
  if(p.gtin&&p.name)products[p.gtin]=p.name.trim();
  lastAct={id:row.id,before:before?{...before}:null};$('undoBtn').disabled=false;
  say('Added: '+(row.name||row.gtin)+' · '+(row.location||'no location')+(HASB?' · '+row.bereich:'')+' · total '+row.qty);
  loadStock();return true;
}
function expClass(e){if(!e)return'';const d=new Date(e+'T00:00'),t=new Date();t.setHours(0,0,0,0);if(d<t)return'bad';const s=new Date(t);s.setMonth(s.getMonth()+6);return d<=s?'soon':'ok'}
function renderStock(){
  const vis=stock.filter(inB);
  $('sRows').textContent=vis.length;$('sQty').textContent=vis.reduce((s,x)=>s+(+x.qty||0),0);
  $('sExp').textContent=vis.filter(x=>['bad','soon'].includes(expClass(x.expiry))).length;
  $('locs').innerHTML=[...new Set(vis.map(x=>x.location).filter(Boolean))].map(x=>'<option value="'+esc(x)+'">').join('');
  const q=$('q').value.trim().toLocaleLowerCase();
  const rows=q?vis.filter(x=>[x.name,x.gtin,x.lot,x.location,x.note,who(x.counted_by),...Object.values(x.extra||{})].join(' ').toLocaleLowerCase().includes(q)):vis;
  if(!vis.length){$('list').innerHTML='<div class="empty"><b>Nothing counted yet'+(HASB&&selB!=='all'?' in '+esc(selB):'')+'.</b><br>Enter a location above and scan the first barcode.</div>';return}
  if(!rows.length){$('list').innerHTML='<div class="empty">No rows match the search.</div>';return}
  const adm=role==='admin';
  $('list').innerHTML='<div class="scroll"><table class="stack"><thead><tr><th>Product</th><th>Location</th><th>Lot</th><th>Expiry</th><th style="text-align:right">Qty</th><th></th></tr></thead><tbody>'+rows.map(x=>{
    const ec=expClass(x.expiry);
    return '<tr'+(+x.qty?'':' class="zero"')+'><td class="full"><span class="nm">'+esc(x.name||'Unnamed product')+'</span>'+bTag(x)+'<div class="code">'+esc(x.gtin)+(x.serials?.length?' · serial: '+esc(x.serials.join(', ')):'')+'</div>'+(x.note?'<div class="code">Note: '+esc(x.note)+'</div>':'')+(x.extra&&Object.keys(x.extra).length?'<div class="code">'+esc(Object.entries(x.extra).map(([k,v])=>k+': '+v).join(' · '))+'</div>':'')+'<div class="code">'+esc(who(x.counted_by))+' · '+esc(fmtDate(x.updated_at))+'</div></td>'
    +'<td>'+esc(x.location||'–')+'</td><td class="code">'+esc(x.lot||'–')+'</td><td>'+(x.expiry?'<span class="exp '+ec+'">'+fmtDate(x.expiry)+'</span>':'–')+'</td>'
    +'<td class="n">'+esc(x.qty)+'</td><td><div class="act"><button data-a="e" data-id="'+esc(x.id)+'">Edit</button><button data-a="m" data-id="'+esc(x.id)+'" aria-label="Decrease by one">−1</button><button data-a="p" data-id="'+esc(x.id)+'" aria-label="Increase by one">+1</button>'+(adm?'<button data-a="d" data-id="'+esc(x.id)+'">Delete</button>':'')+'</div></td></tr>'}).join('')+'</tbody></table></div>';
}
$('kbForm').onsubmit=e=>{e.preventDefault();const v=$('kb').value;$('kb').value='';if(v.trim())scanned(v)};
$('manualBtn').onclick=()=>openCard({loc:loc()},'Manual entry');
$('card').onsubmit=async e=>{e.preventDefault();if(!pending)return;
  const p={...pending,loc:loc(),name:$('fName').value,gtin:$('fGtin').value.trim(),lot:$('fLot').value,exp:$('fExp').value,serial:$('fSer').value,bereich:HASB&&myB.length>1?$('fBer').value:newB()};
  if(HASB&&selB==='all')try{localStorage.setItem('inv.lastB',p.bereich)}catch(e){}
  if(await commit(p,Math.max(1,parseInt($('fQty').value)||1),$('fNote').value.trim())){hideCard();pending=null}};
$('cancelBtn').onclick=()=>{hideCard();pending=null;say('')};
$('card').addEventListener('click',e=>{const b=e.target.closest('[data-q]');if(!b)return;$('fQty').value=Math.max(1,(parseInt($('fQty').value)||1)+ +b.dataset.q)});
$('undoBtn').onclick=async()=>{if(!lastAct)return;const a=lastAct;lastAct=null;$('undoBtn').disabled=true;
  if(a.moveId){const d=await sb.from('stock_moves').delete().eq('id',a.moveId);if(d.error){say('Could not undo: '+d.error.message,'err');return}loadMoves()}
  const r=a.before?await sb.from('stock_items').update({qty:a.before.qty,serials:a.before.serials,note:a.before.note,name:a.before.name,gtin:a.before.gtin,location:a.before.location,lot:a.before.lot,expiry:a.before.expiry,...(HASB?{bereich:a.before.bereich}:{})}).eq('id',a.id):await sb.from('stock_items').delete().eq('id',a.id);
  say(r.error?'Could not undo: '+r.error.message:'Last action undone.',r.error?'err':'');loadStock()};
$('q').oninput=renderStock;

/* ---------- stock out: scan and the item is taken off the stock ---------- */
let mode='in',outP=null,outRow=null;
const scanned=t=>mode==='out'?handleOut(t):handleCode(t);
$('mode').onclick=e=>{const b=e.target.closest('button[data-m]');if(!b)return;mode=b.dataset.m;const out=mode==='out';
  document.querySelectorAll('#mode button').forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-selected',x===b)});
  $('left').classList.toggle('outm',out);$('scanT').textContent=out?'Scan to take out':'Open camera and scan';$('scanS').textContent=out?'The scanned item is removed from stock':'DataMatrix, GS1-128, EAN, QR';
  $('kbGo').textContent=out?'Take out':'Add';$('autoL').textContent=out?'Take out 1 without asking when scanned':'Add without asking when scanned (known products)';
  $('scanBtn').setAttribute('aria-label',out?'Open camera and scan an item to take out of stock':'Open camera and scan barcode');
  $('auto').closest('label').hidden=out&&HASM;
  hideCard();pending=null;closeOut();say('')};
function outMatches(p){
  let m=stock.filter(x=>(+x.qty||0)>0&&inB(x));
  if(p.serial){const s=m.filter(x=>(x.serials||[]).includes(p.serial));if(s.length)return s}
  m=m.filter(x=>x.gtin===p.gtin||(!p.gtin&&x.gtin===p.raw));
  if(p.lot)m=m.filter(x=>x.lot===p.lot);
  if(p.exp)m=m.filter(x=>(x.expiry||'')===p.exp);
  const l=loc().toLowerCase(),here=l?m.filter(x=>x.location.toLowerCase()===l):[];
  if(here.length)m=here;
  return m.sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999'));
}
const rowLabel=x=>(x.name||x.gtin||'Unnamed product');
function rowInfo(x){return [HASB&&selB==='all'?x.bereich:'',x.location||'no location',x.lot?'lot '+x.lot:'',x.expiry?'exp. '+fmtDate(x.expiry):'',x.serials?.length?'serial '+x.serials.join(', '):''].filter(Boolean).join(' · ')}
function handleOut(text){
  const p=parseCode(text);if(!p.raw){say('The code looks empty.','err');return false}
  const m=outMatches(p);
  if(!m.length){const nm=products[p.gtin]||p.gtin||p.raw;say('Not in stock'+(HASB&&selB!=='all'?' in '+selB:'')+': '+nm+(p.lot?' · lot '+p.lot:'')+(p.serial?' · serial '+p.serial:''),'err');return true}
  if(m.length===1&&$('auto').checked&&!HASM){takeOut(m[0],1,p.serial);return true}
  openOut(p,m);return false;
}
function openOut(p,m){
  outP=p;hideCard();$('outCard').hidden=false;$('outBg').hidden=false;sayIn('oMsg','');show('oUse',false);
  $('oTitle').textContent='Take out: '+rowLabel(m[0]);
  if(m.length>1){outRow=null;$('oOne').hidden=true;
    $('oPick').innerHTML='<p class="sub" style="margin:0 0 8px">This item is in stock in '+m.length+' places. Which one?</p><div class="pick">'+m.map(x=>'<button type="button" data-id="'+esc(x.id)+'"><span>'+esc(rowInfo(x))+'</span><b>'+esc(x.qty)+'</b><small>'+esc(rowLabel(x))+' · counted '+esc(fmtDate(x.updated_at))+'</small></button>').join('')+'</div>';}
  else pickOut(m[0]);
}
function pickOut(x){outRow=x;$('oPick').innerHTML='';$('oOne').hidden=false;
  $('oInfo').textContent=rowInfo(x)+' · in stock: '+x.qty+(outP?.serial?' · serial '+outP.serial:'');
  $('oQty').value=1;$('oQty').max=x.qty;$('oQty').disabled=!!outP?.serial;
  if(HASM)openUse()}
function closeOut(){$('outCard').hidden=true;$('outBg').hidden=true;outP=null;outRow=null;sayIn('oMsg','')}
$('outBg').onclick=()=>{closeOut();say('')};
$('oPick').onclick=e=>{const b=e.target.closest('button[data-id]');if(!b)return;const x=stock.find(s=>s.id===b.dataset.id);if(x)pickOut(x)};
$('outCard').addEventListener('click',e=>{const b=e.target.closest('[data-oq]');if(!b)return;$('oQty').value=Math.min(outRow?.qty||1,Math.max(1,(parseInt($('oQty').value)||1)+ +b.dataset.oq))});
$('oCancel').onclick=()=>{closeOut();say('')};
$('outCard').onsubmit=async e=>{e.preventDefault();if(!outRow)return;const q=Math.max(1,parseInt($('oQty').value)||1);
  if(HASM){const u=readUse();if(!u)return;if(await takeOutFor(outRow,q,outP?.serial,u))closeOut();return}
  if(await takeOut(outRow,q,outP?.serial))closeOut()};
async function takeOut(x,qty,serial){
  const ser=serial&&(x.serials||[]).includes(serial)?serial:'';
  const {data,error}=await sb.rpc('remove_stock',{p_id:x.id,p_qty:qty,p_serial:ser});
  if(error){const m=error.message;say(m.includes('NOT_ENOUGH')?'Only '+m.split('NOT_ENOUGH:')[1]+' in stock, cannot take out '+qty+'.':m.includes('NOT_IN_STOCK')?'This row no longer exists.':m.includes('SERIAL_NOT')?'This serial number is not in stock.':'Could not take out: '+m,'err');loadStock();return false}
  const row=Array.isArray(data)?data[0]:data;
  lastAct={id:x.id,before:{...x}};$('undoBtn').disabled=false;
  say('Taken out: '+qty+' × '+rowLabel(row)+' · '+(row.location||'no location')+' · left '+row.qty,row.qty?'':'warn');
  loadStock();return true;
}
/* ---------- stock out: what is the item used for? (customer or device repair) ---------- */
// The last answer is offered again, so taking out several parts for the same job is quick.
let use={purpose:'',cno:'',cname:'',billing:'',dev:null,devSer:'',note:''};
try{Object.assign(use,JSON.parse(localStorage.getItem('inv.use')||'{}'))}catch(e){}
const PUR={customer:'Sent to customer',repair:'Device repair'};
const BILL={foc:'Free of charge',invoice:'To be invoiced'};
const IST={open:'Open',sent:'Sent to accounting',invoiced:'Invoiced',cancelled:'Cancelled'};
function setSeg(id,attr,v){document.querySelectorAll('#'+id+' button').forEach(b=>{const on=b.dataset[attr]===v;b.classList.toggle('on',on);b.setAttribute('aria-checked',on)})}
function openUse(){
  show('oUse',true);
  $('oCno').value=use.cno||'';$('oCname').value=use.cname||'';$('oNote').value='';$('oDq').value='';
  if(use.dev)use.dev=devices.find(d=>d.id===use.dev.id)||null;
  setPurpose(use.purpose);setBilling(use.billing);showDev();
  $('custs').innerHTML=custList().map(c=>'<option value="'+esc(c.no)+'">'+esc(c.name)+'</option>').join('');
}
function setPurpose(p){use.purpose=p;setSeg('oPur','p',p);show('oCust',p==='customer');show('oRep',p==='repair');show('oNoteL',!!p);sayIn('oMsg','');if(p==='repair'&&!use.dev)findDev()}
function setBilling(b){use.billing=b;setSeg('oBill','b',b);
  const h=b==='invoice'?'An invoice request is created for accounting.':b==='foc'?'No invoice.':'';$('oBillH').textContent=h;show('oBillH',!!h)}
$('oPur').onclick=e=>{const b=e.target.closest('button[data-p]');if(b)setPurpose(b.dataset.p)};
$('oBill').onclick=e=>{const b=e.target.closest('button[data-b]');if(b){setBilling(b.dataset.b);sayIn('oMsg','')}};
// customer numbers used before, newest first, with the name last used for them
function custList(){const m=new Map();moves.forEach(x=>{if(x.customer_no&&!m.has(x.customer_no.toLowerCase()))m.set(x.customer_no.toLowerCase(),{no:x.customer_no,name:x.customer_name})});return [...m.values()]}
$('oCno').oninput=()=>{const c=custList().find(c=>c.no.toLowerCase()===$('oCno').value.trim().toLowerCase());if(c&&c.name&&!$('oCname').value)$('oCname').value=c.name};
// the repaired device: chosen from the device list (search or scan); a serial without a device card is allowed too
function showDev(){
  const d=use.dev;show('oDevSel',!!d||!!use.devSer);show('oDevFind',!d&&!use.devSer);
  $('oDevSel').innerHTML=d?'<div><b>'+esc(d.name)+'</b><div class="code">'+esc(['SN '+(d.serial||'–'),d.site,d.room].filter(Boolean).join(' · '))+'</div></div><button type="button" id="oDchg">Change</button>'
    :use.devSer?'<div><b>SN '+esc(use.devSer)+'</b><div class="code">No device card</div></div><button type="button" id="oDchg">Change</button>':'';
}
$('oDevSel').onclick=e=>{if(e.target.closest('#oDchg')){use.dev=null;use.devSer='';showDev();findDev();$('oDq').focus()}};
function findDev(){
  const q=$('oDq').value.trim().toLocaleLowerCase();
  const vis=devices.filter(d=>inB(d)&&(!outRow||!HASB||d.bereich===outRow.bereich||role==='admin'));
  const r=q?vis.filter(d=>[d.serial,d.name,d.manufacturer,d.site,d.room].join(' ').toLocaleLowerCase().includes(q)):vis.filter(d=>d.status==='in_repair');
  $('oDres').innerHTML=(!q&&r.length?'<p class="sub" style="margin:0 0 4px">Devices marked faulty / in repair:</p>':'')
    +r.slice(0,6).map(d=>'<button type="button" data-dev="'+esc(d.id)+'"><span>'+esc(d.name)+(d.serial?' · SN '+esc(d.serial):'')+'</span><small>'+esc([d.site,d.room].filter(Boolean).join(' · ')||'No location set')+'</small></button>').join('')
    +(q&&!r.length?'<p class="sub" style="margin:0 0 4px">No device found.</p>':'')
    +(q?'<button type="button" data-free="1"><span>Use serial no "'+esc($('oDq').value.trim())+'"</span><small>Device has no card in the app</small></button>':'');
}
$('oDq').oninput=findDev;
$('oDres').onclick=e=>{const b=e.target.closest('button');if(!b)return;
  if(b.dataset.dev){use.dev=devices.find(d=>d.id===b.dataset.dev)||null;use.devSer=''}else if(b.dataset.free){use.dev=null;use.devSer=$('oDq').value.trim()}
  sayIn('oMsg','');showDev()};
$('oDscan').onclick=()=>{unlockAudio();$('live').classList.add('top');openLive(t=>{
  const p=parseCode(t);const ser=(p.serial||'').trim()||(p.kind==='Other'?p.raw.trim():'');
  const d=ser?devices.find(x=>x.serial===ser):null;
  if(d){use.dev=d;use.devSer='';showDev()}else{$('oDq').value=ser||p.raw||'';findDev();sayIn('oMsg',ser?'No device card with serial '+ser+'. Pick one below or use the serial as it is.':'The code has no serial number. Type it in.','warn')}
  return false})};
// close the camera above the stock out sheet the normal way
new MutationObserver(()=>{if($('live').hidden)$('live').classList.remove('top')}).observe($('live'),{attributes:true,attributeFilter:['hidden']});
function readUse(){
  const u={purpose:use.purpose,cno:$('oCno').value.trim(),cname:$('oCname').value.trim(),billing:use.billing,dev:use.dev,devSer:use.devSer,note:$('oNote').value.trim()};
  const bad=t=>{sayIn('oMsg',t,'err');return null};
  if(!u.purpose)return bad('Choose what it is used for: sent to a customer or device repair.');
  if(u.purpose==='customer'){if(!u.cno){$('oCno').focus();return bad('Enter the customer number.')}if(!u.billing)return bad('Choose "Free of charge" or "To be invoiced".')}
  if(u.purpose==='repair'&&!u.dev&&!u.devSer)return bad('Choose the repaired device (search or scan its serial number).');
  return u;
}
async function takeOutFor(x,qty,serial,u){
  const ser=serial&&(x.serials||[]).includes(serial)?serial:'';const c=u.purpose==='customer';
  const {data,error}=await sb.rpc('take_out',{p_id:x.id,p_qty:qty,p_serial:ser,p_purpose:u.purpose,p_customer_no:c?u.cno:'',p_customer_name:c?u.cname:'',p_billing:c?u.billing:null,
    p_device_id:!c&&u.dev?u.dev.id:null,p_device_serial:!c&&!u.dev?u.devSer:'',p_note:u.note});
  if(error){const m=error.message;sayIn('oMsg',m.includes('NOT_ENOUGH')?'Only '+m.split('NOT_ENOUGH:')[1]+' in stock, cannot take out '+qty+'.':m.includes('NOT_IN_STOCK')?'This row no longer exists.':m.includes('SERIAL_NOT')?'This serial number is not in stock.':m.includes('DEVICE_NOT_FOUND')?'This device no longer exists. Choose it again.':'Could not take out: '+m,'err');loadStock();return false}
  const mv=Array.isArray(data)?data[0]:data;
  use={...use,...u,note:''};try{localStorage.setItem('inv.use',JSON.stringify({purpose:use.purpose,cno:use.cno,cname:use.cname,billing:use.billing,dev:use.dev?{id:use.dev.id}:null,devSer:use.devSer}))}catch(e){}
  lastAct={id:x.id,before:{...x},moveId:mv?.id};$('undoBtn').disabled=false;
  const left=(+x.qty||0)-mv.qty;
  say('Taken out: '+mv.qty+' × '+rowLabel(x)+' · '+(c?'customer '+u.cno+' · '+BILL[u.billing]+(u.billing==='invoice'?' (invoice request created)':''):'repair of '+(u.dev?u.dev.name+(u.dev.serial?' SN '+u.dev.serial:''):'SN '+u.devSer))+' · left '+left,left?'':'warn');
  if(c&&u.billing==='invoice'){const b=document.createElement('button');b.type='button';b.className='msgbtn';b.textContent='Invoice requests / email ›';b.onclick=goInv;$('msg').append(' ',b)}
  loadStock();loadMoves();return true;
}
// restore the device chosen last time once the device list is there
const fixUseDev=()=>{if(use.dev&&!use.dev.name)use.dev=devices.find(d=>d.id===use.dev.id)||null};

/* ---------- stock out log and invoice requests ---------- */
let invF='open';
// jump to the invoice request list (Team tab), e.g. from the message after a stock out
function goInv(){document.querySelector('#tabs button[data-t=set]').click();invF='open';document.querySelectorAll('#invChips button').forEach(x=>x.classList.toggle('on',x.dataset.s==='open'));renderInv();$('invBox').scrollIntoView({behavior:'smooth',block:'start'})}
async function loadMoves(){if(!HASM)return;const {data,error}=await fetchAll(()=>sb.from('stock_moves').select('*').order('created_at',{ascending:false}).order('id'));if(error){sayIn('invMsg','Could not load: '+error.message,'err');return}moves=data;renderInv();renderParts();aux()}
const mvWhat=x=>x.qty+' × '+(x.name||x.gtin||'Unnamed product');
const mvInfo=x=>[x.gtin&&x.name?x.gtin:'',x.lot?'lot '+x.lot:'',x.expiry?'exp. '+fmtDate(x.expiry):'',x.serial?'SN '+x.serial:''].filter(Boolean).join(' · ');
function renderInv(){
  if(!HASM)return;
  const all=moves.filter(x=>x.invoice_status&&inB(x)),open=all.filter(x=>x.invoice_status==='open');
  $('invN').textContent=open.length?open.length+' open':'';
  const rows=invF==='all'?all:all.filter(x=>x.invoice_status===invF);
  $('invList').innerHTML=rows.length?rows.map(x=>'<div class="mv" data-id="'+esc(x.id)+'"><div class="h"><span>Customer '+esc(x.customer_no)+(x.customer_name?' · '+esc(x.customer_name):'')+bTag(x)+'</span><span class="st '+esc(x.invoice_status)+'">'+esc(IST[x.invoice_status])+'</span></div>'
    +'<div>'+esc(mvWhat(x))+'</div><div class="code">'+esc(mvInfo(x))+'</div>'
    +'<div class="meta">'+esc(fmtDate(x.created_at))+' · '+esc(who(x.created_by)||'–')+(x.note?' · '+esc(x.note):'')+'</div>'
    +(x.invoice_no||x.invoice_note?'<div class="meta">'+esc([x.invoice_no?'Invoice '+x.invoice_no:'',x.invoice_note].filter(Boolean).join(' · '))+'</div>':'')
    +(x.invoice_at?'<div class="meta">'+esc(IST[x.invoice_status])+' '+esc(fmtDate(x.invoice_at))+(x.invoice_by?' by '+esc(who(x.invoice_by)):'')+'</div>':'')
    +'<div class="row">'+(x.invoice_status==='open'?'<button type="button" data-is="sent">Sent to accounting</button>':'')
    +(x.invoice_status==='open'||x.invoice_status==='sent'?'<input data-ino placeholder="Invoice no" aria-label="Invoice number" value="'+esc(x.invoice_no)+'"><button type="button" class="pri" data-is="invoiced">Invoiced</button><button type="button" data-is="cancelled">Cancel request</button>':'<button type="button" data-is="open">Reopen</button>')
    +'</div></div>').join('')
    :'<div class="empty">'+(invF==='open'?'No open invoice requests.':'Nothing here.')+'</div>';
}
$('invChips').onclick=e=>{const b=e.target.closest('button[data-s]');if(!b)return;invF=b.dataset.s;document.querySelectorAll('#invChips button').forEach(x=>x.classList.toggle('on',x===b));renderInv()};
$('invList').onclick=async e=>{const b=e.target.closest('button[data-is]');if(!b)return;const el=b.closest('.mv'),x=moves.find(m=>m.id===el.dataset.id);if(!x)return;
  const st=b.dataset.is,upd={invoice_status:st,invoice_by:me.id,invoice_at:new Date().toISOString()};
  const ino=el.querySelector('[data-ino]');if(ino)upd.invoice_no=ino.value.trim();
  if(st==='cancelled'){const why=prompt('Why is no invoice needed? (optional)','');if(why===null)return;if(why.trim())upd.invoice_note=why.trim()}
  b.disabled=true;const {error}=await sb.from('stock_moves').update(upd).eq('id',x.id);b.disabled=false;
  sayIn('invMsg',error?'Could not save: '+error.message:'',error?'err':'');if(!error){Object.assign(x,upd);renderInv()}};
// Opens the phone's email app with every open request listed; nothing is sent automatically.
$('invMail').onclick=async()=>{const o=moves.filter(x=>x.invoice_status==='open'&&inB(x));if(!o.length){sayIn('invMsg','No open invoice requests.','warn');return}
  const body='Please invoice the following items:\n\n'+o.map((x,i)=>(i+1)+'. Customer '+x.customer_no+(x.customer_name?' ('+x.customer_name+')':'')+'\n   '+mvWhat(x)+(mvInfo(x)?' · '+mvInfo(x):'')+'\n   Taken out '+fmtDate(x.created_at)+' by '+(who(x.created_by)||'–')+(x.note?' · '+x.note:'')).join('\n\n')+'\n\nService Tool';
  location.href='mailto:'+encodeURIComponent(CFG.accountingEmail||'')+'?subject='+encodeURIComponent('Invoice requests '+fmtDate(today())+' ('+o.length+')')+'&body='+encodeURIComponent(body);
  setTimeout(()=>{if(confirm('Mark these '+o.length+' requests as "Sent to accounting"?')){sb.from('stock_moves').update({invoice_status:'sent',invoice_by:me.id,invoice_at:new Date().toISOString()}).in('id',o.map(x=>x.id)).eq('invoice_status','open').then(({error})=>{sayIn('invMsg',error?'Could not save: '+error.message:o.length+' requests marked as sent.',error?'err':'');loadMoves()})}},800)};
$('xMoves').onclick=()=>{const vis=moves.filter(inB);if(!vis.length){sayIn('invMsg','Nothing to export yet.','warn');return}
  const rows=[[...(HASB?['Bereich']:[]),'Date','Product name','GTIN / code','Lot','Expiry','Serial no','Qty','From location','Used for','Customer no','Customer name','Billing','Device','Device serial no','Note','Taken out by','Invoice status','Invoice no','Invoice note']]
    .concat(vis.map(x=>[...(HASB?[x.bereich]:[]),String(x.created_at||'').slice(0,16).replace('T',' '),x.name,x.gtin,x.lot,fmtDate(x.expiry),x.serial,x.qty,x.location,PUR[x.purpose]||x.purpose,x.customer_no,x.customer_name,BILL[x.billing]||'',x.device_name,x.device_serial,x.note,who(x.created_by),IST[x.invoice_status]||'',x.invoice_no,x.invoice_note]));
  download('stock-out'+bSuf()+'-'+today()+'.xlsx',Sheet.writeXlsx([{name:'Stock out',rows,widths:[...(HASB?[9]:[]),17,32,18,14,12,16,6,14,16,14,24,15,24,16,24,18,18,14,24]}]),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')};
// device page: parts taken out of stock for this device
function renderParts(){
  if(!HASM||!cur){show('partsBox',false);return}
  const r=moves.filter(x=>x.device_id===cur.id||(!x.device_id&&x.device_serial&&cur.serial&&x.device_serial===cur.serial));
  show('partsBox',r.length>0);
  $('partsList').innerHTML=r.map(x=>'<div class="mv"><div class="h"><span>'+esc(mvWhat(x))+'</span><span class="meta">'+esc(fmtDate(x.created_at))+'</span></div><div class="code">'+esc(mvInfo(x))+'</div><div class="meta">'+esc(who(x.created_by)||'–')+(x.note?' · '+esc(x.note):'')+'</div></div>').join('');
}

/* ---------- edit a counted row afterwards ---------- */
let edRow=null;
function openEdit(x){
  edRow=x;hideCard();pending=null;closeOut();sayIn('eMsg','');
  $('edTitle').textContent='Edit: '+rowLabel(x);
  $('eName').value=x.name||'';$('eGtin').value=x.gtin||'';$('eLoc').value=x.location||'';$('eLot').value=x.lot||'';$('eExp').value=x.expiry||'';
  $('eSer').value=(x.serials||[]).join(', ');$('eQty').value=x.qty;$('eNote').value=x.note||'';
  $('eBer').innerHTML=bOpts(x.bereich||newB());show('eBerL',HASB&&myB.length>1);
  $('edCard').hidden=false;$('edBg').hidden=false;
}
function closeEdit(){$('edCard').hidden=true;$('edBg').hidden=true;edRow=null}
$('edBg').onclick=closeEdit;$('eCancel').onclick=closeEdit;
$('edCard').addEventListener('click',e=>{const b=e.target.closest('[data-eq]');if(!b)return;$('eQty').value=Math.max(0,(parseInt($('eQty').value)||0)+ +b.dataset.eq)});
$('edCard').onsubmit=async e=>{e.preventDefault();if(!edRow)return;const x=edRow;const before={...x,serials:[...(x.serials||[])]};
  const row={name:$('eName').value.trim(),gtin:normGtin($('eGtin').value),location:$('eLoc').value.trim(),lot:$('eLot').value.trim(),expiry:$('eExp').value||null,
    serials:splitSerials($('eSer').value),qty:parseInt($('eQty').value,10),note:$('eNote').value.trim(),counted_by:me.id,updated_at:new Date().toISOString()};
  if(HASB)row.bereich=myB.length>1?$('eBer').value:x.bereich;
  if(!row.name&&!row.gtin){sayIn('eMsg','Product name or code is required.','err');return}
  if(!Number.isInteger(row.qty)||row.qty<0){sayIn('eMsg','Quantity must be a whole number (0 or more).','err');return}
  if(row.serials.length>row.qty){sayIn('eMsg','There are '+row.serials.length+' serial numbers but the quantity is '+row.qty+'. Raise the quantity or remove serial numbers.','err');return}
  const {error}=await sb.from('stock_items').update(row).eq('id',x.id);
  if(error){sayIn('eMsg',/stock_items_key|duplicate key/.test(error.message)?'This product is already in the list with the same location, lot and expiry'+(HASB?' in '+row.bereich:'')+'. Change one of them, or correct that row instead.':'Could not save: '+error.message,'err');return}
  if(row.gtin&&row.name&&products[row.gtin]!==row.name){await sb.from('products').upsert({gtin:row.gtin,name:row.name},{onConflict:'gtin'});products[row.gtin]=row.name}
  lastAct={id:x.id,before};$('undoBtn').disabled=false;
  closeEdit();say('Saved: '+rowLabel(row)+' · '+(row.location||'no location')+' · qty '+row.qty);loadStock()};

let delFn=null;
function confirmDel(text,fn){$('dlgText').textContent=text;delFn=fn;$('dlg').hidden=false}
$('dlgNo').onclick=()=>{$('dlg').hidden=true;delFn=null};
$('dlgYes').onclick=async()=>{$('dlg').hidden=true;const f=delFn;delFn=null;if(f)await f()};
$('list').onclick=async e=>{const b=e.target.closest('button[data-a]');if(!b)return;const x=stock.find(s=>s.id===b.dataset.id);if(!x)return;
  if(b.dataset.a==='e'){openEdit(x);return}
  if(b.dataset.a==='d'){confirmDel('"'+(x.name||x.gtin)+'" ('+(x.location||'no location')+', '+x.qty+' units) be deleted?',async()=>{const r=await sb.from('stock_items').delete().eq('id',x.id);say(r.error?'Could not delete: '+r.error.message:'Deleted.',r.error?'err':'');loadStock()});return}
  const n=Math.max(0,(+x.qty||0)+(b.dataset.a==='p'?1:-1));lastAct={id:x.id,before:{...x}};$('undoBtn').disabled=false;
  x.qty=n;renderStock();const r=await sb.from('stock_items').update({qty:n,counted_by:me.id,updated_at:new Date().toISOString()}).eq('id',x.id);if(r.error)say('Could not save: '+r.error.message,'err');loadStock()};

/* ================= EXPORT ================= */
function csvCell(v){v=String(v??'');return /[;"\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}
const toCsv=r=>'﻿sep=;\r\n'+r.map(l=>l.map(csvCell).join(';')).join('\r\n');
function download(name,data,type){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000)}
const KIND={maintenance:'Scheduled maintenance',repair:'Fault / repair',calibration:'Calibration',inspection:'Safety inspection',installation:'Installation'};
const RES={ok:'Passed',limited:'Limited use',failed:'Not fit for use'};
const STAT={active:'In service',in_repair:'Faulty / in repair',retired:'Retired'};
const bSuf=()=>HASB&&selB!=='all'?'-'+selB:'';
// One Excel file: every row (with location, lot, expiry) plus a sheet with the total per product across all locations
$('csvBtn').onclick=()=>{const vis=stock.filter(inB);if(!vis.length){say('Nothing to export.','warn');return}
  const B=HASB?['Bereich']:[],rows=[[...B,'Location','Product name','GTIN / code','Lot','Expiry','Serial no','Qty','Note','Counted by','Last updated']].concat(vis.map(x=>[...(HASB?[x.bereich]:[]),x.location,x.name,x.gtin,x.lot,fmtDate(x.expiry),(x.serials||[]).join(', '),+x.qty||0,x.note,who(x.counted_by),String(x.updated_at||'').slice(0,16).replace('T',' ')]));
  const m={};vis.forEach(x=>{const k=(HASB?x.bereich+'|':'')+(x.gtin||x.name);m[k]=m[k]||{b:x.bereich,name:x.name,gtin:x.gtin,qty:0,locs:new Set(),exp:''};m[k].qty+=+x.qty||0;if(x.location)m[k].locs.add(x.location);if(x.expiry&&(!m[k].exp||x.expiry<m[k].exp))m[k].exp=x.expiry});
  const tot=[[...B,'Product name','GTIN / code','Total qty','Earliest expiry','Locations']].concat(Object.values(m).map(v=>[...(HASB?[v.b]:[]),v.name,v.gtin,v.qty,fmtDate(v.exp),[...v.locs].join(', ')]));
  download('stock'+bSuf()+'-'+today()+'.xlsx',Sheet.writeXlsx([{name:'Stock',rows,widths:[...(HASB?[9]:[]),16,32,18,14,12,20,8,24,18,17]},{name:'Product totals',rows:tot,widths:[...(HASB?[9]:[]),32,18,10,14,40]}]),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')};
$('xDev').onclick=()=>download('devices'+bSuf()+'-'+today()+'.csv',toCsv([[...(HASB?['Bereich']:[]),'Device','Manufacturer','Serial no','GTIN','Customer / site','Department / room','Installation','Service interval (months)','Next service','Status','Note']].concat(devices.filter(inB).map(d=>[...(HASB?[d.bereich]:[]),d.name,d.manufacturer,d.serial,d.gtin,d.site,d.room,d.installed_on,d.service_interval_months,d.next_service_on,STAT[d.status]||d.status,d.note]))),'text/csv');
$('xRec').onclick=async()=>{sayIn('xMsg','Preparing…');const {data,error}=await sb.from('service_records').select('*').order('done_on',{ascending:false}).limit(20000);if(error){sayIn('xMsg',error.message,'err');return}
  const dm={};devices.filter(inB).forEach(d=>dm[d.id]=d);
  download('service-records'+bSuf()+'-'+today()+'.csv',toCsv([[...(HASB?['Bereich']:[]),'Date','Device','Serial no','Customer / site','Work type','Result','Work done','Technician','Next service']].concat(data.filter(r=>dm[r.device_id]).map(r=>{const d=dm[r.device_id];return [...(HASB?[d.bereich]:[]),r.done_on,d.name,d.serial,d.site,KIND[r.kind]||r.kind,RES[r.result]||r.result,r.summary,who(r.technician),r.next_service_on]}))),'text/csv');sayIn('xMsg','')};
$('xAll').onclick=async()=>{sayIn('xMsg','Preparing backup…');const out={created:new Date().toISOString()};
  for(const t of ['profiles','products','stock_items','devices','service_records','service_files']){const {data,error}=await sb.from(t).select('*').limit(50000);if(error){sayIn('xMsg',t+': '+error.message,'err');return}out[t]=data}
  download('full-backup-'+today()+'.json',JSON.stringify(out,null,1),'application/json');
  sayIn('xMsg','Backup downloaded. Protocol files themselves stay on the server; the backup lists them.')};

/* ================= LIVE CAMERA ================= */
let stream=null,scanning=false,lastText='',lastAt=0,zr=null,onScan=null;
const cv=document.createElement('canvas');
let bd=null;
async function getDetector(){if(bd!==null)return bd;bd=false;if('BarcodeDetector' in window){try{const sup=await BarcodeDetector.getSupportedFormats();const f=sup.filter(x=>WANT.includes(x));if(f.includes('data_matrix'))bd=new BarcodeDetector({formats:f})}catch(e){}}return bd}
function zxReader(){if(zr||!window.ZXing)return zr;const Z=window.ZXing,F=Z.BarcodeFormat,h=new Map();h.set(Z.DecodeHintType.POSSIBLE_FORMATS,[F.DATA_MATRIX,F.CODE_128,F.EAN_13,F.EAN_8,F.QR_CODE,F.UPC_A,F.CODE_39,F.ITF]);h.set(Z.DecodeHintType.TRY_HARDER,true);zr=new Z.MultiFormatReader();zr.setHints(h);return zr}
async function openLive(cb){
  onScan=cb;
  if(!navigator.mediaDevices?.getUserMedia){alertMsg('This browser does not support the camera. Open it in Chrome.');return}
  $('live').hidden=false;$('lmsg').textContent='Starting camera…';
  try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false})}
  catch(e){$('live').hidden=true;alertMsg(e.name==='NotAllowedError'?'Camera permission was denied. Allow the camera via the lock icon in the address bar and try again.':'Could not open the camera: '+(e.message||e.name));return}
  const v=$('vid');v.srcObject=stream;try{await v.play()}catch(e){}
  try{const c=stream.getVideoTracks()[0].getCapabilities?.();$('torch').hidden=!(c&&c.torch)}catch(e){}
  $('lmsg').textContent='Hold the barcode inside the frame';scanning=true;loop();
}
function alertMsg(t){if(!$('tDev').hidden)sayIn('dMsg',t,'err');else say(t,'err')}
function closeLive(){scanning=false;$('lmode').hidden=true;if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}$('live').hidden=true}
async function loop(){
  const v=$('vid');
  while(scanning){
    await new Promise(r=>setTimeout(r,120));
    if(!scanning||v.readyState<2)continue;
    let text='';
    const W=v.videoWidth,H=v.videoHeight,side=Math.min(W,H)*.8;
    cv.width=Math.min(900,side);cv.height=cv.width;
    cv.getContext('2d',{willReadFrequently:true}).drawImage(v,(W-side)/2,(H-side)/2*0.85,side,side,0,0,cv.width,cv.height);
    const d=await getDetector();
    if(d){try{const r=await d.detect(cv);if(r.length){r.sort((a,b)=>score(b.rawValue)-score(a.rawValue));text=r[0].rawValue}}catch(e){}}
    else{const z=zxReader();if(z){try{text=z.decode(new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(cv)))).getText()}catch(e){}}}
    if(!text)continue;
    const now=Date.now();if(text===lastText&&now-lastAt<2500)continue;lastText=text;lastAt=now;
    beep();const vf=document.querySelector('.vf');vf.classList.add('hit');setTimeout(()=>vf.classList.remove('hit'),400);
    const keep=onScan&&onScan(text,true);
    if(keep){$('lmsg').textContent=$('msg').textContent||'Added';continue}
    closeLive();return;
  }
}
let ac=null;function beep(){try{navigator.vibrate?.(80)}catch(e){}try{ac=ac||new (window.AudioContext||window.webkitAudioContext)();const o=ac.createOscillator(),g=ac.createGain();o.frequency.value=1800;g.gain.value=.15;o.connect(g);g.connect(ac.destination);o.start();o.stop(ac.currentTime+.09)}catch(e){}}
function unlockAudio(){try{ac=ac||new (window.AudioContext||window.webkitAudioContext)()}catch(e){}}
$('scanBtn').onclick=()=>{unlockAudio();$('lmode').textContent=mode==='out'?'STOCK OUT':'STOCK IN';$('lmode').classList.toggle('in',mode!=='out');$('lmode').hidden=false;openLive(t=>scanned(t))};
$('liveClose').onclick=closeLive;
$('photoBtn').onclick=()=>{closeLive();$('cam').value='';$('cam').click()};
$('cam').onchange=async e=>{const f=e.target.files[0];if(!f)return;alertMsg('');
  try{const {text}=await readPhoto(f);if(text)onScan&&onScan(text,false);else alertMsg('No barcode found in the photo.')}catch(err){alertMsg(err.message||'Read error')}};
let torchOn=false;$('torch').onclick=async()=>{try{torchOn=!torchOn;await stream.getVideoTracks()[0].applyConstraints({advanced:[{torch:torchOn}]})}catch(e){}};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&scanning)closeLive()});

/* ================= DEVICES ================= */
let dFilter='all',cur=null,newFiles=[],recs=[],recFm={},recEdit=null;
async function loadDevices(){const {data,error}=await fetchAll(()=>sb.from('devices').select('*').order('next_service_on',{ascending:true,nullsFirst:false}).order('id'));if(error){sayIn('dMsg','Could not load devices: '+error.message,'err');return}devices=data;fixUseDev();renderDevices();aux()}
function dueClass(d){if(!d||d.status==='retired')return'';const t=today();if(d.next_service_on<t)return'bad';return d.next_service_on<=addMonths(t,1)?'soon':'ok'}
function renderDevices(){
  const vis=devices.filter(inB),act=vis.filter(d=>d.status!=='retired');
  $('dAll').textContent=act.length;$('dSoon').textContent=act.filter(d=>dueClass(d)==='soon').length;$('dLate').textContent=act.filter(d=>dueClass(d)==='bad').length;
  $('sites').innerHTML=[...new Set(vis.map(d=>d.site).filter(Boolean))].map(x=>'<option value="'+esc(x)+'">').join('');
  const q=$('dq').value.trim().toLocaleLowerCase();
  let rows=vis.filter(d=>!q||[d.name,d.manufacturer,d.serial,d.gtin,d.site,d.room,...Object.values(d.extra||{})].join(' ').toLocaleLowerCase().includes(q));
  if(dFilter==='soon')rows=rows.filter(d=>dueClass(d)==='soon');if(dFilter==='late')rows=rows.filter(d=>dueClass(d)==='bad');if(dFilter==='repair')rows=rows.filter(d=>d.status==='in_repair');
  if(!vis.length){$('dList').innerHTML='<div class="empty"><b>No devices yet'+(HASB&&selB!=='all'?' in '+esc(selB):'')+'.</b><br>Scan a device barcode or press "Add new device".</div>';return}
  if(!rows.length){$('dList').innerHTML='<div class="empty">No devices match this filter.</div>';return}
  $('dList').innerHTML=rows.map(d=>{const c=dueClass(d);return '<div class="dev" data-id="'+esc(d.id)+'" role="button" tabindex="0"><div><span class="nm">'+esc(d.name)+'</span>'+bTag(d)+(d.status==='in_repair'?' <span class="badge" style="color:var(--red)">Faulty</span>':d.status==='retired'?' <span class="badge">Retired</span>':'')+'<div class="meta">'+esc([d.site,d.room].filter(Boolean).join(' · ')||'No location set')+'</div><div class="code">'+esc(d.serial?'SN '+d.serial:'')+(d.manufacturer?' · '+esc(d.manufacturer):'')+'</div></div><div style="text-align:right">'+(d.next_service_on?'<span class="exp '+c+'">'+fmtDate(d.next_service_on)+'</span><div class="meta">next service</div>':'<span class="meta">no service date</span>')+'</div></div>'}).join('');
}
$('dq').oninput=renderDevices;
$('dChips').onclick=e=>{const b=e.target.closest('button[data-f]');if(!b)return;dFilter=b.dataset.f;document.querySelectorAll('#dChips button').forEach(x=>x.classList.toggle('on',x===b));renderDevices()};
$('dList').onclick=e=>{const r=e.target.closest('.dev');if(r)openDevice(devices.find(d=>d.id===r.dataset.id))};
$('dList').onkeydown=e=>{if(e.key==='Enter'){const r=e.target.closest('.dev');if(r)openDevice(devices.find(d=>d.id===r.dataset.id))}};
$('devNew').onclick=()=>openDevice(null,{});
$('devScan').onclick=()=>{unlockAudio();openLive(t=>{handleDeviceCode(t);return false})};
function handleDeviceCode(text){
  const p=parseCode(text);const ser=(p.serial||'').trim(),g=(p.gtin||'').trim();
  let d=ser?devices.find(x=>x.serial===ser&&(!g||!x.gtin||x.gtin===g)):null;
  if(!d&&!ser&&p.raw)d=devices.find(x=>x.serial===p.raw.trim());
  if(d){openDevice(d);return}
  sayIn('dMsg',ser?'No device with this serial number yet. You can add it as a new device.':'The code has no serial number. Type it in by hand.','warn');
  openDevice(null,{gtin:g,serial:ser||(p.kind==='Other'?p.raw:''),name:products[g]||''});
}
function openDevice(d,pre){recEdit=null;
  cur=d;show('devList',false);show('devDetail',true);scrollTo(0,0);
  const v=d||pre||{};
  $('ddTitle').textContent=d?d.name:'New device';$('ddSub').textContent=d?[HASB?d.bereich:'',d.site,d.room].filter(Boolean).join(' · '):'Fill in the details and save; then you can add service records.';
  $('dName').value=v.name||'';$('dMan').value=v.manufacturer||'';$('dSer').value=v.serial||'';$('dGtin').value=v.gtin||'';$('dSite').value=v.site||'';$('dRoom').value=v.room||'';
  $('dInst').value=v.installed_on||'';$('dInt').value=v.service_interval_months||'';$('dNext').value=v.next_service_on||'';$('dStat').value=v.status||'active';$('dNote').value=v.note||'';$('dBer').innerHTML=bOpts(v.bereich||newB());
  const ex=Object.entries(v.extra||{});$('dExtra').hidden=!ex.length;$('dExtra').innerHTML=ex.length?'<b>From the customer list</b><dl>'+ex.map(([k,x])=>'<dt>'+esc(k)+'</dt><dd>'+esc(x)+'</dd>').join('')+'</dl>':'';
  $('dSave').textContent=d?'Save changes':'Save device';show('dDel',!!d&&role==='admin');show('histBox',!!d);show('recForm',false);
  if(d)loadRecords();else $('dName').focus();
  renderParts();
}
$('devBack').onclick=()=>{cur=null;recEdit=null;show('recForm',false);show('devDetail',false);show('devList',true);sayIn('dMsg','')};
$('devForm').onsubmit=async e=>{e.preventDefault();
  const row={name:$('dName').value.trim(),manufacturer:$('dMan').value.trim(),serial:$('dSer').value.trim(),gtin:$('dGtin').value.trim(),site:$('dSite').value.trim(),room:$('dRoom').value.trim(),
    installed_on:$('dInst').value||null,service_interval_months:parseInt($('dInt').value)||null,next_service_on:$('dNext').value||null,status:$('dStat').value,note:$('dNote').value.trim()};
  if(HASB)row.bereich=myB.length>1?$('dBer').value:(cur?.bereich||newB());
  if(!row.next_service_on&&row.installed_on&&row.service_interval_months)row.next_service_on=addMonths(row.installed_on,row.service_interval_months);
  const r=cur?await sb.from('devices').update(row).eq('id',cur.id).select().single():await sb.from('devices').insert(row).select().single();
  if(r.error){sayIn('dMsg',r.error.message.includes('devices_gtin_serial')?'A device with this serial number already exists.':'Could not save: '+r.error.message,'err');show('devList',true);show('devDetail',false);return}
  await loadDevices();openDevice(devices.find(x=>x.id===r.data.id)||r.data);$('ddSub').textContent='Saved. '+$('ddSub').textContent};
$('dDel').onclick=()=>confirmDel('"'+cur.name+'" and all its service records? This cannot be undone.',async()=>{const r=await sb.from('devices').delete().eq('id',cur.id);if(r.error){alert(r.error.message);return}$('devBack').onclick();loadDevices()});

async function loadRecords(){
  if(!cur)return;
  const [{data:rs},{data:files}]=await Promise.all([sb.from('service_records').select('*').eq('device_id',cur.id).order('done_on',{ascending:false}),sb.from('service_files').select('*').eq('device_id',cur.id)]);
  recs=rs||[];const fm={};(files||[]).forEach(f=>{(fm[f.record_id||'none']=fm[f.record_id||'none']||[]).push(f)});recFm=fm;
  $('recList').innerHTML=recs.length?recs.map(r=>'<div class="rec"><div class="h"><span>'+esc(fmtDate(r.done_on))+' · '+esc(KIND[r.kind]||r.kind)+'</span><span class="exp '+(r.result==='ok'?'ok':r.result==='limited'?'soon':'bad')+'">'+esc(RES[r.result]||r.result)+'</span></div>'
    +(r.summary?'<p style="margin:6px 0;white-space:pre-wrap">'+esc(r.summary)+'</p>':'')+'<div class="code">'+esc(who(r.technician))+(r.next_service_on?' · next service '+esc(fmtDate(r.next_service_on)):'')+'</div>'
    +((fm[r.id]||[]).length?'<div class="files">'+fm[r.id].map(f=>'<button type="button" data-path="'+esc(f.path)+'">'+esc(f.file_name)+'</button>').join('')+'</div>':'')
    +'<div class="files"><button type="button" data-redit="'+esc(r.id)+'">Edit</button>'+(role==='admin'?'<button type="button" data-rdel="'+esc(r.id)+'">Delete</button>':'')+'</div></div>').join('')
    :'<div class="empty">No service records for this device yet.</div>';
}
$('recList').onclick=async e=>{
  const ed=e.target.closest('button[data-redit]');if(ed){const x=recs.find(r=>r.id===ed.dataset.redit);if(x)openRec(x);return}
  const dl=e.target.closest('button[data-rdel]');if(dl){const x=recs.find(r=>r.id===dl.dataset.rdel);if(x)confirmDel('Service record of '+fmtDate(x.done_on)+' ('+(KIND[x.kind]||x.kind)+') and its protocol files? This cannot be undone.',async()=>{
    const paths=(recFm[x.id]||[]).map(f=>f.path);const d=await sb.from('service_records').delete().eq('id',x.id);if(d.error){alert('Could not delete: '+d.error.message);return}
    if(paths.length)await sb.storage.from('protocols').remove(paths);if(recEdit?.id===x.id){recEdit=null;show('recForm',false)}await syncNext();await loadRecords()});return}
  const b=e.target.closest('button[data-path]');if(!b)return;b.disabled=true;const {data,error}=await sb.storage.from('protocols').createSignedUrl(b.dataset.path,600);b.disabled=false;if(error){alert('Could not open the file: '+error.message);return}window.open(data.signedUrl,'_blank')};
// Open the service record form: x = an existing record to edit, or nothing for a new one
function openRec(x){
  recEdit=x||null;newFiles=[];renderFiles();
  if(x){$('rDate').value=x.done_on||'';$('rKind').value=x.kind;$('rRes').value=x.result;$('rSum').value=x.summary||'';$('rNext').value=x.next_service_on||''}
  $('rSave').textContent=x?'Save changes':'Save service record';show('recForm',true);$('recForm').scrollIntoView({block:'start',behavior:'smooth'});$('rSum').focus({preventScroll:true});
}
// After a record was edited or deleted: the device's next service follows its latest record
async function syncNext(){
  const {data}=await sb.from('service_records').select('done_on,next_service_on').eq('device_id',cur.id).order('done_on',{ascending:false}).order('created_at',{ascending:false}).limit(1);
  const l=data?.[0];if(!l)return;
  const n=l.next_service_on||(cur.service_interval_months?addMonths(l.done_on,cur.service_interval_months):null);
  if(n&&n!==cur.next_service_on)await sb.from('devices').update({next_service_on:n}).eq('id',cur.id);
  await loadDevices();cur=devices.find(x=>x.id===cur.id)||cur;$('dNext').value=cur.next_service_on||'';
}
$('recNew').onclick=()=>{openRec(null);$('rDate').value=today();$('rKind').value='maintenance';$('rRes').value='ok';$('rSum').value='';$('rNext').value=cur.service_interval_months?addMonths(today(),cur.service_interval_months):'';show('recForm',true);$('rSum').focus()};
$('rDate').onchange=()=>{if(cur?.service_interval_months&&$('rDate').value)$('rNext').value=addMonths($('rDate').value,cur.service_interval_months)};
$('rCancel').onclick=()=>{recEdit=null;show('recForm',false)};
$('rCam').onclick=()=>{$('rCamIn').value='';$('rCamIn').click()};
$('rPick').onclick=()=>{$('rPickIn').value='';$('rPickIn').click()};
$('rCamIn').onchange=async e=>{for(const f of e.target.files)newFiles.push(await shrink(f));renderFiles()};
$('rPickIn').onchange=async e=>{for(const f of e.target.files){if(f.size>20*1024*1024){alert(f.name+' 20 MB\' is larger than 20 MB.');continue}newFiles.push(f.type.startsWith('image/')?await shrink(f):f)}renderFiles()};
function renderFiles(){$('rFiles').innerHTML=newFiles.map((f,i)=>'<button type="button" data-i="'+i+'">'+esc(f.name)+' ✕</button>').join('')}
$('rFiles').onclick=e=>{const b=e.target.closest('button[data-i]');if(b){newFiles.splice(+b.dataset.i,1);renderFiles()}};
async function shrink(file){try{const img=await loadImg(file);const k=Math.min(1,2200/Math.max(img.naturalWidth,img.naturalHeight));const c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*k);c.height=Math.round(img.naturalHeight*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.82));return new File([b],'protocol-'+Date.now()+'.jpg',{type:'image/jpeg'})}catch(e){return file}}
$('recForm').onsubmit=async e=>{e.preventDefault();$('rSave').disabled=true;$('rSave').textContent='Saving…';
  try{
    const rec={device_id:cur.id,done_on:$('rDate').value,kind:$('rKind').value,result:$('rRes').value,summary:$('rSum').value.trim(),next_service_on:$('rNext').value||null};
    const editing=recEdit;
    const {data:r,error}=editing?await sb.from('service_records').update(rec).eq('id',editing.id).select().single():await sb.from('service_records').insert(rec).select().single();if(error)throw error;
    for(const f of newFiles){
      const safe=f.name.normalize('NFKD').replace(/[^\w.\-]+/g,'_').slice(-80);
      const path=cur.id+'/'+r.id+'/'+Date.now()+'-'+safe;
      const up=await sb.storage.from('protocols').upload(path,f,{contentType:f.type||'application/octet-stream'});if(up.error)throw up.error;
      const ins=await sb.from('service_files').insert({record_id:r.id,device_id:cur.id,path,file_name:f.name,mime:f.type||''});if(ins.error)throw ins.error;
    }
    if(!editing&&cur.status==='in_repair'&&rec.result==='ok')await sb.from('devices').update({status:'active'}).eq('id',cur.id);
    if(editing)await syncNext();
    recEdit=null;show('recForm',false);newFiles=[];await loadDevices();cur=devices.find(x=>x.id===cur.id)||cur;$('dNext').value=cur.next_service_on||'';$('dStat').value=cur.status;await loadRecords();
  }catch(err){alert('Could not save: '+(err.message||err))}
  $('rSave').disabled=false;$('rSave').textContent=recEdit?'Save changes':'Save service record'};

/* ================= IMPORT (customer lists as Excel / CSV) ================= */
// Customers upload the lists they already keep; we map their columns onto our fields, check every row,
// then write our own clean copy into stock_items / devices. Columns we have no field for are kept in "extra".
const nrm=s=>String(s??'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/ı/g,'i').replace(/ß/g,'ss').replace(/[^a-z0-9]+/g,' ').trim();
const IMPF={
  stock:{title:'Import stock list',table:'stock_items',defL:'Location for rows without one',defK:'location',fields:[
    {k:'location',l:'Location / shelf',syn:['location','loc','shelf','storage','storage location','bin','lagerort','lagerplatz','lager','regal','standort','fach','ort','depo','raf','konum','yer','lokasyon','depo yeri']},
    {k:'name',l:'Product name',req:'Name or code',syn:['product name','product','name','description','article','item','item name','material','artikel','artikelbezeichnung','bezeichnung','produkt','produktname','beschreibung','urun','urun adi','malzeme','malzeme adi','tanim','aciklama']},
    {k:'gtin',l:'GTIN / product code',req:'Name or code',syn:['gtin','ean','ean code','barcode','bar code','code','product code','upc','udi','udi di','ref','ref no','article number','artikelnummer','artikel nr','art nr','artnr','sku','pzn','barkod','kod','urun kodu','gtin code']},
    {k:'lot',l:'Lot / batch',syn:['lot','lot no','lot number','batch','batch no','batch number','charge','chargennummer','charge nr','chargen nr','los','losnummer','parti','parti no','lot numarasi']},
    {k:'expiry',l:'Expiry date',syn:['expiry','expiry date','exp','exp date','expiration','expiration date','best before','use by','verfall','verfallsdatum','verfalldatum','ablaufdatum','ablauf','haltbarkeit','haltbar bis','mhd','skt','son kullanma','son kullanma tarihi','son kul tarihi']},
    {k:'serials',l:'Serial numbers',syn:['serial','serials','serial no','serial number','serial numbers','sn','s n','seriennummer','seriennummern','serien nr','seri no','seri numarasi','seri']},
    {k:'qty',l:'Quantity',syn:['qty','quantity','count','amount','stock','on hand','units','pcs','menge','anzahl','bestand','stuck','stk','istbestand','miktar','adet','stok','sayim']},
    {k:'note',l:'Note',syn:['note','notes','comment','comments','remark','remarks','bemerkung','bemerkungen','kommentar','notiz','hinweis','not','notlar','aciklamalar']}]},
  devices:{title:'Import device list',table:'devices',defL:'Customer / site for rows without one',defK:'site',fields:[
    {k:'name',l:'Device / model',req:'Required',syn:['device','device name','model','device model','name','equipment','asset','gerat','geratebezeichnung','geratename','geratetyp','bezeichnung','typ','type','modell','cihaz','cihaz adi','cihaz modeli','ekipman']},
    {k:'manufacturer',l:'Manufacturer',syn:['manufacturer','make','brand','vendor','producer','hersteller','marke','fabrikat','uretici','marka','imalatci']},
    {k:'serial',l:'Serial no',syn:['serial','serial no','serial number','sn','s n','seriennummer','serien nr','ser nr','fabriknummer','seri no','seri numarasi','seri']},
    {k:'gtin',l:'GTIN / product code',syn:['gtin','ean','udi','udi di','barcode','article number','artikelnummer','art nr','ref','ref no','product code','urun kodu','barkod']},
    {k:'site',l:'Customer / site',syn:['customer','client','site','hospital','clinic','facility','organisation','organization','kunde','kundenname','standort','einrichtung','klinik','krankenhaus','praxis','betreiber','musteri','musteri adi','hastane','kurum','firma','tesis']},
    {k:'room',l:'Department / room',syn:['room','department','dept','ward','unit','area','raum','abteilung','station','bereich','zimmer','oda','bolum','birim','departman']},
    {k:'installed_on',l:'Installed on',syn:['installed','installed on','installation','installation date','install date','commissioning','commissioning date','inbetriebnahme','installationsdatum','aufstellung','aufstelldatum','baujahr','kurulum','kurulum tarihi','devreye alma']},
    {k:'service_interval_months',l:'Service interval',syn:['interval','service interval','maintenance interval','inspection interval','intervall','wartungsintervall','prufintervall','stk intervall','periyot','bakim periyodu','bakim araligi','bakim periyodu ay']},
    {k:'last_service',l:'Last service (to calculate the next)',syn:['last service','last maintenance','last inspection','letzte wartung','letzte prufung','letzte stk','zuletzt gewartet','son bakim','son bakim tarihi']},
    {k:'next_service_on',l:'Next service',syn:['next service','next maintenance','next inspection','service due','due','due date','nachste wartung','nachste prufung','nachste stk','fallig','fallig am','wartung fallig','sonraki bakim','sonraki bakim tarihi','bakim tarihi']},
    {k:'status',l:'Status',syn:['status','state','condition','zustand','betriebszustand','durum']},
    {k:'note',l:'Note',syn:['note','notes','comment','remark','remarks','bemerkung','bemerkungen','kommentar','notiz','hinweis','not','notlar','aciklama']}]}
};
Object.values(IMPF).forEach(K=>K.fields.forEach(f=>{f.syn=[...new Set([nrm(f.l),...f.syn.map(nrm)])]}));
const IMP_COLS={stock_items:['id','bereich','location','name','gtin','lot','expiry','serials','qty','note','extra'],devices:['id','bereich','name','manufacturer','gtin','serial','site','room','installed_on','service_interval_months','next_service_on','status','note','extra']};
let imp=null;

function scoreHeader(h,f){let best=0;for(const s of f.syn){if(!s)continue;if(h===s)best=Math.max(best,200+s.length);else if((' '+h+' ').includes(' '+s+' '))best=Math.max(best,100+s.length);else if(s.length>=6&&h.includes(s))best=Math.max(best,50+s.length)}return best}
function autoMap(kind,hdr){
  const K=IMPF[kind],map={},used=new Set(),hn=hdr.map(nrm);
  let saved={};try{saved=JSON.parse(localStorage.getItem('imp.map.'+kind)||'{}')}catch(e){}
  K.fields.forEach(f=>map[f.k]=-1);
  hn.forEach((h,i)=>{const k=saved[h];if(h&&k&&map[k]===-1&&!used.has(i)){map[k]=i;used.add(i)}});
  const cand=[];K.fields.forEach(f=>{if(map[f.k]>=0)return;hn.forEach((h,i)=>{if(!h||used.has(i))return;const s=scoreHeader(h,f);if(s)cand.push([s,f.k,i])})});
  cand.sort((a,b)=>b[0]-a[0]).forEach(([s,k,i])=>{if(map[k]===-1&&!used.has(i)){map[k]=i;used.add(i)}});
  return map;
}
function guessHeader(rows){
  const w=Math.max(0,...rows.slice(0,30).map(r=>r.filter(Boolean).length));
  for(let i=0;i<Math.min(rows.length,15);i++){const r=rows[i]||[],n=r.filter(Boolean).length;if(n>=Math.max(2,Math.ceil(w*.5))&&r.filter(v=>v&&!/^[\d.,\-\/ ]+$/.test(v)).length>=Math.ceil(n*.6))return i}
  return 0;
}
const colL=i=>{let s='';i++;while(i){const m=(i-1)%26;s=String.fromCharCode(65+m)+s;i=Math.floor((i-1)/26)}return s};
const iso=(y,m,d)=>{const x=new Date(Date.UTC(y,m-1,d));return x.getUTCFullYear()===y&&x.getUTCMonth()===m-1&&x.getUTCDate()===d?y+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0'):null};
const lastDay=(y,m)=>new Date(Date.UTC(y,m,0)).getUTCDate();
function parseDate(v,endOfMonth){
  v=String(v||'').trim();if(!v)return '';let m;
  const yy=y=>y<100?2000+y:y;
  if((m=v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/)))return iso(+m[1],+m[2],+m[3]);
  if((m=v.match(/^(\d{1,2})[.\/\-](\d{1,2})[.\/\-](\d{2}|\d{4})\.?$/))){let d=+m[1],mo=+m[2];if(mo>12&&d<=12)[d,mo]=[mo,d];return iso(yy(+m[3]),mo,d)}
  if((m=v.match(/^(\d{4})[.\/\-](\d{1,2})$/))){const y=+m[1],mo=+m[2];return mo>=1&&mo<=12?iso(y,mo,endOfMonth?lastDay(y,mo):1):null}
  if((m=v.match(/^(\d{1,2})[.\/\-](\d{4}|\d{2})$/))){const y=yy(+m[2]),mo=+m[1];return mo>=1&&mo<=12?iso(y,mo,endOfMonth?lastDay(y,mo):1):null}
  if(/^\d{5}(\.\d+)?$/.test(v)&&+v>20000&&+v<80000){const d=new Date(Math.round((+v-25569)*864e5));return d.toISOString().slice(0,10)}
  return null;
}
function parseQty(v){
  v=String(v||'').replace(/[\s\u00a0']/g,'').replace(/(stk|pcs|st|adet|x)\.?$/i,'');if(!v)return '';
  if(/^\d{1,3}([.,]\d{3})+$/.test(v))return +v.replace(/[.,]/g,'');
  if(/^\d+([.,]0+)?$/.test(v))return parseInt(v,10);
  return null;
}
function parseInterval(v){
  const s=nrm(v);if(!s)return '';
  const W={'jahrlich':12,'yearly':12,'annual':12,'annually':12,'yillik':12,'halbjahrlich':6,'semiannual':6,'semi annual':6,'half yearly':6,'6 aylik':6,'vierteljahrlich':3,'quarterly':3,'quartalsweise':3,'3 aylik':3,'monatlich':1,'monthly':1,'aylik':1,'zweijahrlich':24,'2 jahrlich':24,'biennial':24,'every 2 years':24,'alle 2 jahre':24,'2 yillik':24};
  if(W[s])return W[s];
  const m=s.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);if(!m)return null;
  const n=parseFloat(m[1].replace(',','.')),u=m[2];
  const months=/^(y|yr|yrs|year|years|j|jahr|jahre|jahren|yil|sene)\b/.test(u)?n*12:/^(w|wk|week|weeks|woche|wochen|hafta)\b/.test(u)?n/4.345:n;
  const r=Math.round(months);return r>0&&r<=240?r:null;
}
function parseStatus(v){
  const s=nrm(v);if(!s)return '';
  if(/^(active|aktiv|aktif|in service|in betrieb|im einsatz|ok|in use|operational|kullanimda|calisiyor|faal)$/.test(s))return 'active';
  if(/(defe[ck]t|faulty|broken|in repair|repair|reparatur|out of order|ariza|arizali|tamir|bozuk|gesperrt)/.test(s))return 'in_repair';
  if(/(retired|ausgemustert|ausser betrieb|verschrottet|scrapped|decommissioned|disposed|hurda|kullanim disi|inaktiv|inactive)/.test(s))return 'retired';
  return null;
}
function normGtin(v){v=String(v||'').trim();const d=v.replace(/[\s\-]/g,'');if(/^\d+$/.test(d)&&[8,12,13,14].includes(d.length))return d.padStart(14,'0');return v}
const splitSerials=v=>[...new Set(String(v||'').split(/[,;|\n\/]+/).map(s=>s.trim()).filter(Boolean))];
const uniq=a=>[...new Set(a)];
const sameJ=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
const stockKey=r=>[(r.location||'').toLowerCase(),r.gtin||'',r.lot||'',r.expiry||'',r.gtin?'':(r.name||'').toLowerCase()].join('|');

function openImport(kind){
  imp={kind,step:1,sheets:null,sheet:0,hdrRow:0,map:{},keepExtra:true,def:'',exist:'update',qtyMode:'set',res:null,filter:'all',b:newB()};$('impBer').innerHTML=bOpts(imp.b);
  $('impTitle').textContent=IMPF[kind].title;$('impFile').value='';sayIn('impMsg','');
  $('impTplHelp').textContent=kind==='stock'?'Columns: location, product name, GTIN, lot, expiry, serial numbers, quantity, note.':'Columns: device, manufacturer, serial no, GTIN, customer / site, room, installed on, service interval, last / next service, status, note.';
  $('imp').hidden=false;impStep(1);
}
function impStep(n){imp.step=n;[1,2,3,4].forEach(i=>show('impS'+i,i===n));document.querySelectorAll('#impSteps li').forEach((li,i)=>{li.classList.toggle('on',i+1===n);li.classList.toggle('done',i+1<n)});$('impBox2').scrollTop=0}
function closeImport(){$('imp').hidden=true;imp=null}
$('impX').onclick=()=>{if(imp?.step===4||!imp?.sheets||confirm('Close the import? Nothing has been saved yet.'))closeImport()};
$('impStock').onclick=()=>openImport('stock');
$('impDev').onclick=()=>openImport('devices');
async function impLoadFile(f){
  if(!f)return;sayIn('impMsg','Reading '+f.name+'…');
  if(f.size>25*1024*1024){sayIn('impMsg','The file is larger than 25 MB. Split the list or save it as CSV.','err');return}
  try{
    const sheets=(await Sheet.read(f)).filter(s=>s.rows.some(r=>r.some(Boolean)));
    if(!sheets.length)throw new Error('The file has no data.');
    imp.file=f.name;imp.sheets=sheets;
    const want=imp.kind==='stock'?/(stock|lager|inventur|bestand|depo|stok|envanter|inventory)/i:/(ger[aä]t|device|cihaz|asset|equipment|anlage)/i;
    imp.sheet=Math.max(0,sheets.findIndex(s=>!s.hidden&&want.test(s.name)));if(sheets[imp.sheet].hidden)imp.sheet=Math.max(0,sheets.findIndex(s=>!s.hidden));
    impPrepSheet();sayIn('impMsg','');impStep(2);
  }catch(e){sayIn('impMsg',e.message||String(e),'err')}
}
function impPrepSheet(keepHdr){
  const rows=imp.sheets[imp.sheet].rows;if(!keepHdr)imp.hdrRow=guessHeader(rows);
  imp.hdr=(rows[imp.hdrRow]||[]).map(String);
  imp.width=Math.max(imp.hdr.length,...rows.slice(imp.hdrRow,imp.hdrRow+200).map(r=>r.length));
  imp.map=autoMap(imp.kind,imp.hdr);imp.auto={...imp.map};renderMap();
}
$('impFile').onchange=e=>impLoadFile(e.target.files[0]);
const drop=$('impDrop');
['dragenter','dragover'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.add('over')}));
['dragleave','drop'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.remove('over')}));
drop.addEventListener('drop',e=>impLoadFile(e.dataTransfer.files[0]));

function colTitle(i){const h=imp.hdr[i];return colL(i)+(h?' · '+h:'')}
function renderMap(){
  const K=IMPF[imp.kind],rows=imp.sheets[imp.sheet].rows,body=rows.slice(imp.hdrRow+1);
  $('impSheet').innerHTML=imp.sheets.map((s,i)=>'<option value="'+i+'"'+(i===imp.sheet?' selected':'')+'>'+esc(s.name)+' ('+s.rows.length+' rows)'+(s.hidden?' · hidden':'')+'</option>').join('');
  $('impSheetL').hidden=imp.sheets.length<2;
  $('impHdr').innerHTML=rows.slice(0,15).map((r,i)=>'<option value="'+i+'"'+(i===imp.hdrRow?' selected':'')+'>Row '+(i+1)+': '+esc(r.filter(Boolean).slice(0,4).join(' | ').slice(0,60)||'(empty)')+'</option>').join('');
  $('impFileInfo').textContent=imp.file+' · '+body.filter(r=>r.some(Boolean)).length+' data rows';
  const opts=i=>'<option value="-1">— not in the file —</option>'+Array.from({length:imp.width},(_,c)=>'<option value="'+c+'"'+(c===i?' selected':'')+'>'+esc(colTitle(c))+'</option>').join('');
  const sample=i=>i<0?'':uniq(body.map(r=>r[i]).filter(Boolean)).slice(0,3).join(' · ');
  $('impMap').innerHTML=K.fields.map(f=>{const i=imp.map[f.k];return '<div class="m'+(i>=0?(imp.auto[f.k]===i?' auto':' set'):'')+'"><label for="mp_'+f.k+'"><b>'+esc(f.l)+'</b>'+(f.req?'<small>'+esc(f.req)+'</small>':'')+'</label><select id="mp_'+f.k+'" data-k="'+f.k+'">'+opts(i)+'</select><span class="smp" title="'+esc(sample(i))+'">'+esc(sample(i)||(i>=0?'(empty column)':''))+'</span></div>'}).join('');
  const used=new Set(Object.values(imp.map)),rest=Array.from({length:imp.width},(_,c)=>c).filter(c=>!used.has(c)&&body.some(r=>r[c]));
  $('impRest').innerHTML=rest.length?'<b>Other columns:</b> '+rest.map(c=>'<span class="badge">'+esc(colTitle(c))+'</span>').join(' '):'All columns with data are assigned.';
  $('impExtraL').hidden=!rest.length;$('impExtra').checked=imp.keepExtra;
  $('impDefL').textContent=K.defL;$('impDef').value=imp.def;$('impDef').setAttribute('list',imp.kind==='stock'?'locs':'sites');
}
$('impMap').onchange=e=>{const s=e.target.closest('select[data-k]');if(!s)return;const v=+s.value;if(v>=0)Object.keys(imp.map).forEach(k=>{if(imp.map[k]===v)imp.map[k]=-1});imp.map[s.dataset.k]=v;renderMap()};
$('impSheet').onchange=e=>{imp.sheet=+e.target.value;impPrepSheet()};
$('impHdr').onchange=e=>{imp.hdrRow=+e.target.value;impPrepSheet(true)};
$('impExtra').onchange=e=>imp.keepExtra=e.target.checked;
$('impBer').onchange=e=>imp.b=e.target.value;
$('impDef').oninput=e=>imp.def=e.target.value.trim();
$('impBack2').onclick=()=>impStep(1);
$('impBack3').onclick=()=>impStep(2);
$('impNext').onclick=()=>{
  const K=IMPF[imp.kind],m=imp.map;
  if(imp.kind==='stock'&&m.name<0&&m.gtin<0){sayIn('impMsg2','Assign at least the product name or the code column.','err');return}
  if(imp.kind==='devices'&&m.name<0){sayIn('impMsg2','Assign the column with the device / model name.','err');return}
  sayIn('impMsg2','');
  try{const s={};imp.hdr.forEach((h,i)=>{const k=Object.keys(m).find(k=>m[k]===i);if(nrm(h)&&k)s[nrm(h)]=k});localStorage.setItem('imp.map.'+imp.kind,JSON.stringify(s))}catch(e){}
  impAnalyze();impStep(3);
};

function impAnalyze(){
  const K=IMPF[imp.kind],m=imp.map,rows=imp.sheets[imp.sheet].rows,used=new Set(Object.values(m).filter(i=>i>=0));
  const out=[],seen={};
  const existing={};
  const sameB=x=>!HASB||x.bereich===imp.b;
  if(imp.kind==='stock')stock.filter(sameB).forEach(x=>existing[stockKey({...x,expiry:x.expiry||''})]=x);
  const devIdx={};if(imp.kind==='devices')devices.filter(sameB).forEach(d=>{const k=d.serial?'s|'+d.serial.toLowerCase():'n|'+[d.name,d.site,d.room].map(x=>(x||'').toLowerCase()).join('|');(devIdx[k]=devIdx[k]||[]).push(d)});
  for(let ri=imp.hdrRow+1;ri<rows.length;ri++){
    const r=rows[ri]||[];if(!r.some(Boolean))continue;
    const v=k=>m[k]>=0?String(r[m[k]]??'').trim():'';
    const it={n:ri+1,cells:r,msgs:[],st:'new'},err=t=>{it.msgs.push(t);it.st='err'},warn=t=>it.msgs.push(t);
    const extra={};
    if(imp.keepExtra)for(let c=0;c<r.length;c++)if(!used.has(c)&&r[c])extra[imp.hdr[c]||'Column '+colL(c)]=r[c];
    if(imp.kind==='stock'){
      const rec={...(HASB?{bereich:imp.b}:{}),location:v('location')||imp.def,name:v('name'),gtin:normGtin(v('gtin')),lot:v('lot'),expiry:null,serials:splitSerials(v('serials')),qty:0,note:v('note'),extra};
      if(!rec.name&&rec.gtin&&products[rec.gtin])rec.name=products[rec.gtin];
      const e=v('expiry');if(e){const d=parseDate(e,true);if(d)rec.expiry=d;else{warn('Expiry "'+e+'" not understood, left empty');extra['Expiry (as in file)']=e}}
      const q=v('qty');it.hasQty=!!q||rec.serials.length>0;
      if(q){const n=parseQty(q);if(n===null)err('Quantity "'+q+'" is not a whole number');else rec.qty=n}else rec.qty=rec.serials.length;
      if(rec.serials.length&&rec.qty<rec.serials.length)warn('Quantity is smaller than the number of serial numbers');
      if(!rec.name&&!rec.gtin)err('No product name and no code');
      if(m.qty>=0&&!q&&!rec.serials.length)warn('No quantity, counted as 0');
      it.rec=rec;
      if(it.st!=='err'){
        const key=stockKey({...rec,expiry:rec.expiry||''});
        if(seen[key]){const f=seen[key];f.rec.qty+=rec.qty;f.rec.serials=uniq([...f.rec.serials,...rec.serials]);if(rec.note&&!f.rec.note.includes(rec.note))f.rec.note=f.rec.note?f.rec.note+'; '+rec.note:rec.note;Object.assign(f.rec.extra,rec.extra);f.hasQty=f.hasQty||it.hasQty;f.msgs.push('Row '+it.n+' merged into this one');it.st='merged';it.msgs.push('Same item as row '+f.n+', merged into it');}
        else{seen[key]=it;it.ex=existing[key]||null}
      }
    }else{
      const rec={...(HASB?{bereich:imp.b}:{}),name:v('name'),manufacturer:v('manufacturer'),serial:v('serial'),gtin:normGtin(v('gtin')),site:v('site')||imp.def,room:v('room'),installed_on:null,service_interval_months:null,next_service_on:null,status:'active',note:v('note'),extra};
      const dt=(k,lbl)=>{const x=v(k);if(!x)return null;const d=parseDate(x,false);if(d)return d;warn(lbl+' "'+x+'" not understood, left empty');extra[lbl+' (as in file)']=x;return null};
      rec.installed_on=dt('installed_on','Installed on');rec.next_service_on=dt('next_service_on','Next service');const last=dt('last_service','Last service');
      if(last)extra['Last service']=fmtDate(last);
      const iv=v('service_interval_months');if(iv){const n=parseInterval(iv);if(n)rec.service_interval_months=n;else{warn('Service interval "'+iv+'" not understood, left empty');extra['Service interval (as in file)']=iv}}
      const st=v('status');it.hasStatus=!!st;if(st){const s=parseStatus(st);if(s)rec.status=s;else{warn('Status "'+st+'" not understood, set to "In service"');extra['Status (as in file)']=st}}
      if(!rec.next_service_on&&rec.service_interval_months&&(last||rec.installed_on)){
        let d=addMonths(last||rec.installed_on,rec.service_interval_months);
        if(!last){const t=today();let k=0;while(d<t&&k++<400)d=addMonths(d,rec.service_interval_months);warn('Next service estimated from installation date')}
        rec.next_service_on=d;
      }
      if(!rec.name)err('No device / model name');
      it.rec=rec;
      if(it.st!=='err'){
        const s=rec.serial.toLowerCase(),key='n|'+[rec.name,rec.site,rec.room].map(x=>x.toLowerCase()).join('|');
        const ok=(a,b)=>!a||!b||a===b,sk=s?'s|'+s:key;
        const dup=(seen[sk]||[]).find(f=>!s||ok(f.rec.gtin,rec.gtin));
        if(dup){if(s)err('Same serial number as row '+dup.n);else{it.st='merged';it.msgs.push('Same device as row '+dup.n+' (no serial number), skipped')}}
        else{(seen[sk]=seen[sk]||[]).push(it);it.ex=(devIdx[sk]||[]).find(d=>!s||ok(d.gtin,rec.gtin))||null;if(!it.ex&&s&&HASB){const o=devices.find(d=>d.bereich!==imp.b&&d.serial.toLowerCase()===s&&ok(d.gtin,rec.gtin));if(o)err('This serial number is already a device in '+o.bereich)}}
      }
    }
    out.push(it);
  }
  // decide new / update / unchanged / skip
  out.forEach(it=>{
    if(it.st==='err'||it.st==='merged'||!it.ex)return;
    if(imp.exist==='skip'){it.st='skip';it.msgs.unshift('Already in the list, skipped');return}
    const ex=it.ex,r=it.rec,ch={};
    if(imp.kind==='stock'){
      if(r.name&&r.name!==ex.name)ch.name=r.name;
      const q=imp.qtyMode==='add'?(+ex.qty||0)+r.qty:(it.hasQty?r.qty:+ex.qty);if(q!==+ex.qty)ch.qty=q;
      const se=uniq([...(ex.serials||[]),...r.serials]);if(!sameJ(se,ex.serials||[]))ch.serials=se;
      if(r.note&&r.note!==ex.note)ch.note=r.note;
    }else{
      ['name','manufacturer','gtin','serial','site','room','installed_on','service_interval_months','next_service_on','note'].forEach(k=>{if(r[k]!=null&&r[k]!==''&&r[k]!==ex[k])ch[k]=r[k]});
      if(it.hasStatus&&r.status!==ex.status)ch.status=r.status;
    }
    const ext={...(ex.extra||{}),...r.extra};if(!sameJ(ext,ex.extra||{}))ch.extra=ext;
    it.ch=ch;it.st=Object.keys(ch).length?'upd':'same';
    if(it.st==='upd')it.msgs.unshift('Changes: '+Object.keys(ch).filter(k=>k!=='extra').map(k=>k==='qty'?'qty '+ex.qty+' → '+ch.qty:k.replace(/_on$|_months$/,'').replace(/_/g,' ')).concat(ch.extra?['extra info']:[]).join(', '));
  });
  imp.res=out;renderPreview();
}
const ST_L={new:'New',upd:'Update',same:'No change',skip:'Skipped',err:'Error',merged:'Merged'};
function renderPreview(){
  const res=imp.res,c={};res.forEach(it=>c[it.st]=(c[it.st]||0)+1);
  const n=(c.new||0)+(c.upd||0);
  $('impSum').innerHTML=['all','new','upd','same','skip','merged','err'].filter(k=>k==='all'||c[k]).map(k=>'<button type="button" data-f="'+k+'" class="'+(imp.filter===k?'on':'')+'">'+(k==='all'?'All rows':ST_L[k])+' <b>'+(k==='all'?res.length:c[k])+'</b></button>').join('');
  $('impQtyL').hidden=imp.kind!=='stock';$('impExist').value=imp.exist;$('impQty').value=imp.qtyMode;
  $('impGo').textContent=n?'Import '+n+' row'+(n===1?'':'s'):'Nothing to import';$('impGo').disabled=!n;
  $('impErrDl').hidden=!(c.err||c.skip||c.merged);
  const rows=imp.filter==='all'?res:res.filter(it=>it.st===imp.filter);
  const H=imp.kind==='stock'?['Product','Code','Location','Lot','Expiry','Qty']:['Device','Serial no','Customer / site','Room','Next service','Status'];
  const cells=r=>imp.kind==='stock'?[r.name,r.gtin,r.location,r.lot,fmtDate(r.expiry),r.qty]:[r.name,r.serial,r.site,r.room,fmtDate(r.next_service_on),STAT[r.status]||r.status];
  $('impPrev').innerHTML=rows.length?'<table class="stack"><thead><tr><th>Row</th><th>Result</th>'+H.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.slice(0,300).map(it=>{const v=cells(it.rec||{});
    return '<tr><td class="code">'+it.n+'</td><td><span class="st '+it.st+'">'+ST_L[it.st]+'</span></td>'+v.map((x,i)=>'<td'+(i===0?' class="nm"':'')+'>'+esc(x??'')+'</td>').join('')+'</tr>'+(it.msgs.length?'<tr class="mrow"><td></td><td colspan="'+(H.length+1)+'" class="'+(it.st==='err'?'e':'')+'">'+esc(it.msgs.join(' · '))+'</td></tr>':'')}).join('')+'</tbody></table>'+(rows.length>300?'<p class="sub" style="padding:10px">Showing the first 300 of '+rows.length+' rows.</p>':''):'<div class="empty">No rows.</div>';
}
$('impSum').onclick=e=>{const b=e.target.closest('button[data-f]');if(!b)return;imp.filter=b.dataset.f;renderPreview()};
$('impExist').onchange=e=>{imp.exist=e.target.value;impAnalyze()};
$('impQty').onchange=e=>{imp.qtyMode=e.target.value;impAnalyze()};
$('impErrDl').onclick=()=>{const bad=imp.res.filter(it=>['err','skip','merged'].includes(it.st));
  download('import-problems-'+today()+'.csv',toCsv([['Row','Problem',...Array.from({length:imp.width},(_,c)=>imp.hdr[c]||'Column '+colL(c))]].concat(bad.map(it=>[it.n,it.msgs.join(' · '),...Array.from({length:imp.width},(_,c)=>it.cells[c]||'')]))),'text/csv')};

async function chunked(arr,size,fn){for(let i=0;i<arr.length;i+=size){const r=await fn(arr.slice(i,i+size),i);if(r?.error)throw r.error}}
$('impGo').onclick=async()=>{
  const K=IMPF[imp.kind],t=K.table,res=imp.res,cols=IMP_COLS[t];
  const news=res.filter(it=>it.st==='new'),ups=res.filter(it=>it.st==='upd');
  if(!news.length&&!ups.length)return;
  $('impGo').disabled=true;$('impBack3').disabled=true;sayIn('impMsg3','Saving…');
  let im=null,done={c:0,u:0};const undo=[];
  try{
    const mapping={};Object.entries(imp.map).forEach(([k,i])=>{if(i>=0)mapping[imp.hdr[i]||'Column '+colL(i)]=k});
    const r0=await sb.from('imports').insert({...(HASB?{bereich:imp.b}:{}),kind:imp.kind,file_name:imp.file,sheet:imp.sheets[imp.sheet].name,mapping,rows_total:res.length}).select().single();
    if(r0.error)throw r0.error;im=r0.data;
    await chunked(news,400,async(part,i)=>{sayIn('impMsg3','Saving new rows… '+Math.min(i+part.length,news.length)+' / '+news.length);
      const rows=part.map(it=>{const r={...it.rec,import_id:im.id};delete r.last_service;return r});
      const q=await sb.from(t).insert(rows);if(!q.error)done.c+=part.length;return q});
    await chunked(ups,400,async(part,i)=>{sayIn('impMsg3','Updating existing rows… '+Math.min(i+part.length,ups.length)+' / '+ups.length);
      const rows=part.map(it=>{const o={};cols.filter(k=>HASB||k!=='bereich').forEach(k=>o[k]=it.ex[k]??(k==='extra'?{}:k==='serials'?[]:null));const b={...o};Object.assign(o,it.ch);if(t==='stock_items'){o.counted_by=me.id;o.updated_at=new Date().toISOString();b.counted_by=it.ex.counted_by;b.updated_at=it.ex.updated_at}return {o,b}});
      const q=await sb.from(t).upsert(rows.map(x=>x.o),{onConflict:'id'});if(!q.error){done.u+=part.length;undo.push(...rows.map(x=>x.b))}return q});
    if(imp.kind==='stock'){const pr={};news.concat(ups).forEach(it=>{if(it.rec.gtin&&it.rec.name&&!products[it.rec.gtin])pr[it.rec.gtin]=it.rec.name});const list=Object.entries(pr).map(([gtin,name])=>({gtin,name}));
      if(list.length)await chunked(list,500,p=>sb.from('products').upsert(p,{onConflict:'gtin',ignoreDuplicates:true}));list.forEach(p=>products[p.gtin]=p.name)}
    sayIn('impMsg3','');
  }catch(e){
    const m=e.message||String(e);
    sayIn('impMsg3',(/imports|import_id|extra/.test(m)&&/(does not exist|schema cache|Could not find)/.test(m)?'The database is not ready for imports yet. An admin needs to run migrations/2026-12-06-import.sql in the Supabase SQL editor once. ':/stock_items_key|devices_gtin_serial|duplicate key/.test(m)?'Some rows already exist in the database (maybe someone else added them meanwhile). Go back and check again. ':'Import stopped: ')+m,'err');
  }
  if(im)await sb.from('imports').update({created_count:done.c,updated_count:done.u,skipped_count:res.length-done.c-done.u,undo}).eq('id',im.id);
  $('impGo').disabled=false;$('impBack3').disabled=false;
  imp.lastId=im?.id;
  if(done.c||done.u||!$('impMsg3').classList.contains('err')){
    $('impDone').innerHTML='<b>'+done.c+'</b> new and <b>'+done.u+'</b> updated rows are now in our '+(imp.kind==='stock'?'stock list':'device list')+(HASB?' ('+esc(imp.b)+')':'')+'.'+(res.length-done.c-done.u?' '+(res.length-done.c-done.u)+' rows were not imported (errors, unchanged or merged).':'')+($('impMsg3').classList.contains('err')?'<br><span style="color:var(--red)">'+esc($('impMsg3').textContent)+'</span>':'');
    $('impUndo').hidden=!im;impStep(4);
  }
  imp.kind==='stock'?loadStock():loadDevices();loadImports();
};
$('impBack1').onclick=closeImport;
$('impClose').onclick=()=>{const k=imp?.kind;closeImport();document.querySelector('#tabs button[data-t="'+(k==='stock'?'stock':'dev')+'"]').click()};
$('impUndo').onclick=()=>{const id=imp?.lastId;if(id)confirmDel('Undo this import? New rows it created are deleted and changed rows get their old values back.',async()=>{await undoImport(id);closeImport()})};

async function undoImport(id){
  const {data:im,error}=await sb.from('imports').select('*').eq('id',id).single();if(error){alert(error.message);return}
  const t=im.kind==='stock'?'stock_items':'devices';
  const d=await sb.from(t).delete().eq('import_id',id);if(d.error){alert('Could not undo: '+d.error.message);return}
  try{await chunked(im.undo||[],400,p=>sb.from(t).upsert(p,{onConflict:'id'}))}catch(e){alert('New rows were removed, but some changed rows could not be restored: '+e.message)}
  await sb.from('imports').update({undone_at:new Date().toISOString()}).eq('id',id);
  t==='stock_items'?loadStock():loadDevices();loadImports();
}
async function loadImports(){
  if(role!=='admin')return;
  const {data,error}=await sb.from('imports').select((HASB?'bereich,':'')+'id,kind,file_name,sheet,created_count,updated_count,skipped_count,undone_at,created_by,created_at').order('created_at',{ascending:false}).limit(20);
  if(error){$('impHist').innerHTML='<p class="msg warn">Imports are not set up in the database yet. Run <b>migrations/2026-12-06-import.sql</b> once in the Supabase SQL editor.</p>';return}
  $('impHist').innerHTML=data.length?'<div class="scroll"><table><thead><tr><th>Date</th><th>List</th><th>File</th><th>Result</th><th></th></tr></thead><tbody>'+data.map(x=>'<tr><td>'+esc(fmtDate(x.created_at))+'<div class="code">'+esc(who(x.created_by))+'</div></td><td>'+(x.kind==='stock'?'Stock':'Devices')+(x.bereich?' <span class="bb '+esc(x.bereich)+'">'+esc(x.bereich)+'</span>':'')+'</td><td class="code">'+esc(x.file_name)+(x.sheet&&x.sheet!==x.file_name.replace(/\.[^.]+$/,'')?' · '+esc(x.sheet):'')+'</td><td>'+x.created_count+' new · '+x.updated_count+' updated</td><td>'+(x.undone_at?'<span class="badge">Undone</span>':'<button type="button" data-undo="'+esc(x.id)+'">Undo</button>')+'</td></tr>').join('')+'</tbody></table></div>':'<p class="sub">No imports yet.</p>';
}
$('impHist').onclick=e=>{const b=e.target.closest('button[data-undo]');if(b)confirmDel('Undo this import? New rows it created are deleted (devices with their service records) and changed rows get their old values back.',()=>undoImport(b.dataset.undo))};

/* ---------- templates ---------- */
function template(kind,fmt){
  const S=kind==='stock'
    ?{h:['Location / shelf','Product name','GTIN / product code','Lot / batch','Expiry date','Serial numbers','Quantity','Note'],w:[18,32,20,14,14,22,10,24],
      help:[['Column','Required','What to enter','Example'],['Location / shelf','','Where the item is stored','A-3 top shelf'],['Product name','Name or code','Product name as you know it','Syringe 5 ml'],['GTIN / product code','Name or code','EAN / GTIN from the barcode, or your article number','04012345678901'],['Lot / batch','','Lot or batch number','L2309A'],['Expiry date','','DD.MM.YYYY, YYYY-MM-DD or MM/YYYY','31.05.2027'],['Serial numbers','','For serialised items; several separated by commas','SN001, SN002'],['Quantity','','Whole number. Empty = number of serial numbers, else 0','50'],['Note','','Anything else','box opened'],[],['Extra columns are fine: you can keep them as extra info during the import.']]}
    :{h:['Device / model','Manufacturer','Serial no','GTIN / product code','Customer / site','Department / room','Installed on','Service interval (months)','Last service','Next service','Status','Note'],w:[28,18,16,18,24,18,14,14,14,14,14,24],
      help:[['Column','Required','What to enter','Example'],['Device / model','Yes','Device type or model name','Infusion pump Space'],['Manufacturer','','','B. Braun'],['Serial no','','Used to recognise the device again on later imports and scans','IS-004711'],['GTIN / product code','','From the device label (UDI)','04046964123456'],['Customer / site','','Customer, hospital or practice','Clinic North'],['Department / room','','','ICU, room 3'],['Installed on','','DD.MM.YYYY or YYYY-MM-DD','01.03.2022'],['Service interval (months)','','Number of months, or e.g. "yearly", "6 months", "2 years"','12'],['Last service','','Used to calculate the next service if that column is empty','10.06.2025'],['Next service','','DD.MM.YYYY or YYYY-MM-DD','10.06.2026'],['Status','','In service / Faulty / Retired','In service'],['Note','','Anything else',''],[],['Extra columns are fine: you can keep them as extra info during the import.']]};
  const name=(kind==='stock'?'stock':'devices')+'-import-template';
  if(fmt==='csv'){download(name+'.csv',toCsv([S.h]),'text/csv');return}
  download(name+'.xlsx',Sheet.writeXlsx([{name:kind==='stock'?'Stock':'Devices',rows:[S.h],widths:S.w},{name:'How to fill in',rows:S.help,widths:[26,14,60,22]}]),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
$('impTplX').onclick=()=>template(imp.kind,'xlsx');
$('impTplC').onclick=()=>template(imp.kind,'csv');

/* ================= PRODUCT LEVELS: minimum stock and part cost ================= */
// One row per product and Bereich. A product is its GTIN, or its name when it has none (as in the stock list).
const pk=x=>(x.gtin||'').trim()||'n:'+(x.name||'').trim().toLowerCase();
const bk=x=>HASB?(x.bereich||''):'';
let lvIdx={};
const lvOf=x=>lvIdx[bk(x)+'|'+pk(x)];
const costOf=x=>{const l=lvOf(x);return l&&l.unit_cost!=null?+l.unit_cost:null};
const EUR=new Intl.NumberFormat('de-AT',{style:'currency',currency:'EUR'});
const eur=v=>EUR.format(v||0);
const r2=v=>Math.round((v||0)*100)/100;
async function loadLevels(){if(!HASL)return;const {data,error}=await fetchAll(()=>sb.from('product_levels').select('*').order('id'));if(error)return;
  levels=data;lvIdx={};levels.forEach(l=>lvIdx[(HASB?l.bereich:'')+'|'+l.pkey]=l);aux();
  if(!$('tRep').hidden&&!$('lvlList').contains(document.activeElement))renderLevels()}
function aux(){renderAlerts();if(!$('tRep').hidden)renderReports()}

/* ================= ALERTS (home screen) ================= */
const days=d=>Math.round((new Date(d+'T00:00')-new Date(today()+'T00:00'))/864e5);
function lowList(){
  const t={};stock.filter(inB).forEach(x=>{const k=bk(x)+'|'+pk(x);const o=t[k]=t[k]||{qty:0,name:'',locs:new Set()};o.qty+=+x.qty||0;if(!o.name&&x.name)o.name=x.name;if(+x.qty&&x.location)o.locs.add(x.location)});
  return levels.filter(l=>l.min_qty>0&&inB(l)).map(l=>{const o=t[(HASB?l.bereich:'')+'|'+l.pkey];return {bereich:l.bereich,gtin:l.gtin,name:o?.name||l.name,qty:o?o.qty:0,min:l.min_qty,locs:o?[...o.locs]:[]}})
    .filter(x=>x.qty<x.min).sort((a,b)=>a.qty/a.min-b.qty/b.min||a.name.localeCompare(b.name));
}
let aLowL=[],aDevL={};
function renderAlerts(){
  const low=HASL?lowList():[],act=devices.filter(d=>inB(d)&&d.status!=='retired');
  const by=(a,b)=>(a.next_service_on||'').localeCompare(b.next_service_on||'');
  const late=act.filter(d=>dueClass(d)==='bad').sort(by),soon=act.filter(d=>dueClass(d)==='soon').sort(by),rep=act.filter(d=>d.status==='in_repair');
  aLowL=low;aDevL={};act.forEach(d=>aDevL[d.id]=d);
  $('aLow').textContent=low.length;$('aLate').textContent=late.length;$('aSoon').textContent=soon.length;
  $('aLow').parentNode.classList.toggle('bad',low.length>0);$('aLate').parentNode.classList.toggle('bad',late.length>0);$('aSoon').parentNode.classList.toggle('soon',soon.length>0);
  const n=low.length+late.length;$('aBadge').textContent=n>99?'99+':n;show('aBadge',n>0);
  const dev=(d,c)=>{const n=days(d.next_service_on);return '<button type="button" class="al '+c+'" data-dev="'+esc(d.id)+'"><div><span class="nm">'+esc(d.name)+'</span>'+bTag(d)+'<div class="meta">'+esc([d.site,d.room].filter(Boolean).join(' · ')||'No location set')+'</div><div class="code">'+esc(d.serial?'SN '+d.serial:'')+'</div></div>'
    +'<div class="r">'+(d.next_service_on?'<span class="exp '+c+'">'+fmtDate(d.next_service_on)+'</span><div class="meta">'+(n<0?(-n)+' day'+(n===-1?'':'s')+' overdue':n===0?'today':'in '+n+' day'+(n===1?'':'s'))+'</div>':'<span class="meta">no service date</span>')+'</div></button>'};
  const grp=(id,title,items,html)=>items.length?'<div class="agrp" id="ag-'+id+'"><h2>'+title+' <span class="badge">'+items.length+'</span></h2>'+items.map(html).join('')+'</div>':'';
  let h=grp('low','Low stock',low,(x,i)=>'<button type="button" class="al bad" data-low="'+i+'"><div><span class="nm">'+esc(x.name||x.gtin||'Unnamed product')+'</span>'+bTag(x)+'<div class="code">'+esc(x.gtin)+'</div>'+(x.locs.length?'<div class="meta">'+esc(x.locs.join(', '))+'</div>':'')+'</div><div class="r"><span class="big">'+x.qty+'</span><div class="meta">minimum '+x.min+'</div></div><div class="bar2"><i style="width:'+Math.round(100*x.qty/x.min)+'%"></i></div></button>')
    +grp('late','Service overdue',late,d=>dev(d,'bad'))+grp('soon','Service due in the next 30 days',soon,d=>dev(d,'soon'))+grp('rep','Faulty / in repair',rep,d=>dev(d,d.status==='in_repair'&&dueClass(d)==='bad'?'bad':''));
  if(!h)h='<div class="allok">Nothing needs attention'+(HASB&&selB!=='all'?' in '+esc(selB):'')+'.</div>';
  const hasMin=levels.some(l=>l.min_qty>0);
  if(!HASL)h+='<p class="msg'+(role==='admin'?' warn':'')+'">'+(role==='admin'?'Low stock alerts need a one-time database update: run <b>migrations/2026-12-11-alerts-reports.sql</b> in the Supabase SQL editor.':'Low stock alerts are not set up yet.')+'</p>';
  else if(!hasMin)h+='<p class="msg">No minimum stock levels are set yet, so there are no low stock alerts. '+(role==='admin'?'Set them under <b>Reports → Minimum stock & part costs</b>.':'An admin sets them.')+'</p>';
  $('aList').innerHTML=h;
}
$('aStats').onclick=e=>{const b=e.target.closest('[data-go]');if(!b)return;const g=$('ag-'+b.dataset.go);if(g)g.scrollIntoView({behavior:'smooth',block:'start'})};
$('aList').onclick=e=>{const b=e.target.closest('button');if(!b)return;
  if(b.dataset.dev){const d=aDevL[b.dataset.dev];if(d){goTab('dev');openDevice(d)}return}
  if(b.dataset.low){const x=aLowL[+b.dataset.low];if(!x)return;goTab('stock');$('q').value=x.gtin||x.name;renderStock()}};

/* ================= REPORTS (admins) ================= */
const ld=ts=>{const d=new Date(ts);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const monL=ym=>MON[+ym.slice(5,7)-1]+' '+ym.slice(0,4);
function period(){
  const v=$('rPer').value,t=today(),y=+t.slice(0,4),m=+t.slice(5,7);
  const ym=(Y,M)=>{const d=new Date(Y,M-1,1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')};
  const end=s=>{const d=new Date(+s.slice(0,4),+s.slice(5,7),0);return s+'-'+String(d.getDate()).padStart(2,'0')};
  if(v==='m0')return [ym(y,m)+'-01',t];
  if(v==='m1'){const s=ym(y,m-1);return [s+'-01',end(s)]}
  if(v==='q0')return [ym(y,m-2)+'-01',t];
  if(v==='y0')return [y+'-01-01',t];
  if(v==='y1')return [(y-1)+'-01-01',(y-1)+'-12-31'];
  if(v==='cus')return [$('rFrom').value||'0000-01-01',$('rTo').value||'9999-12-31'];
  return ['0000-01-01','9999-12-31'];
}
function perLabel(){const [f,t]=period(),v=$('rPer').value;if(v==='all')return 'All time';
  const a=f==='0000-01-01'?'start':fmtDate(f),b=t==='9999-12-31'?'today':fmtDate(t);return $('rPer').selectedOptions[0].text.replace('Custom…','Custom')+': '+a+' – '+b}
const bLabel=()=>HASB?(selB==='all'?(myB.length>1?'CVI + DI':myB[0]):selB):'';
$('rPer').onchange=()=>{const c=$('rPer').value==='cus';show('rFrom',c);show('rTo',c);if(c&&!$('rFrom').value){$('rFrom').value=today().slice(0,8)+'01';$('rTo').value=today()}renderReports()};
$('rFrom').onchange=$('rTo').onchange=()=>renderReports();
let R=null;
function buildReport(){
  const [f,t]=period();
  const pm=moves.filter(x=>inB(x)&&(()=>{const d=ld(x.created_at);return d>=f&&d<=t})());
  const val=x=>{const c=costOf(x);return c==null?null:c*x.qty};
  const sum=(a,fn)=>a.reduce((s,x)=>s+(fn(x)||0),0);
  const cust=pm.filter(x=>x.purpose==='customer'),repr=pm.filter(x=>x.purpose==='repair'),foc=cust.filter(x=>x.billing==='foc'),inv=cust.filter(x=>x.billing==='invoice');
  // per customer
  const cm={};cust.forEach(x=>{const k=x.customer_no.toLowerCase();const o=cm[k]=cm[k]||{no:x.customer_no,name:'',lines:[],units:0,foc:0,focVal:0,focMiss:0,inv:0};if(!o.name&&x.customer_name)o.name=x.customer_name;o.lines.push(x);o.units+=x.qty;
    if(x.billing==='foc'){o.foc+=x.qty;const v=val(x);if(v==null)o.focMiss++;else o.focVal+=v}else o.inv+=x.qty});
  const byCust=Object.values(cm).sort((a,b)=>b.units-a.units||a.no.localeCompare(b.no));
  // per device
  const dIdx={};devices.forEach(d=>dIdx[d.id]=d);
  const dm={};repr.forEach(x=>{const k=x.device_id||'s:'+x.device_serial.toLowerCase();const d=x.device_id?dIdx[x.device_id]:null;
    const o=dm[k]=dm[k]||{name:d?.name||x.device_name||'Device without card',serial:d?.serial||x.device_serial,site:d?[d.site,d.room].filter(Boolean).join(' · '):'',lines:[],units:0,val:0,miss:0,last:''};
    o.lines.push(x);o.units+=x.qty;const v=val(x);if(v==null)o.miss++;else o.val+=v;const dd=ld(x.created_at);if(dd>o.last)o.last=dd});
  const byDev=Object.values(dm).sort((a,b)=>b.units-a.units||a.name.localeCompare(b.name));
  // free of charge per product
  const fm={};foc.forEach(x=>{const k=bk(x)+'|'+pk(x);const o=fm[k]=fm[k]||{bereich:x.bereich,name:x.name||x.gtin||'Unnamed product',gtin:x.gtin,units:0,cost:costOf(x)};o.units+=x.qty});
  const byFoc=Object.values(fm).map(o=>({...o,val:o.cost==null?null:o.cost*o.units})).sort((a,b)=>(b.val??-1)-(a.val??-1)||b.units-a.units);
  const focVal=sum(byFoc,o=>o.val),focMiss=byFoc.filter(o=>o.cost==null);
  // invoice requests per month
  const im={};inv.forEach(x=>{const k=ld(x.created_at).slice(0,7);const o=im[k]=im[k]||{m:k,n:0,units:0,open:0,sent:0,invoiced:0,cancelled:0,val:0,miss:0};o.n++;o.units+=x.qty;o[x.invoice_status]=(o[x.invoice_status]||0)+1;const v=val(x);if(v==null)o.miss++;else o.val+=v});
  const byMon=Object.values(im).sort((a,b)=>b.m.localeCompare(a.m));
  return {f,t,pm,cust,repr,foc,inv,byCust,byDev,byFoc,focVal,focMiss,byMon,
    units:sum(pm,x=>x.qty),custU:sum(cust,x=>x.qty),repU:sum(repr,x=>x.qty),focU:sum(foc,x=>x.qty),invOpen:inv.filter(x=>x.invoice_status==='open').length};
}
let rOpen=new Set();
function renderReports(){
  if(role!=='admin')return;
  $('rSub').textContent=perLabel()+(bLabel()?' · '+bLabel():'');
  if(!HASM){show('rMsg',true);$('rMsg').innerHTML='Reports use the stock out log. Run <b>migrations/2026-12-11-stock-out-purpose.sql</b> once in the Supabase SQL editor.';['rStats','rCust','rDev','rFoc','rInv'].forEach(id=>$(id).innerHTML='');return}
  show('rMsg',!HASL);if(!HASL)$('rMsg').innerHTML='Part costs need a one-time database update: run <b>migrations/2026-12-11-alerts-reports.sql</b> in the Supabase SQL editor. Until then values show as "no cost".';
  const r=R=buildReport();
  $('rStats').innerHTML=[[r.units,'units taken out'],[r.custU,'sent to customers'],[r.repU,'used for repairs'],[eur(r.focVal),'free of charge, at part cost'+(r.focMiss.length?' ('+r.focMiss.length+' without cost)':'')],[r.inv.length,'invoice requests'+(r.invOpen?' ('+r.invOpen+' open)':'')]]
    .map(([v,l])=>'<div class="stat"><b>'+esc(v)+'</b><span>'+esc(l)+'</span></div>').join('');
  const none='<div class="empty">Nothing in this period.</div>';
  const td=(v,l,c)=>'<td'+(c?' class="'+c+'"':'')+(l?' data-l="'+esc(l)+'"':'')+'>'+v+'</td>';
  const mv=x=>'<tr class="det"><td colspan="9">'+esc(fmtDate(x.created_at))+' · '+esc(mvWhat(x))+(x.billing?' · '+esc(BILL[x.billing]):'')+(x.purpose==='customer'&&x.billing==='invoice'?' · '+esc(IST[x.invoice_status]):'')+(costOf(x)!=null?' · '+eur(costOf(x)*x.qty):'')+(x.note?' · '+esc(x.note):'')+'</td></tr>';
  const val=(v,m)=>v||!m?eur(v):'<span class="exp soon">no cost</span>';
  $('rCust').innerHTML=r.byCust.length?'<div class="scroll"><table class="rtab"><thead><tr><th>Customer</th><th class="num">Units</th><th class="num">Free of charge</th><th class="num">Value FOC</th><th class="num">To be invoiced</th></tr></thead><tbody>'
    +r.byCust.map((o,i)=>{const k='c'+o.no.toLowerCase(),op=rOpen.has(k);return '<tr class="clk'+(op?' open':'')+'" data-k="'+esc(k)+'">'+td('<span class="tw"></span><b>'+esc(o.no)+'</b>'+(o.name?' · '+esc(o.name):''))+td(o.units,'Units','num')+td(o.foc,'Free of charge','num')+td(o.foc?val(o.focVal,o.focMiss)+(o.focMiss&&o.focVal?' +?':''):'–','Value FOC','num')+td(o.inv,'To be invoiced','num')+'</tr>'+(op?o.lines.map(mv).join(''):'')}).join('')
    +'<tr class="tot">'+td('Total ('+r.byCust.length+' customer'+(r.byCust.length===1?'':'s')+')')+td(r.custU,'Units','num')+td(r.focU,'Free of charge','num')+td(eur(r.focVal),'Value FOC','num')+td(r.custU-r.focU,'To be invoiced','num')+'</tr></tbody></table></div>':none;
  $('rDev').innerHTML=r.byDev.length?'<div class="scroll"><table class="rtab"><thead><tr><th>Device</th><th class="num">Units</th><th class="num">Value at cost</th><th class="num">Last used</th></tr></thead><tbody>'
    +r.byDev.map(o=>{const k='d'+o.name+'|'+o.serial,op=rOpen.has(k);return '<tr class="clk'+(op?' open':'')+'" data-k="'+esc(k)+'">'+td('<span class="tw"></span><b>'+esc(o.name)+'</b>'+(o.serial?' · SN '+esc(o.serial):'')+(o.site?'<div class="code">'+esc(o.site)+'</div>':''))+td(o.units,'Units','num')+td(val(o.val,o.miss)+(o.miss&&o.val?' +?':''),'Value at cost','num')+td(fmtDate(o.last),'Last used','num')+'</tr>'+(op?o.lines.map(mv).join(''):'')}).join('')
    +'<tr class="tot">'+td('Total ('+r.byDev.length+' device'+(r.byDev.length===1?'':'s')+')')+td(r.repU,'Units','num')+td(val(r.byDev.reduce((s,o)=>s+o.val,0),r.byDev.some(o=>o.miss)),'Value at cost','num')+td('','','num')+'</tr></tbody></table></div>':none;
  $('rFocSub').innerHTML='Parts given to customers without an invoice, valued at today\'s part cost.'+(r.focMiss.length?' <b>'+r.focMiss.length+' product'+(r.focMiss.length===1?' has':'s have')+' no cost yet</b>'+(HASL?' – set it under Minimum stock & part costs below.':'.'):'');
  $('rFoc').innerHTML=r.byFoc.length?'<div class="scroll"><table class="rtab"><thead><tr><th>Product</th><th class="num">Units</th><th class="num">Unit cost</th><th class="num">Value</th></tr></thead><tbody>'
    +r.byFoc.map(o=>'<tr>'+td('<b>'+esc(o.name)+'</b>'+bTag(o)+(o.gtin?'<div class="code">'+esc(o.gtin)+'</div>':''))+td(o.units,'Units','num')+td(o.cost==null?'<span class="exp soon">no cost</span>':eur(o.cost),'Unit cost','num')+td(o.val==null?'–':eur(o.val),'Value','num')+'</tr>').join('')
    +'<tr class="tot">'+td('Total')+td(r.focU,'Units','num')+td('','','num')+td(eur(r.focVal)+(r.focMiss.length?' +?':''),'Value','num')+'</tr></tbody></table></div>':none;
  $('rInv').innerHTML=r.byMon.length?'<div class="scroll"><table class="rtab"><thead><tr><th>Month</th><th class="num">Requests</th><th class="num">Units</th><th class="num">Open</th><th class="num">Sent</th><th class="num">Invoiced</th><th class="num">Cancelled</th><th class="num">Value at cost</th></tr></thead><tbody>'
    +r.byMon.map(o=>'<tr>'+td('<b>'+monL(o.m)+'</b>')+td(o.n,'Requests','num')+td(o.units,'Units','num')+td(o.open||0,'Open','num')+td(o.sent||0,'Sent','num')+td(o.invoiced||0,'Invoiced','num')+td(o.cancelled||0,'Cancelled','num')+td(val(o.val,o.miss)+(o.miss&&o.val?' +?':''),'Value at cost','num')+'</tr>').join('')
    +(r.byMon.length>1?'<tr class="tot">'+td('Total')+td(r.inv.length,'Requests','num')+td(r.inv.reduce((s,x)=>s+x.qty,0),'Units','num')+['open','sent','invoiced','cancelled'].map(s=>td(r.inv.filter(x=>x.invoice_status===s).length,IST[s],'num')).join('')+td(val(r.byMon.reduce((s,o)=>s+o.val,0),r.byMon.some(o=>o.miss)),'Value at cost','num')+'</tr>':'')+'</tbody></table></div>':none;
}
['rCust','rDev'].forEach(id=>$(id).onclick=e=>{const tr=e.target.closest('tr.clk');if(!tr)return;const k=tr.dataset.k;rOpen.has(k)?rOpen.delete(k):rOpen.add(k);renderReports()});
$('rPrint').onclick=()=>{$('rPrintMeta').textContent='Service Tool report · '+$('rSub').textContent+' · printed '+fmtDate(today());window.print()};
$('rXls').onclick=()=>{if(!HASM)return;const r=R||buildReport();const B=HASB?['Bereich']:[];const cost=x=>{const c=costOf(x);return c==null?'':r2(c)},val=x=>{const c=costOf(x);return c==null?'':r2(c*x.qty)};
  const sum=[['Service Tool report',''],['Period',perLabel()],...(HASB?[['Bereich',bLabel()]]:[]),['Created',fmtDate(today())+' by '+(who(me.id)||me.email)],['',''],
    ['Units taken out',r.units],['Sent to customers (units)',r.custU],['Used for repairs (units)',r.repU],['Free of charge (units)',r.focU],['Free of charge value at part cost (EUR)',r2(r.focVal)],['Free of charge products without cost',r.focMiss.length],['Invoice requests',r.inv.length],['Invoice requests still open',r.invOpen]];
  const cu=[['Customer no','Customer name','Units','Free of charge units','Free of charge value (EUR)','FOC lines without cost','To be invoiced units']].concat(r.byCust.map(o=>[o.no,o.name,o.units,o.foc,r2(o.focVal),o.focMiss,o.inv]));
  const de=[['Device','Serial no','Customer / site','Units','Value at cost (EUR)','Lines without cost','Last used']].concat(r.byDev.map(o=>[o.name,o.serial,o.site,o.units,r2(o.val),o.miss,fmtDate(o.last)]));
  const fo=[[...B,'Product name','GTIN / code','Units','Unit cost (EUR)','Value (EUR)']].concat(r.byFoc.map(o=>[...(HASB?[o.bereich]:[]),o.name,o.gtin,o.units,o.cost==null?'no cost':r2(o.cost),o.val==null?'':r2(o.val)]));
  const mo=[['Month','Requests','Units','Open','Sent to accounting','Invoiced','Cancelled','Value at cost (EUR)']].concat(r.byMon.map(o=>[monL(o.m),o.n,o.units,o.open||0,o.sent||0,o.invoiced||0,o.cancelled||0,r2(o.val)]));
  const li=[[...B,'Date','Product name','GTIN / code','Lot','Serial no','Qty','Unit cost (EUR)','Value (EUR)','Used for','Customer no','Customer name','Billing','Device','Device serial no','Note','Taken out by','Invoice status','Invoice no']]
    .concat(r.pm.map(x=>[...(HASB?[x.bereich]:[]),String(x.created_at||'').slice(0,16).replace('T',' '),x.name,x.gtin,x.lot,x.serial,x.qty,cost(x),val(x),PUR[x.purpose]||x.purpose,x.customer_no,x.customer_name,BILL[x.billing]||'',x.device_name,x.device_serial,x.note,who(x.created_by),IST[x.invoice_status]||'',x.invoice_no]));
  download('report'+bSuf()+'-'+r.f.replace('0000-01-01','start')+'-to-'+r.t.replace('9999-12-31',today())+'.xlsx',Sheet.writeXlsx([
    {name:'Summary',rows:sum,widths:[40,40]},{name:'By customer',rows:cu,widths:[14,28,8,12,14,12,12]},{name:'By device',rows:de,widths:[28,16,28,8,14,12,12]},
    {name:'Free of charge',rows:fo,widths:[...(HASB?[9]:[]),32,18,8,12,12]},{name:'Invoice requests',rows:mo,widths:[12,10,8,8,12,10,10,14]},
    {name:'Stock out lines',rows:li,widths:[...(HASB?[9]:[]),17,32,18,14,16,6,10,10,16,14,24,15,24,16,24,18,18,14]}]),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')};

/* ---------- minimum stock and part costs (admins) ---------- */
let lvlF='all';
function lvlRows(){
  const m={};
  stock.filter(inB).forEach(x=>{const k=bk(x)+'|'+pk(x);const o=m[k]=m[k]||{bereich:x.bereich,pkey:pk(x),gtin:x.gtin,name:'',qty:0};o.qty+=+x.qty||0;if(!o.name&&x.name)o.name=x.name});
  moves.filter(inB).forEach(x=>{const k=bk(x)+'|'+pk(x);if(!m[k])m[k]={bereich:x.bereich,pkey:pk(x),gtin:x.gtin,name:x.name,qty:0}});
  levels.filter(inB).forEach(l=>{const k=(HASB?l.bereich:'')+'|'+l.pkey;if(!m[k])m[k]={bereich:l.bereich,pkey:l.pkey,gtin:l.gtin,name:l.name,qty:0}});
  return Object.entries(m).map(([k,o])=>({...o,k,lv:lvIdx[k]||null})).sort((a,b)=>(a.name||a.gtin).localeCompare(b.name||b.gtin));
}
function renderLevels(){
  if(!HASL||role!=='admin')return;
  const q=$('lvlQ').value.trim().toLocaleLowerCase();
  let rows=lvlRows();
  if(q)rows=rows.filter(o=>[o.name,o.gtin].join(' ').toLocaleLowerCase().includes(q));
  if(lvlF==='nocost')rows=rows.filter(o=>o.lv?.unit_cost==null);if(lvlF==='min')rows=rows.filter(o=>o.lv?.min_qty>0);
  const n=rows.length;rows=rows.slice(0,200);
  const nv=v=>v==null?'':String(v);
  $('lvlList').innerHTML=n?'<div class="lvlh"><span>Product · in stock</span><span>Minimum</span><span>Cost (EUR)</span></div>'+rows.map(o=>{const low=o.lv?.min_qty>0&&o.qty<o.lv.min_qty;return '<div class="lvl" data-k="'+esc(o.k)+'"><div><span class="nm">'+esc(o.name||o.gtin||'Unnamed product')+'</span>'+bTag(o)+'<div class="code">'+esc(o.gtin)+(o.gtin?' · ':'')+'in stock: <span'+(low?' class="exp bad"':'')+'>'+o.qty+'</span></div></div>'
    +'<label><span class="lt">Minimum</span><input type="number" inputmode="numeric" min="0" step="1" data-f="min_qty" value="'+esc(nv(o.lv?.min_qty))+'" placeholder="–"></label>'
    +'<label><span class="lt">Cost €</span><input type="text" inputmode="decimal" data-f="unit_cost" value="'+esc(o.lv?.unit_cost==null?'':(+o.lv.unit_cost).toFixed(2).replace('.',','))+'" placeholder="–"></label></div>'}).join('')+(n>200?'<p class="sub">Showing 200 of '+n+'. Search to find others.</p>':'')
    :'<div class="empty">'+(q||lvlF!=='all'?'No products match.':'No products in stock yet.')+'</div>';
  lvlMap={};rows.forEach(o=>lvlMap[o.k]=o);
}
let lvlMap={};
$('lvlQ').oninput=renderLevels;
$('lvlChips').onclick=e=>{const b=e.target.closest('button[data-f]');if(!b)return;lvlF=b.dataset.f;document.querySelectorAll('#lvlChips button').forEach(x=>x.classList.toggle('on',x===b));renderLevels()};
$('lvlList').addEventListener('change',async e=>{const inp=e.target.closest('input[data-f]');if(!inp)return;const row=inp.closest('.lvl'),o=lvlMap[row.dataset.k];if(!o)return;
  const f=inp.dataset.f,raw=inp.value.trim().replace(/\s|€/g,'');let v=null;
  if(raw){if(f==='min_qty'){v=parseInt(raw,10);if(!(v>=0)||String(v)!==raw){sayIn('lvlMsg','Minimum must be a whole number (0 or more).','err');inp.focus();return}}
    else{v=Number(raw.includes(',')?raw.replace(/\./g,'').replace(',','.'):raw);if(!(v>=0)){sayIn('lvlMsg','Cost must be a number, for example 12,50.','err');inp.focus();return}v=r2(v)}}
  const rec={bereich:o.bereich||newB(),pkey:o.pkey,gtin:o.gtin||'',name:o.name||'',min_qty:o.lv?.min_qty??null,unit_cost:o.lv?.unit_cost??null,updated_by:me.id,updated_at:new Date().toISOString()};rec[f]=v;
  const {data,error}=await sb.from('product_levels').upsert(rec,{onConflict:'bereich,pkey'}).select().single();
  if(error){sayIn('lvlMsg','Could not save: '+error.message,'err');return}
  sayIn('lvlMsg','');o.lv=data;lvIdx[o.k]=data;const i=levels.findIndex(l=>l.id===data.id);if(i>=0)levels[i]=data;else levels.push(data);
  if(f==='unit_cost')inp.value=v==null?'':v.toFixed(2).replace('.',',');
  row.classList.add('saved');setTimeout(()=>row.classList.remove('saved'),1200);aux()});

/* ================= TEAM ================= */
const ROLE={pending:'Pending',tech:'Technician',admin:'Admin'};
function renderTeam(){if(role!=='admin')return;$('team').innerHTML=Object.values(people).map(p=>'<tr><td>'+esc(p.full_name||'(no name)')+(p.id===me.id?' (you)':'')+'</td><td>'+(p.id===me.id?ROLE[p.role]:'<select data-id="'+esc(p.id)+'">'+Object.keys(ROLE).map(k=>'<option value="'+k+'"'+(k===p.role?' selected':'')+'>'+ROLE[k]+'</option>').join('')+'</select>')+'</td>'+(HASB?'<td>'+(p.role==='admin'?'<span class="sub">all</span>':'<div class="bchk">'+BER.map(b=>'<label><input type="checkbox" data-bid="'+esc(p.id)+'" value="'+b+'"'+((p.bereiche||[]).includes(b)?' checked':'')+'>'+b+'</label>').join('')+'</div>')+'</td>':'')+'</tr>').join('')}
$('team').onchange=async e=>{
  const c=e.target.closest('input[data-bid]');
  if(c){const id=c.dataset.bid,v=[...document.querySelectorAll('#team input[data-bid="'+CSS.escape(id)+'"]:checked')].map(x=>x.value);
    if(!v.length){c.checked=true;alert('At least one Bereich is needed.');return}
    const r=await sb.from('profiles').update({bereiche:v}).eq('id',id);if(r.error)alert(r.error.message);loadPeople();return}
  const s=e.target.closest('select[data-id]');if(!s)return;const r=await sb.from('profiles').update({role:s.value}).eq('id',s.dataset.id);if(r.error)alert(r.error.message);loadPeople()};
$('nameForm').onsubmit=async e=>{e.preventDefault();const n=$('myName').value.trim();if(!n)return;const r=await sb.from('profiles').update({full_name:n}).eq('id',me.id);if(!r.error){$('me').textContent=n+(role==='admin'?' · admin':'');loadPeople()}};

try{$('loc').value=localStorage.getItem('inv.loc')||'';$('auto').checked=localStorage.getItem('inv.auto')==='1'}catch(e){}
$('loc').onchange=()=>{try{localStorage.setItem('inv.loc',$('loc').value)}catch(e){}};
$('auto').onchange=()=>{try{localStorage.setItem('inv.auto',$('auto').checked?'1':'0')}catch(e){}};
sb.auth.onAuthStateChange((ev)=>{if(ev==='SIGNED_OUT')location.reload()});
boot();
}
