{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const show=(id,on)=>{$(id).hidden=!on};
const today=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const addMonths=(iso,m)=>{const [y,mo,d]=iso.split('-').map(Number);const x=new Date(y,mo-1+m,d);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')};
const fmtDate=e=>e?String(e).slice(0,10).split('-').reverse().join('.'):'';
function sayIn(id,t,cls){const m=$(id);m.textContent=t||'';m.className='msg'+(cls?' '+cls:'');m.hidden=!t}
const say=(t,cls)=>sayIn('msg',t,cls);

const CFG=window.APP_CONFIG||{};
if(!CFG.url||!CFG.key||!window.supabase){show('vSetup',true);throw new Error('config')}
const sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:true,autoRefreshToken:true}});

let me=null,role='',people={},stock=[],products={},devices=[],lastAct=null,pending=null;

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
  $('me').textContent=(p.full_name||me.email)+(role==='admin'?' · admin':'');$('myName').value=p.full_name||'';
  show('vApp',true);show('teamBox',role==='admin');
  await Promise.all([loadPeople(),loadStock(),loadProducts(),loadDevices()]);
  live();
}
async function loadPeople(){const {data}=await sb.from('profiles').select('id,full_name,role').order('full_name');people={};(data||[]).forEach(p=>people[p.id]=p);renderTeam()}
const who=id=>people[id]?.full_name||'';

/* ================= TABS ================= */
$('tabs').onclick=e=>{const b=e.target.closest('button[data-t]');if(!b)return;document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('on',x===b));show('tStock',b.dataset.t==='stock');show('tDev',b.dataset.t==='dev');show('tSet',b.dataset.t==='set');scrollTo(0,0)};

