/* PWA: service worker + install hint (Android prompt, iOS "Add to Home Screen" note). */
(()=>{
const $=id=>document.getElementById(id);
if('serviceWorker' in navigator){addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}))}
const KEY='inv-install-dismissed';
const get=()=>{try{return localStorage.getItem(KEY)}catch(e){return null}};
const set=()=>{try{localStorage.setItem(KEY,String(Date.now()))}catch(e){}};
const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const dismissed=()=>{const t=Number(get()||0);return t&&Date.now()-t<14*864e5};
if(standalone||dismissed())return;
let ev=null;
const box=$('inst'),go=$('instGo');
$('instX').onclick=()=>{box.hidden=true;set()};
addEventListener('beforeinstallprompt',e=>{e.preventDefault();ev=e;go.hidden=false;box.hidden=false});
go.onclick=async()=>{if(!ev)return;ev.prompt();const r=await ev.userChoice.catch(()=>null);ev=null;box.hidden=true;if(r&&r.outcome!=='accepted')set()};
addEventListener('appinstalled',()=>{box.hidden=true});
const ios=/iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
if(ios){$('instTxt').textContent='Tap the Share button, then "Add to Home Screen".';go.hidden=true;setTimeout(()=>{box.hidden=false},1500)}
})();
