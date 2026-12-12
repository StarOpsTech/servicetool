/* Brand (white label). Loaded in <head> right after config.js.
   Default: the Asteria look built into index.html. A deployment picks another brand in config.js:
     window.APP_CONFIG = { url, key, brand: "bracco" }
   which loads brands/<id>/brand.js; that file calls setBrand({...}) (see brands/README.md).
   Nothing about a customer is hard-coded in the app: name, logos, colours, font, icons and manifest come from here. */
(()=>{
window.BRAND={id:'asteria',name:'Asteria Service Tool',short:'Service Tool',team:'Asteria · Service team'};
const id=(window.APP_CONFIG&&window.APP_CONFIG.brand)||'';
if(!/^[a-z0-9-]+$/.test(id))return;
const dir='brands/'+id+'/';
const vars=o=>Object.entries(o||{}).map(([k,v])=>'--'+k+':'+v).join(';');
window.setBrand=b=>{
  const B=Object.assign(window.BRAND,b,{id});
  const u=p=>p?dir+p:'';
  const head=document.head;
  const add=(tag,attrs)=>{const e=document.createElement(tag);for(const k in attrs)e.setAttribute(k,attrs[k]);head.appendChild(e);return e};
  const set=(sel,attr,val)=>{const e=document.querySelector(sel);if(e&&val)e.setAttribute(attr,val)};
  document.title=B.name;
  set('meta[name=theme-color]','content',B.theme);
  set('meta[name=description]','content',B.name+': stock count, device service tracking and protocols for the service team.');
  set('meta[name=apple-mobile-web-app-title]','content',B.short);
  set('link[rel=manifest]','href',u(B.manifest));
  const ic=B.icons||{};
  set('link[rel=icon][sizes="32x32"]','href',u(ic.i32));
  set('link[rel=icon][sizes="192x192"]','href',u(ic.i192));
  set('link[rel=apple-touch-icon]','href',u(ic.apple));
  if(B.font&&B.font.href)add('link',{rel:'stylesheet',href:B.font.href});
  const c=B.colors||{},L=B.logo||{};
  let css=':root{'+vars(c.light)+(B.font?';--font:'+B.font.family:'')+'}'
    +'@media (prefers-color-scheme:dark){:root:not([data-theme=light]){'+vars(c.dark)+'}}'
    +':root[data-theme=dark]{'+vars(c.dark)+'}';
  const h=L.height||{};
  if(h.bar)css+='.brand img{height:'+h.bar+'px}';
  if(h.auth)css+='.authlogo img{height:'+h.auth+'px}';
  if(h.print)css+='.printhead img{height:'+h.print+'px}';
  if(h.live)css+='.live .lbrand img{height:'+h.live+'px}';
  if(B.poweredBy)css+='.pwr{display:flex;align-items:center;justify-content:center;gap:8px;margin:8px auto 0;padding:12px 16px calc(12px + env(safe-area-inset-bottom,0px));color:var(--mut);font-size:12px;text-decoration:none}'
    +'#vApp{display:flex;flex-direction:column;min-height:100dvh}#vApp>*{width:100%}#vApp>.pwr{margin-top:auto;padding-top:24px;padding-bottom:16px}.pwr img{height:14px;width:auto;display:block}.pwr .dk{display:none}'
    +'@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .pwr .lt{display:none}:root:not([data-theme=light]) .pwr .dk{display:block}}'
    +':root[data-theme=dark] .pwr .lt{display:none}:root[data-theme=dark] .pwr .dk{display:block}';
  add('style',{id:'brandcss'}).textContent=css;
  const swap=()=>{
    document.querySelectorAll('img[data-logo]').forEach(i=>{const s=L[i.dataset.logo==='dark'?'onDark':'onLight'];if(s){i.src=u(s);if(i.alt)i.alt=B.org||B.name}});
    document.querySelectorAll('[data-brand]').forEach(e=>{const t=B[e.dataset.brand];if(t)e.textContent=t});
    const inst=document.querySelector('.inst img');if(inst&&ic.i192)inst.src=u(ic.i192);
    // "Powered by Asteria" at the bottom of the sign-in pages and of the app (the Asteria logo stays in brand/).
    if(B.poweredBy)document.querySelectorAll('.authpage,#vApp').forEach(v=>{
      const p=document.createElement('p');p.className='pwr';
      p.innerHTML='<span>Powered by</span><img class="lt" src="brand/asteria-logo-dark-text.svg" alt="Asteria"><img class="dk" src="brand/asteria-logo-light-text.svg" alt="Asteria">';
      v.appendChild(p)});
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',swap);else swap();
};
// Parser-blocking on purpose: the brand is applied before the page paints, so the default look never flashes.
document.write('<script src="'+dir+'brand.js"><\/script>');
})();