/* ================= REALTIME ================= */
let rt={};
function soon(k,f){clearTimeout(rt[k]);rt[k]=setTimeout(f,400)}
function live(){
  sb.channel('db').on('postgres_changes',{event:'*',schema:'public',table:'stock_items'},()=>soon('s',loadStock))
    .on('postgres_changes',{event:'*',schema:'public',table:'devices'},()=>soon('d',loadDevices))
    .on('postgres_changes',{event:'*',schema:'public',table:'service_records'},p=>{if(cur&&(p.new?.device_id===cur.id||p.old?.device_id===cur.id))soon('r',loadRecords)}).subscribe();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){loadStock();loadDevices()}});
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
async function loadStock(){const {data,error}=await sb.from('stock_items').select('*').order('location').limit(10000);if(error){say('Could not load the list: '+error.message,'err');return}stock=data;renderStock()}
async function loadProducts(){const {data}=await sb.from('products').select('*').limit(10000);products={};(data||[]).forEach(p=>products[p.gtin]=p.name)}
const loc=()=>$('loc').value.trim();
function openCard(p,title){
  pending=p;$('card').hidden=false;$('inBg').hidden=false;$('cardTitle').textContent=title;
  $('fName').value=p.name||products[p.gtin]||'';$('fGtin').value=p.gtin||'';$('fLot').value=p.lot||'';$('fExp').value=p.exp||'';$('fSer').value=p.serial||'';$('fQty').value=1;$('fNote').value='';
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
  const before=stock.find(x=>x.location.toLowerCase()===(p.loc||'').toLowerCase()&&x.gtin===(p.gtin||'').trim()&&x.lot===(p.lot||'').trim()&&(x.expiry||'')===(p.exp||'')&&(x.gtin||x.name.toLowerCase()===(p.name||'').trim().toLowerCase()));
  const {data,error}=await sb.rpc('add_stock',{p_location:p.loc||'',p_name:(p.name||'').trim(),p_gtin:(p.gtin||'').trim(),p_lot:(p.lot||'').trim(),p_expiry:p.exp||null,p_serial:(p.serial||'').trim(),p_qty:qty,p_note:note||''});
  if(error){say(error.message.includes('DUPLICATE_SERIAL')?'Serial number ('+p.serial+') was already counted. Not added twice.':'Could not save: '+error.message,error.message.includes('DUPLICATE')?'warn':'err');return false}
  const row=Array.isArray(data)?data[0]:data;
  if(p.gtin&&p.name)products[p.gtin]=p.name.trim();
  lastAct={id:row.id,before:before?{...before}:null};$('undoBtn').disabled=false;
  say('Added: '+(row.name||row.gtin)+' · '+(row.location||'no location')+' · total '+row.qty);
  loadStock();return true;
}
function expClass(e){if(!e)return'';const d=new Date(e+'T00:00'),t=new Date();t.setHours(0,0,0,0);if(d<t)return'bad';const s=new Date(t);s.setMonth(s.getMonth()+6);return d<=s?'soon':'ok'}
function renderStock(){
  $('sRows').textContent=stock.length;$('sQty').textContent=stock.reduce((s,x)=>s+(+x.qty||0),0);
  $('sExp').textContent=stock.filter(x=>['bad','soon'].includes(expClass(x.expiry))).length;
  $('locs').innerHTML=[...new Set(stock.map(x=>x.location).filter(Boolean))].map(x=>'<option value="'+esc(x)+'">').join('');
  const q=$('q').value.trim().toLocaleLowerCase();
  const rows=q?stock.filter(x=>[x.name,x.gtin,x.lot,x.location,x.note,who(x.counted_by)].join(' ').toLocaleLowerCase().includes(q)):stock;
  if(!stock.length){$('list').innerHTML='<div class="empty"><b>Nothing counted yet.</b><br>Enter a location above and scan the first barcode.</div>';return}
  if(!rows.length){$('list').innerHTML='<div class="empty">No rows match the search.</div>';return}
  const adm=role==='admin';
  $('list').innerHTML='<div class="scroll"><table class="stack"><thead><tr><th>Product</th><th>Location</th><th>Lot</th><th>Expiry</th><th style="text-align:right">Qty</th><th></th></tr></thead><tbody>'+rows.map(x=>{
    const ec=expClass(x.expiry);
    return '<tr'+(+x.qty?'':' class="zero"')+'><td class="full"><span class="nm">'+esc(x.name||'Unnamed product')+'</span><div class="code">'+esc(x.gtin)+(x.serials?.length?' · serial: '+esc(x.serials.join(', ')):'')+'</div>'+(x.note?'<div class="code">Note: '+esc(x.note)+'</div>':'')+'<div class="code">'+esc(who(x.counted_by))+' · '+esc(fmtDate(x.updated_at))+'</div></td>'
    +'<td>'+esc(x.location||'–')+'</td><td class="code">'+esc(x.lot||'–')+'</td><td>'+(x.expiry?'<span class="exp '+ec+'">'+fmtDate(x.expiry)+'</span>':'–')+'</td>'
    +'<td class="n">'+esc(x.qty)+'</td><td><div class="act"><button data-a="m" data-id="'+esc(x.id)+'" aria-label="Decrease by one">−1</button><button data-a="p" data-id="'+esc(x.id)+'" aria-label="Increase by one">+1</button>'+(adm?'<button data-a="d" data-id="'+esc(x.id)+'">Delete</button>':'')+'</div></td></tr>'}).join('')+'</tbody></table></div>';
}
$('kbForm').onsubmit=e=>{e.preventDefault();const v=$('kb').value;$('kb').value='';if(v.trim())scanned(v)};
$('manualBtn').onclick=()=>openCard({loc:loc()},'Manual entry');
$('card').onsubmit=async e=>{e.preventDefault();if(!pending)return;
  const p={...pending,loc:loc(),name:$('fName').value,gtin:$('fGtin').value.trim(),lot:$('fLot').value,exp:$('fExp').value,serial:$('fSer').value};
  if(await commit(p,Math.max(1,parseInt($('fQty').value)||1),$('fNote').value.trim())){hideCard();pending=null}};
