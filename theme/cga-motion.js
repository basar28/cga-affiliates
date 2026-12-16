/* CGA motion layer. Same design, same layout: only how things move.
   01 press  02 sliding indicators  03 counters  04 expanding card  05 magnetic buttons  06 pointer spotlight
   07 icon morphs  08 expanding button  09 slide direction  10 animated sorting  11 drag  12 interruptible  13 animated undo
   Loaded before cga.js. Every block is independent and fails silently. */
(function(){
'use strict';
var D=document,W=window;
var RM=!!(W.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
var FINE=!!(W.matchMedia&&matchMedia('(hover:hover) and (pointer:fine)').matches);
var EASE='cubic-bezier(.2,.8,.2,1)';
var HAS_IND=('scale' in D.documentElement.style)&&('translate' in D.documentElement.style);
function $(s,r){return (r||D).querySelector(s)}
function $$(s,r){return Array.prototype.slice.call((r||D).querySelectorAll(s))}
function safe(fn){try{fn()}catch(e){if(W.console&&console.warn)console.warn('[cga-motion]',e)}}
function anim(el,kf,o){if(RM||!el||!el.animate)return null;try{return el.animate(kf,o)}catch(e){return null}}
function near(e,s){var t=e.target;return t&&t.closest?t.closest(s):null}
function ready(fn){if(D.readyState==='loading')D.addEventListener('DOMContentLoaded',fn);else fn()}

/* ---------- 10 animated sorting (FLIP). Called by the shop grid render in cga.js ---------- */
W.cgaFlip={
  snap:function(g){if(RM||!g||!g.animate)return null;var m=new Map(),vh=W.innerHeight;
    $$('.pc',g).forEach(function(c){var k=c.querySelector('[data-q]');if(!k)return;var r=c.getBoundingClientRect();if(r.bottom<-vh||r.top>2*vh)return;m.set(k.getAttribute('data-q'),r)});return m},
  play:function(g,m){if(!m||!m.size)return;var vh=W.innerHeight,n=0;
    $$('.pc',g).forEach(function(c){if(n>60)return;var k=c.querySelector('[data-q]');if(!k)return;var r=c.getBoundingClientRect();if(r.bottom<-vh||r.top>2*vh)return;n++;
      var o=m.get(k.getAttribute('data-q'));
      if(o){var dx=o.left-r.left,dy=o.top-r.top;if(Math.abs(dx)<1&&Math.abs(dy)<1)return;
        anim(c,[{transform:'translate('+dx+'px,'+dy+'px)'},{transform:'none'}],{duration:420,easing:EASE})}
      else anim(c,[{opacity:0,transform:'scale(.94)'},{opacity:1,transform:'none'}],{duration:260,easing:'ease-out'})})}
};

/* ---------- 13 animated undo. Called by the cart in cga.js after a line is removed ---------- */
var undoT=0,restoreVid=0;
W.cgaUndo=function(ln){safe(function(){
  var t=$('#utoast');
  if(!t){t=D.createElement('div');t.id='utoast';t.className='utoast';t.setAttribute('role','status');t.innerHTML='<span></span><button type="button">Undo</button>';D.body.appendChild(t)}
  var name=String(ln.product_title||'Item');if(name.length>34)name=name.slice(0,33)+'…';
  t.firstChild.textContent='Removed: '+name;
  t.lastChild.onclick=function(){
    var p=ln.properties&&Object.keys(ln.properties).length?ln.properties:undefined;
    restoreVid=ln.variant_id;
    if(W.cgaAddVariant)W.cgaAddVariant(ln.variant_id,ln.quantity||1,ln.product_title||'',p);
    t.classList.remove('on');clearTimeout(undoT)};
  t.classList.add('on');clearTimeout(undoT);undoT=setTimeout(function(){t.classList.remove('on')},6000)})};

ready(function(){

/* cart lines: slide out on remove, slide back in on undo */
safe(function(){
  var lines=$('#lines');if(!lines)return;
  lines.addEventListener('click',function(e){var d=near(e,'[data-dec]');if(!d||d.getAttribute('data-q2')!=='1')return;
    anim(d.closest('.line'),[{opacity:1,transform:'none'},{opacity:0,transform:'translateX(24px)'}],{duration:200,easing:'ease-in',fill:'forwards'})},true);
  new MutationObserver(function(){if(!restoreVid)return;var b=$('[data-dec^="'+restoreVid+':"]',lines);if(!b)return;restoreVid=0;
    anim(b.closest('.line'),[{opacity:0,transform:'translateX(24px)'},{opacity:1,transform:'none'}],{duration:320,easing:EASE})}).observe(lines,{childList:true});
});

/* ---------- 01 button press: quick squeeze down, springy release, always from the current state ---------- */
safe(function(){
  if(RM||!HAS_IND)return;
  var PRESS='.bigbtn,.pill,.add,.madd,.ckout,.wa,.save,.skip,.chip,.fxc,.tg,.cbtn,.heart,.ct,.ctile,.fbtn2,.burger,.acctbtn,.fzbtn,.cpbtn,.cols button,.qty button,.fab,.bx-add,.sp-btn,.utoast button';
  var cur=null,pa=null;
  function now(el){var s=getComputedStyle(el).scale;return !s||s==='none'?'1':s}
  function up(){if(!cur)return;var el=cur,from=now(el);cur=null;if(pa){try{pa.cancel()}catch(e){}pa=null}
    anim(el,{scale:[from,'1']},{duration:280,easing:'cubic-bezier(.3,1.6,.5,1)'})}
  D.addEventListener('pointerdown',function(e){var el=near(e,PRESS);if(!el||el.disabled)return;up();cur=el;
    var from=now(el);pa=anim(el,{scale:[from,el.classList.contains('ctile')?'.98':'.95']},{duration:110,easing:'ease-out',fill:'forwards'})},{passive:true});
  ['pointerup','pointercancel','dragstart','blur'].forEach(function(n){W.addEventListener(n,up,{passive:true})});
});

/* ---------- 05 magnetic buttons + 06 pointer spotlight (mouse only) ---------- */
safe(function(){
  if(RM||!FINE||!HAS_IND)return;
  var MAG='.discover,.bigbtn,.ckout,.madd,.pill.solid,.sp-btn',mag=null,raf=0,ev=null;
  function release(){if(!mag)return;var el=mag;mag=null;var from=getComputedStyle(el).translate;el.style.translate='';
    if(from&&from!=='none')anim(el,{translate:[from,'0px 0px']},{duration:380,easing:EASE})}
  function frame(){raf=0;var e=ev;if(!e)return;
    var el=near(e,MAG);
    if(el!==mag){release();mag=el&&!el.disabled?el:null}
    if(mag){var r=mag.getBoundingClientRect(),x=(e.clientX-(r.left+r.width/2))*.22,y=(e.clientY-(r.top+r.height/2))*.3;
      mag.style.translate=Math.max(-8,Math.min(8,x)).toFixed(1)+'px '+Math.max(-6,Math.min(6,y)).toFixed(1)+'px'}
    var c=near(e,'.ctile');
    if(c){var s=c.__spot;if(!s){s=D.createElement('i');s.className='mspot';s.setAttribute('aria-hidden','true');c.appendChild(s);c.__spot=s}
      var q=c.getBoundingClientRect();s.style.setProperty('--mx',(e.clientX-q.left).toFixed(0)+'px');s.style.setProperty('--my',(e.clientY-q.top).toFixed(0)+'px')}}
  D.addEventListener('pointermove',function(e){if(e.pointerType&&e.pointerType!=='mouse')return;ev=e;if(!raf)raf=requestAnimationFrame(frame)},{passive:true});
  D.addEventListener('pointerleave',release);W.addEventListener('blur',release);
});

/* ---------- 02 sliding indicators: products-per-row switch and the site navigation ---------- */
safe(function(){
  function segMove(g){var i=g.__ind;if(!i)return;
    var b=$$('button[aria-pressed="true"]',g).filter(function(x){return x.offsetParent!==null})[0];
    if(!b){i.style.opacity='0';g.__shown=false;return}
    var jump=!g.__shown||RM;if(jump)i.style.transition='none';
    i.style.width=b.offsetWidth+'px';i.style.height=b.offsetHeight+'px';i.style.transform='translate('+b.offsetLeft+'px,'+b.offsetTop+'px)';i.style.opacity='1';
    if(jump){void i.offsetWidth;i.style.transition=''}g.__shown=true}
  function segInit(g){if(g.__ind)return;var i=D.createElement('i');i.className='seg-ind';i.setAttribute('aria-hidden','true');g.appendChild(i);g.__ind=i;g.classList.add('has-ind');
    new MutationObserver(function(){segMove(g)}).observe(g,{attributes:true,attributeFilter:['aria-pressed'],subtree:true});segMove(g)}
  var pend=0;function scan(){pend=0;$$('.cols').forEach(segInit)}
  new MutationObserver(function(){if(!pend)pend=setTimeout(scan,120)}).observe(D.body,{childList:true,subtree:true});
  scan();
  W.addEventListener('resize',function(){$$('.cols.has-ind').forEach(function(g){g.__shown=false;segMove(g)})});

  if(!FINE)return;
  function navTo(nav,a){var i=nav.__ni;
    if(!i){i=D.createElement('i');i.className='nav-ind';i.setAttribute('aria-hidden','true');nav.appendChild(i);nav.__ni=i;nav.classList.add('has-nav-ind')}
    if(!a){i.style.opacity='0';nav.__nshown=false;return}
    var op=i.offsetParent||D.body,o=op.getBoundingClientRect(),r=a.getBoundingClientRect();
    var jump=!nav.__nshown||RM;if(jump)i.style.transition='none';
    i.style.width=r.width+'px';i.style.transform='translate('+(r.left-o.left).toFixed(1)+'px,'+(r.bottom-o.top+3).toFixed(1)+'px)';i.style.opacity='1';
    if(jump){void i.offsetWidth;i.style.transition=''}nav.__nshown=true}
  D.addEventListener('pointerover',function(e){var a=near(e,'.topnav a,.sb-nav a');if(!a)return;navTo(a.closest('.topnav,.sb-nav'),a)},{passive:true});
  D.addEventListener('pointerout',function(e){var nav=near(e,'.topnav,.sb-nav');if(!nav||(e.relatedTarget&&nav.contains(e.relatedTarget)&&e.relatedTarget.closest('a')))return;
    navTo(nav,nav.querySelector('a[aria-current]'))},{passive:true});
});

/* ---------- 03 number counters: stats count up once; the cart badge rolls in the direction it changed ---------- */
var cartN=null,onCart=[];
safe(function(){
  if(!RM&&'IntersectionObserver' in W){
    var io=new IntersectionObserver(function(es){es.forEach(function(en){if(!en.isIntersecting)return;io.unobserve(en.target);var el=en.target,txt=el.textContent,m=/^(\D*)(\d[\d,]*)(.*)$/.exec(txt.trim());
      if(!m)return;var end=parseInt(m[2].replace(/,/g,''),10);if(!(end>0))return;var comma=m[2].indexOf(',')>-1,t0=0;
      el.style.minWidth=el.offsetWidth+'px';
      function step(t){if(!t0)t0=t;var p=Math.min(1,(t-t0)/1100),v=Math.round(end*(1-Math.pow(1-p,3)));
        if(p<1){el.textContent=m[1]+(comma?v.toLocaleString('en-US'):String(v))+m[3];requestAnimationFrame(step)}else{el.textContent=txt;el.style.minWidth=''}}
      requestAnimationFrame(step)})},{threshold:.6});
    $$('.stat b').forEach(function(b){io.observe(b)})}
  function watchCount(el){var prev=parseInt(el.textContent,10)||0;
    new MutationObserver(function(){var v=parseInt(el.textContent,10)||0;if(v===prev)return;var up=v>prev;prev=v;
      anim(el,[{transform:'translateY('+(up?'70%':'-70%')+')',opacity:0},{transform:'none',opacity:1}],{duration:260,easing:EASE})}).observe(el,{childList:true,characterData:true,subtree:true})}
  var all=$$('[data-count]');all.forEach(watchCount);
  if(all[0]){cartN=parseInt(all[0].textContent,10)||0;
    new MutationObserver(function(){var v=parseInt(all[0].textContent,10)||0;if(v===cartN)return;var up=v>cartN;cartN=v;onCart.forEach(function(f){safe(function(){f(up,v)})})}).observe(all[0],{childList:true,characterData:true,subtree:true})}
});

/* ---------- 07 icon morphs: Add turns into a tick, the heart pops when saved (burger to X is CSS) ---------- */
safe(function(){
  var last=null;
  D.addEventListener('click',function(e){var b=near(e,'.add,.madd,.bx-add');if(b&&!b.disabled)last={el:b,t:Date.now()};
    var h=near(e,'[data-w]');if(h)setTimeout(function(){if(h.getAttribute('aria-pressed')==='true')anim(h.querySelector('svg'),[{transform:'scale(1)'},{transform:'scale(1.4)'},{transform:'scale(1)'}],{duration:340,easing:'ease-out'})},0)},true);
  onCart.push(function(up){if(!up||!last||Date.now()-last.t>6000)return;var b=last.el;last=null;if(!b.isConnected||b.__m)return;
    var html=b.innerHTML;b.__m=1;b.style.minWidth=b.offsetWidth+'px';b.classList.add('is-done');
    b.innerHTML='<svg class="ck" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span class="mvh">Added</span>';
    setTimeout(function(){b.__m=0;if(!b.isConnected)return;b.innerHTML=html;b.classList.remove('is-done');b.style.minWidth=''},1300)});
});

/* ---------- 08 expanding button: the floating cart button opens into a label after an add ---------- */
safe(function(){
  var fab=$('#fab'),t=0;if(!fab)return;
  var l=D.createElement('span');l.className='fab-l';l.textContent='Added';fab.appendChild(l);
  onCart.push(function(up){if(!up)return;fab.classList.add('xl');clearTimeout(t);t=setTimeout(function(){fab.classList.remove('xl')},2200)});
});

/* ---------- 09 slide direction: category tiles slide in from the side you are heading to ---------- */
safe(function(){
  D.addEventListener('click',function(e){var b=near(e,'[data-tile]');if(!b)return;
    var back=b.getAttribute('data-tile')==='0'||b.classList.contains('back'),rtl=D.documentElement.dir==='rtl';
    D.documentElement.style.setProperty('--cdir',(back?-1:1)*(rtl?-1:1))},true);
});

/* ---------- 04 expanding card: quick view grows out of the product you clicked ---------- */
safe(function(){
  var modal=$('#modal'),from=null;if(!modal||RM)return;
  D.addEventListener('click',function(e){var q=near(e,'[data-q]');if(!q)return;var c=q.closest('.pc')||q;from={r:c.getBoundingClientRect(),t:Date.now()}},true);
  new MutationObserver(function(){if(!modal.classList.contains('on')||!from||Date.now()-from.t>700)return;var f=from.r;from=null;
    var box=$('.mbox',modal);if(!box||!f.width)return;var r=box.getBoundingClientRect();if(!r.width)return;
    var s=Math.max(.2,Math.min(1,f.width/r.width)),dx=(f.left+f.width/2)-(r.left+r.width/2),dy=(f.top+f.height/2)-(r.top+r.height/2);
    anim(box,[{transform:'translate('+dx.toFixed(1)+'px,'+dy.toFixed(1)+'px) scale('+s.toFixed(3)+')',opacity:.3},{transform:'none',opacity:1}],{duration:420,easing:EASE})}).observe(modal,{attributes:true,attributeFilter:['class']});
});

/* ---------- 11 drag: drag the category rows to scroll them (with momentum); drag a product onto the cart ---------- */
safe(function(){
  var ds=null,block=0,SCROLL='.ctrack,#ctiles';
  D.addEventListener('pointerdown',function(e){if(e.pointerType!=='mouse'||e.button!==0)return;var t=near(e,SCROLL);if(!t||t.scrollWidth<=t.clientWidth+4)return;
    ds={el:t,x:e.clientX,sl:t.scrollLeft,moved:false,v:0,lx:e.clientX,lt:performance.now()}},{passive:true});
  W.addEventListener('pointermove',function(e){if(!ds)return;var dx=e.clientX-ds.x;if(!ds.moved&&Math.abs(dx)<6)return;
    ds.moved=true;ds.el.classList.add('is-drag');ds.el.scrollLeft=ds.sl-dx;var n=performance.now();ds.v=(e.clientX-ds.lx)/Math.max(1,n-ds.lt);ds.lx=e.clientX;ds.lt=n},{passive:true});
  function end(){if(!ds)return;var d=ds;ds=null;if(!d.moved)return;d.el.classList.remove('is-drag');block=performance.now();
    var v=RM?0:d.v*16;(function step(){if(Math.abs(v)<.4||ds)return;d.el.scrollLeft-=v;v*=.94;requestAnimationFrame(step)})()}
  W.addEventListener('pointerup',end);W.addEventListener('pointercancel',end);
  D.addEventListener('click',function(e){if(performance.now()-block<120){e.stopPropagation();e.preventDefault()}},true);

  var pid=null;
  D.addEventListener('dragstart',function(e){if(near(e,SCROLL)){e.preventDefault();return}
    var im=near(e,'.pc .pimg');if(!im)return;pid=im.getAttribute('data-q');
    try{e.dataTransfer.setData('text/plain',pid);e.dataTransfer.effectAllowed='copy'}catch(_){}
    D.body.classList.add('dnd-on')});
  function clear(){pid=null;D.body.classList.remove('dnd-on');$$('.dnd-over').forEach(function(x){x.classList.remove('dnd-over')})}
  D.addEventListener('dragend',clear);
  D.addEventListener('dragover',function(e){if(!pid)return;var t=near(e,'[data-open-cart]');if(!t)return;e.preventDefault();try{e.dataTransfer.dropEffect='copy'}catch(_){}t.classList.add('dnd-over')});
  D.addEventListener('dragleave',function(e){var t=near(e,'[data-open-cart]');if(t&&!t.contains(e.relatedTarget))t.classList.remove('dnd-over')});
  D.addEventListener('drop',function(e){if(!pid)return;var t=near(e,'[data-open-cart]');if(!t)return;e.preventDefault();
    var c=$('.pc .pimg[data-q="'+String(pid).replace(/"/g,'')+'"]'),b=c&&c.closest('.pc').querySelector('.add:not([disabled])');clear();if(b)b.click()});
});

});
})();