$('cancelBtn').onclick=()=>{hideCard();pending=null;say('')};
$('card').addEventListener('click',e=>{const b=e.target.closest('[data-q]');if(!b)return;$('fQty').value=Math.max(1,(parseInt($('fQty').value)||1)+ +b.dataset.q)});
$('undoBtn').onclick=async()=>{if(!lastAct)return;const a=lastAct;lastAct=null;$('undoBtn').disabled=true;
  const r=a.before?await sb.from('stock_items').update({qty:a.before.qty,serials:a.before.serials,note:a.before.note,name:a.before.name}).eq('id',a.id):await sb.from('stock_items').delete().eq('id',a.id);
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
  hideCard();pending=null;closeOut();say('')};
function outMatches(p){
  let m=stock.filter(x=>(+x.qty||0)>0);
  if(p.serial){const s=m.filter(x=>(x.serials||[]).includes(p.serial));if(s.length)return s}
  m=m.filter(x=>x.gtin===p.gtin||(!p.gtin&&x.gtin===p.raw));
  if(p.lot)m=m.filter(x=>x.lot===p.lot);
  if(p.exp)m=m.filter(x=>(x.expiry||'')===p.exp);
  const l=loc().toLowerCase(),here=l?m.filter(x=>x.location.toLowerCase()===l):[];
  if(here.length)m=here;
  return m.sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999'));
}
const rowLabel=x=>(x.name||x.gtin||'Unnamed product');
function rowInfo(x){return [x.location||'no location',x.lot?'lot '+x.lot:'',x.expiry?'exp. '+fmtDate(x.expiry):'',x.serials?.length?'serial '+x.serials.join(', '):''].filter(Boolean).join(' · ')}
function handleOut(text){
  const p=parseCode(text);if(!p.raw){say('The code looks empty.','err');return false}
  const m=outMatches(p);
  if(!m.length){const nm=products[p.gtin]||p.gtin||p.raw;say('Not in stock: '+nm+(p.lot?' · lot '+p.lot:'')+(p.serial?' · serial '+p.serial:''),'err');return true}
  if(m.length===1&&$('auto').checked){takeOut(m[0],1,p.serial);return true}
  openOut(p,m);return false;
}
function openOut(p,m){
  outP=p;hideCard();$('outCard').hidden=false;$('outBg').hidden=false;
  $('oTitle').textContent='Take out: '+rowLabel(m[0]);
  if(m.length>1){outRow=null;$('oOne').hidden=true;
    $('oPick').innerHTML='<p class="sub" style="margin:0 0 8px">This item is in stock in '+m.length+' places. Which one?</p><div class="pick">'+m.map(x=>'<button type="button" data-id="'+esc(x.id)+'"><span>'+esc(rowInfo(x))+'</span><b>'+esc(x.qty)+'</b><small>'+esc(rowLabel(x))+' · counted '+esc(fmtDate(x.updated_at))+'</small></button>').join('')+'</div>';}
  else pickOut(m[0]);
}
function pickOut(x){outRow=x;$('oPick').innerHTML='';$('oOne').hidden=false;
  $('oInfo').textContent=rowInfo(x)+' · in stock: '+x.qty+(outP?.serial?' · serial '+outP.serial:'');
  $('oQty').value=1;$('oQty').max=x.qty;$('oQty').disabled=!!outP?.serial}
function closeOut(){$('outCard').hidden=true;$('outBg').hidden=true;outP=null;outRow=null}
$('outBg').onclick=()=>{closeOut();say('')};
$('oPick').onclick=e=>{const b=e.target.closest('button[data-id]');if(!b)return;const x=stock.find(s=>s.id===b.dataset.id);if(x)pickOut(x)};
$('outCard').addEventListener('click',e=>{const b=e.target.closest('[data-oq]');if(!b)return;$('oQty').value=Math.min(outRow?.qty||1,Math.max(1,(parseInt($('oQty').value)||1)+ +b.dataset.oq))});
$('oCancel').onclick=()=>{closeOut();say('')};
$('outCard').onsubmit=async e=>{e.preventDefault();if(!outRow)return;if(await takeOut(outRow,Math.max(1,parseInt($('oQty').value)||1),outP?.serial))closeOut()};
async function takeOut(x,qty,serial){
  const ser=serial&&(x.serials||[]).includes(serial)?serial:'';
  const {data,error}=await sb.rpc('remove_stock',{p_id:x.id,p_qty:qty,p_serial:ser});
  if(error){const m=error.message;say(m.includes('NOT_ENOUGH')?'Only '+m.split('NOT_ENOUGH:')[1]+' in stock, cannot take out '+qty+'.':m.includes('NOT_IN_STOCK')?'This row no longer exists.':m.includes('SERIAL_NOT')?'This serial number is not in stock.':'Could not take out: '+m,'err');loadStock();return false}
  const row=Array.isArray(data)?data[0]:data;
  lastAct={id:x.id,before:{...x}};$('undoBtn').disabled=false;
  say('Taken out: '+qty+' × '+rowLabel(row)+' · '+(row.location||'no location')+' · left '+row.qty,row.qty?'':'warn');
  loadStock();return true;
}
let delFn=null;
function confirmDel(text,fn){$('dlgText').textContent=text;delFn=fn;$('dlg').hidden=false}
$('dlgNo').onclick=()=>{$('dlg').hidden=true;delFn=null};
$('dlgYes').onclick=async()=>{$('dlg').hidden=true;const f=delFn;delFn=null;if(f)await f()};
$('list').onclick=async e=>{const b=e.target.closest('button[data-a]');if(!b)return;const x=stock.find(s=>s.id===b.dataset.id);if(!x)return;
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
$('csvBtn').onclick=()=>{if(!stock.length){say('Nothing to export.','warn');return}download('stock-'+today()+'.csv',toCsv([['Location','Product name','GTIN / code','Lot','Expiry','Serial no','Qty','Note','Counted by','Last updated']].concat(stock.map(x=>[x.location,x.name,x.gtin,x.lot,x.expiry,(x.serials||[]).join(', '),x.qty,x.note,who(x.counted_by),String(x.updated_at||'').slice(0,16).replace('T',' ')]))),'text/csv')};
$('sumBtn').onclick=()=>{if(!stock.length){say('Nothing to export.','warn');return}const m={};stock.forEach(x=>{const k=x.gtin||x.name;m[k]=m[k]||{name:x.name,gtin:x.gtin,qty:0,locs:new Set(),exp:''};m[k].qty+=+x.qty||0;if(x.location)m[k].locs.add(x.location);if(x.expiry&&(!m[k].exp||x.expiry<m[k].exp))m[k].exp=x.expiry});
  download('stock-totals-'+today()+'.csv',toCsv([['Product name','GTIN / code','Total qty','Earliest expiry','Locations']].concat(Object.values(m).map(v=>[v.name,v.gtin,v.qty,v.exp,[...v.locs].join(', ')]))),'text/csv')};
$('xDev').onclick=()=>download('devices-'+today()+'.csv',toCsv([['Device','Manufacturer','Serial no','GTIN','Customer / site','Department / room','Installation','Service interval (months)','Next service','Status','Note']].concat(devices.map(d=>[d.name,d.manufacturer,d.serial,d.gtin,d.site,d.room,d.installed_on,d.service_interval_months,d.next_service_on,STAT[d.status]||d.status,d.note]))),'text/csv');
$('xRec').onclick=async()=>{sayIn('xMsg','Preparing…');const {data,error}=await sb.from('service_records').select('*').order('done_on',{ascending:false}).limit(20000);if(error){sayIn('xMsg',error.message,'err');return}
  const dm={};devices.forEach(d=>dm[d.id]=d);
  download('service-records-'+today()+'.csv',toCsv([['Date','Device','Serial no','Customer / site','Work type','Result','Work done','Technician','Next service']].concat(data.map(r=>{const d=dm[r.device_id]||{};return [r.done_on,d.name,d.serial,d.site,KIND[r.kind]||r.kind,RES[r.result]||r.result,r.summary,who(r.technician),r.next_service_on]}))),'text/csv');sayIn('xMsg','')};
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
let dFilter='all',cur=null,newFiles=[];
async function loadDevices(){const {data,error}=await sb.from('devices').select('*').order('next_service_on',{ascending:true,nullsFirst:false}).limit(10000);if(error){sayIn('dMsg','Could not load devices: '+error.message,'err');return}devices=data;renderDevices()}
function dueClass(d){if(!d||d.status==='retired')return'';const t=today();if(d.next_service_on<t)return'bad';return d.next_service_on<=addMonths(t,1)?'soon':'ok'}
function renderDevices(){
  const act=devices.filter(d=>d.status!=='retired');
  $('dAll').textContent=act.length;$('dSoon').textContent=act.filter(d=>dueClass(d)==='soon').length;$('dLate').textContent=act.filter(d=>dueClass(d)==='bad').length;
  $('sites').innerHTML=[...new Set(devices.map(d=>d.site).filter(Boolean))].map(x=>'<option value="'+esc(x)+'">').join('');
  const q=$('dq').value.trim().toLocaleLowerCase();
  let rows=devices.filter(d=>!q||[d.name,d.manufacturer,d.serial,d.gtin,d.site,d.room].join(' ').toLocaleLowerCase().includes(q));
  if(dFilter==='soon')rows=rows.filter(d=>dueClass(d)==='soon');if(dFilter==='late')rows=rows.filter(d=>dueClass(d)==='bad');if(dFilter==='repair')rows=rows.filter(d=>d.status==='in_repair');
  if(!devices.length){$('dList').innerHTML='<div class="empty"><b>No devices yet.</b><br>Scan a device barcode or press "Add new device".</div>';return}
  if(!rows.length){$('dList').innerHTML='<div class="empty">No devices match this filter.</div>';return}
  $('dList').innerHTML=rows.map(d=>{const c=dueClass(d);return '<div class="dev" data-id="'+esc(d.id)+'" role="button" tabindex="0"><div><span class="nm">'+esc(d.name)+'</span>'+(d.status==='in_repair'?' <span class="badge" style="color:var(--red)">Faulty</span>':d.status==='retired'?' <span class="badge">Retired</span>':'')+'<div class="meta">'+esc([d.site,d.room].filter(Boolean).join(' · ')||'No location set')+'</div><div class="code">'+esc(d.serial?'SN '+d.serial:'')+(d.manufacturer?' · '+esc(d.manufacturer):'')+'</div></div><div style="text-align:right">'+(d.next_service_on?'<span class="exp '+c+'">'+fmtDate(d.next_service_on)+'</span><div class="meta">next service</div>':'<span class="meta">no service date</span>')+'</div></div>'}).join('');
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
function openDevice(d,pre){
  cur=d;show('devList',false);show('devDetail',true);scrollTo(0,0);
  const v=d||pre||{};
  $('ddTitle').textContent=d?d.name:'New device';$('ddSub').textContent=d?[d.site,d.room].filter(Boolean).join(' · '):'Fill in the details and save; then you can add service records.';
  $('dName').value=v.name||'';$('dMan').value=v.manufacturer||'';$('dSer').value=v.serial||'';$('dGtin').value=v.gtin||'';$('dSite').value=v.site||'';$('dRoom').value=v.room||'';
  $('dInst').value=v.installed_on||'';$('dInt').value=v.service_interval_months||'';$('dNext').value=v.next_service_on||'';$('dStat').value=v.status||'active';$('dNote').value=v.note||'';
  $('dSave').textContent=d?'Save changes':'Save device';show('dDel',!!d&&role==='admin');show('histBox',!!d);show('recForm',false);
  if(d)loadRecords();else $('dName').focus();
}
$('devBack').onclick=()=>{cur=null;show('devDetail',false);show('devList',true);sayIn('dMsg','')};
$('devForm').onsubmit=async e=>{e.preventDefault();
  const row={name:$('dName').value.trim(),manufacturer:$('dMan').value.trim(),serial:$('dSer').value.trim(),gtin:$('dGtin').value.trim(),site:$('dSite').value.trim(),room:$('dRoom').value.trim(),
    installed_on:$('dInst').value||null,service_interval_months:parseInt($('dInt').value)||null,next_service_on:$('dNext').value||null,status:$('dStat').value,note:$('dNote').value.trim()};
  if(!row.next_service_on&&row.installed_on&&row.service_interval_months)row.next_service_on=addMonths(row.installed_on,row.service_interval_months);
  const r=cur?await sb.from('devices').update(row).eq('id',cur.id).select().single():await sb.from('devices').insert(row).select().single();
  if(r.error){sayIn('dMsg',r.error.message.includes('devices_gtin_serial')?'A device with this serial number already exists.':'Could not save: '+r.error.message,'err');show('devList',true);show('devDetail',false);return}
  await loadDevices();openDevice(devices.find(x=>x.id===r.data.id)||r.data);$('ddSub').textContent='Saved. '+$('ddSub').textContent};
$('dDel').onclick=()=>confirmDel('"'+cur.name+'" and all its service records? This cannot be undone.',async()=>{const r=await sb.from('devices').delete().eq('id',cur.id);if(r.error){alert(r.error.message);return}$('devBack').onclick();loadDevices()});

async function loadRecords(){
  if(!cur)return;
  const [{data:recs},{data:files}]=await Promise.all([sb.from('service_records').select('*').eq('device_id',cur.id).order('done_on',{ascending:false}),sb.from('service_files').select('*').eq('device_id',cur.id)]);
  const fm={};(files||[]).forEach(f=>{(fm[f.record_id||'none']=fm[f.record_id||'none']||[]).push(f)});
  $('recList').innerHTML=(recs&&recs.length)?recs.map(r=>'<div class="rec"><div class="h"><span>'+esc(fmtDate(r.done_on))+' · '+esc(KIND[r.kind]||r.kind)+'</span><span class="exp '+(r.result==='ok'?'ok':r.result==='limited'?'soon':'bad')+'">'+esc(RES[r.result]||r.result)+'</span></div>'
    +(r.summary?'<p style="margin:6px 0;white-space:pre-wrap">'+esc(r.summary)+'</p>':'')+'<div class="code">'+esc(who(r.technician))+(r.next_service_on?' · next service '+esc(fmtDate(r.next_service_on)):'')+'</div>'
    +((fm[r.id]||[]).length?'<div class="files">'+fm[r.id].map(f=>'<button type="button" data-path="'+esc(f.path)+'">'+esc(f.file_name)+'</button>').join('')+'</div>':'')+'</div>').join('')
    :'<div class="empty">No service records for this device yet.</div>';
}
$('recList').onclick=async e=>{const b=e.target.closest('button[data-path]');if(!b)return;b.disabled=true;const {data,error}=await sb.storage.from('protocols').createSignedUrl(b.dataset.path,600);b.disabled=false;if(error){alert('Could not open the file: '+error.message);return}window.open(data.signedUrl,'_blank')};
$('recNew').onclick=()=>{newFiles=[];renderFiles();$('rDate').value=today();$('rKind').value='maintenance';$('rRes').value='ok';$('rSum').value='';$('rNext').value=cur.service_interval_months?addMonths(today(),cur.service_interval_months):'';show('recForm',true);$('rSum').focus()};
$('rDate').onchange=()=>{if(cur?.service_interval_months&&$('rDate').value)$('rNext').value=addMonths($('rDate').value,cur.service_interval_months)};
$('rCancel').onclick=()=>show('recForm',false);
$('rCam').onclick=()=>{$('rCamIn').value='';$('rCamIn').click()};
$('rPick').onclick=()=>{$('rPickIn').value='';$('rPickIn').click()};
$('rCamIn').onchange=async e=>{for(const f of e.target.files)newFiles.push(await shrink(f));renderFiles()};
$('rPickIn').onchange=async e=>{for(const f of e.target.files){if(f.size>20*1024*1024){alert(f.name+' 20 MB\' is larger than 20 MB.');continue}newFiles.push(f.type.startsWith('image/')?await shrink(f):f)}renderFiles()};
function renderFiles(){$('rFiles').innerHTML=newFiles.map((f,i)=>'<button type="button" data-i="'+i+'">'+esc(f.name)+' ✕</button>').join('')}
$('rFiles').onclick=e=>{const b=e.target.closest('button[data-i]');if(b){newFiles.splice(+b.dataset.i,1);renderFiles()}};
async function shrink(file){try{const img=await loadImg(file);const k=Math.min(1,2200/Math.max(img.naturalWidth,img.naturalHeight));const c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*k);c.height=Math.round(img.naturalHeight*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.82));return new File([b],'protocol-'+Date.now()+'.jpg',{type:'image/jpeg'})}catch(e){return file}}
$('recForm').onsubmit=async e=>{e.preventDefault();$('rSave').disabled=true;$('rSave').textContent='Kaydediliyor…';
  try{
    const rec={device_id:cur.id,done_on:$('rDate').value,kind:$('rKind').value,result:$('rRes').value,summary:$('rSum').value.trim(),next_service_on:$('rNext').value||null};
    const {data:r,error}=await sb.from('service_records').insert(rec).select().single();if(error)throw error;
    for(const f of newFiles){
      const safe=f.name.normalize('NFKD').replace(/[^\w.\-]+/g,'_').slice(-80);
      const path=cur.id+'/'+r.id+'/'+Date.now()+'-'+safe;
      const up=await sb.storage.from('protocols').upload(path,f,{contentType:f.type||'application/octet-stream'});if(up.error)throw up.error;
      const ins=await sb.from('service_files').insert({record_id:r.id,device_id:cur.id,path,file_name:f.name,mime:f.type||''});if(ins.error)throw ins.error;
    }
    if(cur.status==='in_repair'&&rec.result==='ok')await sb.from('devices').update({status:'active'}).eq('id',cur.id);
    show('recForm',false);newFiles=[];await loadDevices();cur=devices.find(x=>x.id===cur.id)||cur;$('dNext').value=cur.next_service_on||'';$('dStat').value=cur.status;await loadRecords();
  }catch(err){alert('Could not save: '+(err.message||err))}
  $('rSave').disabled=false;$('rSave').textContent='Save service record'};

/* ================= TEAM ================= */
const ROLE={pending:'Pending',tech:'Technician',admin:'Admin'};
function renderTeam(){if(role!=='admin')return;$('team').innerHTML=Object.values(people).map(p=>'<tr><td>'+esc(p.full_name||'(no name)')+(p.id===me.id?' (you)':'')+'</td><td>'+(p.id===me.id?ROLE[p.role]:'<select data-id="'+esc(p.id)+'">'+Object.keys(ROLE).map(k=>'<option value="'+k+'"'+(k===p.role?' selected':'')+'>'+ROLE[k]+'</option>').join('')+'</select>')+'</td></tr>').join('')}
$('team').onchange=async e=>{const s=e.target.closest('select[data-id]');if(!s)return;const r=await sb.from('profiles').update({role:s.value}).eq('id',s.dataset.id);if(r.error)alert(r.error.message);loadPeople()};
$('nameForm').onsubmit=async e=>{e.preventDefault();const n=$('myName').value.trim();if(!n)return;const r=await sb.from('profiles').update({full_name:n}).eq('id',me.id);if(!r.error){$('me').textContent=n+(role==='admin'?' · admin':'');loadPeople()}};

try{$('loc').value=localStorage.getItem('inv.loc')||'';$('auto').checked=localStorage.getItem('inv.auto')==='1'}catch(e){}
$('loc').onchange=()=>{try{localStorage.setItem('inv.loc',$('loc').value)}catch(e){}};
$('auto').onchange=()=>{try{localStorage.setItem('inv.auto',$('auto').checked?'1':'0')}catch(e){}};
sb.auth.onAuthStateChange((ev)=>{if(ev==='SIGNED_OUT')location.reload()});
boot();
}
