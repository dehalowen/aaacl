import { randomBytes } from 'node:crypto';
import { escapeHtml } from '../routes/roblox-oauth.routes.js';

/**
 * Razor-sharp inline geometric faceted purple S crystal emblem for SINGULARITY (SNG).
 * Zero external requests, crisp at every DPI.
 * (Roblox Creator Hub App Listing thumbnail asset reference: 78281860581469)
 */
export function renderSngCrystalEmblem(size = 44, className = 'sng-emblem'): string {
  return `<svg class="${escapeHtml(className)}" width="${size}" height="${size}" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="sng-facet-hi" x1="18" y1="8" x2="104" y2="112" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#E9D5FF"/>
      <stop offset="35%" stop-color="#C084FC"/>
      <stop offset="72%" stop-color="#7C3AED"/>
      <stop offset="100%" stop-color="#3B0764"/>
    </linearGradient>
    <linearGradient id="sng-facet-mid" x1="100" y1="12" x2="20" y2="108" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#A855F7"/>
      <stop offset="55%" stop-color="#6D28D9"/>
      <stop offset="100%" stop-color="#1E1B4B"/>
    </linearGradient>
    <linearGradient id="sng-edge" x1="0" y1="0" x2="120" y2="120" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#F5D0FE"/>
      <stop offset="100%" stop-color="#7C3AED"/>
    </linearGradient>
  </defs>
  <polygon points="60,4 106,30 106,90 60,116 14,90 14,30" fill="rgba(124,58,237,0.14)" stroke="url(#sng-edge)" stroke-width="2"/>
  <polygon points="60,14 96,34 60,48 24,34" fill="url(#sng-facet-hi)" opacity="0.95"/>
  <polygon points="24,34 60,48 86,62 46,66 24,54" fill="url(#sng-facet-mid)"/>
  <polygon points="46,66 86,62 96,86 60,106 24,86 58,82" fill="url(#sng-facet-hi)"/>
  <polygon points="60,48 96,34 86,52 60,56" fill="#E9D5FF" opacity="0.45"/>
  <polygon points="24,86 60,106 58,82 34,76" fill="#4C1D95" opacity="0.72"/>
  <polyline points="88,36 58,24 34,38 38,54 82,66 86,84 60,98 32,84" stroke="#F3E8FF" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
</svg>`;
}

export interface PortalLayoutOptions {
  title: string;
  description: string;
  activePath?:
    | '/'
    | '/leaderboard'
    | '/matches'
    | '/meta'
    | '/compare'
    | '/ranks'
    | '/privacy'
    | '/terms'
    | '';
  bodyHtml: string;
  extraHeadHtml?: string;
  extraStyles?: string;
  extraScript?: string;
  accentMode?: 'violet' | 'emerald' | 'amber' | 'crimson';
}

export interface RenderedPortalPage {
  html: string;
  csp: string;
}

const BASE_CSS = `
:root{
  --bg-void:#05050A;
  --bg-deep:#0D0819;
  --glass:rgba(18,17,29,0.74);
  --glass-strong:rgba(14,12,24,0.88);
  --border:rgba(192,132,252,0.18);
  --border-bright:rgba(192,132,252,0.42);
  --violet:#7C3AED;
  --plasma:#9333EA;
  --lilac:#C084FC;
  --lilac-soft:#E9D5FF;
  --emerald:#22C55E;
  --amber:#F59E0B;
  --crimson:#EF4444;
  --text:#F8FAFC;
  --muted:#94A3B8;
  --dim:#64748B;
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;min-height:100%;background:radial-gradient(ellipse at 50% 0%,#160b2e 0%,var(--bg-deep) 45%,var(--bg-void) 100%);color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;overflow-x:hidden}
a{color:var(--lilac);text-decoration:none;transition:color .2s ease}
a:hover{color:var(--lilac-soft)}
#eh-canvas{position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;opacity:.92}
.noise-layer{position:fixed;inset:0;z-index:1;pointer-events:none;opacity:.035;background-image:radial-gradient(rgba(255,255,255,.7) 1px,transparent 0);background-size:24px 24px}
.shell{position:relative;z-index:2;min-height:100vh;display:flex;flex-direction:column}
.topbar{position:sticky;top:0;z-index:20;backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);background:rgba(5,5,10,0.68);border-bottom:1px solid var(--border)}
.topbar-inner{max-width:1120px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:12px;color:var(--text);font-weight:800;letter-spacing:.08em}
.brand-name{display:flex;flex-direction:column;line-height:1.1}
.brand-title{font-size:15px;letter-spacing:.14em;background:linear-gradient(90deg,#F5D0FE,#C084FC,#7C3AED);-webkit-background-clip:text;background-clip:text;color:transparent}
.brand-sub{font-size:10px;letter-spacing:.18em;color:var(--muted);text-transform:uppercase;margin-top:2px}
.nav{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.nav a{padding:8px 14px;border-radius:999px;font-size:13px;font-weight:600;color:var(--muted);border:1px solid transparent;transition:all .2s ease}
.nav a:hover{color:var(--text);background:rgba(124,58,237,0.14);border-color:var(--border)}
.nav a.active{color:var(--text);background:linear-gradient(135deg,rgba(124,58,237,0.34),rgba(147,51,234,0.22));border-color:var(--border-bright);box-shadow:0 0 18px rgba(124,58,237,0.25)}
.main{flex:1;width:100%;max-width:1120px;margin:0 auto;padding:34px 20px 64px}
.glass-card{position:relative;background:var(--glass);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border:1px solid var(--border);border-radius:20px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,0.48),inset 0 1px 0 rgba(255,255,255,0.06)}
.glass-card::before{content:"";position:absolute;inset:-1px;border-radius:21px;padding:1px;background:linear-gradient(135deg,rgba(192,132,252,0.42),rgba(124,58,237,0.08),rgba(192,132,252,0.22));-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.pill{display:inline-flex;align-items:center;gap:7px;padding:6px 13px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;background:rgba(124,58,237,0.18);border:1px solid var(--border-bright);color:var(--lilac-soft)}
.pill-emerald{background:rgba(34,197,94,0.16);border-color:rgba(34,197,94,0.45);color:#86EFAC}
.pill-amber{background:rgba(245,158,11,0.16);border-color:rgba(245,158,11,0.45);color:#FDE68A}
.pill-crimson{background:rgba(239,68,68,0.16);border-color:rgba(239,68,68,0.45);color:#FCA5A5}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:12px 22px;border-radius:12px;font-size:14px;font-weight:700;cursor:pointer;border:1px solid transparent;transition:transform .18s ease,box-shadow .18s ease,background .18s ease}
.btn-primary{color:#fff;background:linear-gradient(135deg,var(--violet),var(--plasma));box-shadow:0 10px 28px rgba(124,58,237,0.38)}
.btn-primary:hover{color:#fff;transform:translateY(-2px);box-shadow:0 14px 36px rgba(147,51,234,0.52)}
.btn-ghost{color:var(--lilac-soft);background:rgba(124,58,237,0.12);border-color:var(--border-bright)}
.btn-ghost:hover{color:#fff;background:rgba(124,58,237,0.24);transform:translateY(-1px)}
.rank-badge{display:inline-flex;align-items:center;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:800;letter-spacing:.04em;background:rgba(124,58,237,0.24);border:1px solid rgba(192,132,252,0.4);color:#F3E8FF}
.rank-r10,.rank-r9{background:linear-gradient(135deg,rgba(168,85,247,0.45),rgba(236,72,153,0.35));border-color:#F0ABFC;color:#FFF}
.rank-r8,.rank-r7{background:rgba(124,58,237,0.34);border-color:#C084FC;color:#F5D0FE}
.muted{color:var(--muted)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace}
.footer{border-top:1px solid var(--border);background:rgba(5,5,10,0.72);backdrop-filter:blur(12px);padding:20px;font-size:12px;color:var(--dim)}
.footer-inner{max-width:1120px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.footer-links{display:flex;gap:18px;flex-wrap:wrap}
.footer-links a{color:var(--muted)}
.footer-links a:hover{color:var(--lilac-soft)}
.sng-emblem{filter:drop-shadow(0 0 12px rgba(147,51,234,0.55));flex-shrink:0}
.cmd-trigger{display:inline-flex;align-items:center;gap:8px;padding:7px 12px;border-radius:999px;background:rgba(124,58,237,0.14);border:1px solid var(--border);color:var(--muted);font-size:12px;font-weight:600;cursor:pointer;transition:all .2s ease}
.cmd-trigger:hover{color:#fff;border-color:var(--border-bright);background:rgba(124,58,237,0.24)}
.cmd-kbd{padding:2px 6px;border-radius:6px;background:rgba(5,5,10,0.7);border:1px solid var(--border);font-size:10px;color:var(--lilac-soft)}
.cmd-backdrop{position:fixed;inset:0;z-index:100;background:rgba(3,3,8,0.74);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);display:none;align-items:flex-start;justify-content:center;padding:12vh 16px 16px}
.cmd-backdrop.open{display:flex}
.cmd-modal{width:100%;max-width:600px;background:rgba(14,12,26,0.96);border:1px solid var(--border-bright);border-radius:18px;box-shadow:0 32px 90px rgba(0,0,0,0.75),0 0 40px rgba(124,58,237,0.28);overflow:hidden}
.cmd-input-wrap{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid var(--border)}
.cmd-input{flex:1;background:transparent;border:none;outline:none;color:#fff;font-size:15px}
.cmd-input::placeholder{color:var(--dim)}
.cmd-results{max-height:360px;overflow-y:auto;padding:8px}
.cmd-group{font-size:10px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--dim);padding:8px 10px 4px}
.cmd-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;color:#E2E8F0;font-size:13px;font-weight:600}
.cmd-item:hover,.cmd-item.sel{background:rgba(124,58,237,0.26);color:#fff}
.cmd-empty{padding:24px;text-align:center;color:var(--muted);font-size:13px}
.cmd-foot{display:flex;justify-content:space-between;padding:8px 14px;border-top:1px solid var(--border);font-size:11px;color:var(--dim);background:rgba(5,5,10,0.6)}
.sng-toast{position:fixed;bottom:22px;right:22px;z-index:120;padding:11px 16px;border-radius:12px;background:rgba(18,14,34,0.95);border:1px solid var(--border-bright);color:#F3E8FF;font-size:13px;font-weight:700;box-shadow:0 16px 40px rgba(0,0,0,0.6);opacity:0;transform:translateY(8px);pointer-events:none;transition:all .2s ease}
.sng-toast.show{opacity:1;transform:translateY(0)}
@media (max-width:640px){
  .main{padding:22px 14px 48px}
  .glass-card{padding:20px}
}
@media (prefers-reduced-motion:reduce){
  *{animation-duration:0.001ms !important;transition-duration:0.001ms !important}
}
`;

const EVENT_HORIZON_SCRIPT = `
(function(){
  var c=document.getElementById('eh-canvas');
  if(!c)return;
  var ctx=c.getContext('2d');
  if(!ctx)return;
  var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var w=0,h=0,dpr=1,mx=0,my=0,tx=0,ty=0,paused=false;
  var accent=c.getAttribute('data-accent')||'violet';
  var palette={
    violet:['124,58,237','192,132,252','147,51,234'],
    emerald:['34,197,94','134,239,172','124,58,237'],
    amber:['245,158,11','253,230,138','124,58,237'],
    crimson:['239,68,68','252,165,165','147,51,234']
  }[accent]||['124,58,237','192,132,252','147,51,234'];
  var stars=[],ring=[];
  function resize(){
    dpr=Math.min(window.devicePixelRatio||1,2);
    w=window.innerWidth;h=window.innerHeight;
    c.width=Math.floor(w*dpr);c.height=Math.floor(h*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    var mob=w<700;
    var sCount=reduced?30:(mob?55:110);
    var rCount=reduced?24:(mob?45:95);
    stars=[];ring=[];
    for(var i=0;i<sCount;i++){
      stars.push({x:Math.random()*w,y:Math.random()*h,r:Math.random()*1.4+0.3,a:Math.random()*0.6+0.15,s:Math.random()*0.4+0.1});
    }
    var baseR=Math.min(w,h)*(mob?0.24:0.27);
    for(var j=0;j<rCount;j++){
      ring.push({
        ang:Math.random()*Math.PI*2,
        rad:baseR*(0.78+Math.random()*0.72),
        spd:(0.0018+Math.random()*0.0042)*(Math.random()<0.85?1:-0.4),
        sz:Math.random()*2.1+0.7,
        col:palette[j%palette.length],
        tilt:0.34+Math.random()*0.18
      });
    }
  }
  resize();
  window.addEventListener('resize',resize);
  if(!reduced){
    window.addEventListener('pointermove',function(e){
      tx=((e.clientX/Math.max(1,w))-0.5)*28;
      ty=((e.clientY/Math.max(1,h))-0.5)*18;
    },{passive:true});
  }
  document.addEventListener('visibilitychange',function(){paused=document.hidden;});
  var t=0;
  function frame(){
    if(!paused){
      t+=0.016;
      mx+=(tx-mx)*0.04;my+=(ty-my)*0.04;
      ctx.clearRect(0,0,w,h);
      var cx=w*0.5+mx,cy=Math.min(h*0.36,340)+my;
      var rad=Math.min(w,h)*(w<700?0.3:0.34);
      var bg=ctx.createRadialGradient(cx,cy,rad*0.08,cx,cy,rad*1.45);
      bg.addColorStop(0,'rgba(5,5,10,0.96)');
      bg.addColorStop(0.28,'rgba('+palette[0]+',0.22)');
      bg.addColorStop(0.55,'rgba('+palette[2]+',0.09)');
      bg.addColorStop(1,'rgba(5,5,10,0)');
      ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
      for(var i=0;i<stars.length;i++){
        var st=stars[i];
        var pulse=0.55+0.45*Math.sin(t*st.s*3+i);
        ctx.fillStyle='rgba(233,213,255,'+(st.a*pulse).toFixed(3)+')';
        ctx.beginPath();ctx.arc(st.x+mx*0.18,st.y+my*0.18,st.r,0,Math.PI*2);ctx.fill();
      }
      for(var j=0;j<ring.length;j++){
        var p=ring[j];
        if(!reduced)p.ang+=p.spd;
        var px=cx+Math.cos(p.ang)*p.rad;
        var py=cy+Math.sin(p.ang)*p.rad*p.tilt;
        var alpha=0.25+0.55*((Math.sin(p.ang)+1)*0.5);
        ctx.fillStyle='rgba('+p.col+','+alpha.toFixed(3)+')';
        ctx.beginPath();ctx.arc(px,py,p.sz,0,Math.PI*2);ctx.fill();
      }
      ctx.save();
      ctx.beginPath();ctx.arc(cx,cy,rad*0.24,0,Math.PI*2);
      ctx.fillStyle='#05050A';ctx.fill();
      ctx.lineWidth=1.5;ctx.strokeStyle='rgba('+palette[1]+',0.42)';ctx.stroke();
      ctx.restore();
    }
    if(!reduced)requestAnimationFrame(frame);
  }
  frame();
})();
`;

const CMD_PALETTE_SCRIPT = `
(function(){
  var bd=document.getElementById('cmd-backdrop');
  var trig=document.getElementById('cmd-trigger');
  var inp=document.getElementById('cmd-input');
  var box=document.getElementById('cmd-results');
  if(!bd||!inp||!box)return;
  var items=[],sel=0,timer=null;
  var quickLinks=[
    {label:'Verification Portal',sub:'Home Hub',href:'/',tag:'Page'},
    {label:'Leaderboard',sub:'Top 50 Rankings',href:'/leaderboard',tag:'Page'},
    {label:'Live Match Center',sub:'Matches & Clips',href:'/matches',tag:'Page'},
    {label:'Ability Meta Intel',sub:'F2P & P2W Pool',href:'/meta',tag:'Page'},
    {label:'Compare & ELO Simulator',sub:'Tale of the Tape',href:'/compare',tag:'Page'},
    {label:'Rank Pyramid (r1-r10)',sub:'ELO Calculator',href:'/ranks',tag:'Page'}
  ];
  function clearEl(el){while(el.firstChild)el.removeChild(el.firstChild);}
  function renderList(list,emptyMsg){
    clearEl(box);items=list;sel=0;
    if(!list.length){
      var em=document.createElement('div');em.className='cmd-empty';em.textContent=emptyMsg||'No matching results found.';box.appendChild(em);return;
    }
    var lastGrp='';
    for(var i=0;i<list.length;i++){
      var it=list[i];
      if(it.group&&it.group!==lastGrp){
        lastGrp=it.group;
        var g=document.createElement('div');g.className='cmd-group';g.textContent=it.group;box.appendChild(g);
      }
      var a=document.createElement('a');a.className='cmd-item'+(i===0?' sel':'');a.href=it.href;a.setAttribute('data-idx',String(i));
      var left=document.createElement('span');left.textContent=it.label+(it.sub?'  •  '+it.sub:'');
      var right=document.createElement('span');right.className='mono';right.style.fontSize='11px';right.style.color='var(--lilac)';right.textContent=it.tag||'';
      a.appendChild(left);a.appendChild(right);box.appendChild(a);
    }
  }
  function updateSel(){
    var els=box.querySelectorAll('.cmd-item');
    for(var i=0;i<els.length;i++){els[i].classList.toggle('sel',i===sel);}
    if(els[sel]&&els[sel].scrollIntoView)els[sel].scrollIntoView({block:'nearest'});
  }
  function showDefault(){
    renderList(quickLinks.map(function(q){return {group:'Quick Navigation',label:q.label,sub:q.sub,href:q.href,tag:q.tag};}));
  }
  function open(){bd.classList.add('open');inp.value='';showDefault();setTimeout(function(){inp.focus();},20);}
  function close(){bd.classList.remove('open');}
  if(trig)trig.addEventListener('click',open);
  bd.addEventListener('click',function(e){if(e.target===bd)close();});
  document.addEventListener('keydown',function(e){
    if((e.ctrlKey||e.metaKey)&&String(e.key).toLowerCase()==='k'){e.preventDefault();if(bd.classList.contains('open'))close();else open();return;}
    if(!bd.classList.contains('open'))return;
    if(e.key==='Escape'){close();return;}
    if(e.key==='ArrowDown'){e.preventDefault();if(items.length){sel=(sel+1)%items.length;updateSel();}}
    else if(e.key==='ArrowUp'){e.preventDefault();if(items.length){sel=(sel-1+items.length)%items.length;updateSel();}}
    else if(e.key==='Enter'&&items[sel]){e.preventDefault();window.location.href=items[sel].href;}
  });
  inp.addEventListener('input',function(){
    var q=inp.value.trim();
    if(timer)clearTimeout(timer);
    if(!q){showDefault();return;}
    timer=setTimeout(function(){
      fetch('/api/portal/search?q='+encodeURIComponent(q))
        .then(function(r){return r.ok?r.json():null;})
        .then(function(d){
          if(!d)return;
          var out=[];
          var ql=q.toLowerCase();
          for(var k=0;k<quickLinks.length;k++){
            if(quickLinks[k].label.toLowerCase().indexOf(ql)!==-1||quickLinks[k].sub.toLowerCase().indexOf(ql)!==-1){
              out.push({group:'Pages',label:quickLinks[k].label,sub:quickLinks[k].sub,href:quickLinks[k].href,tag:'Page'});
            }
          }
          (d.players||[]).forEach(function(p){
            out.push({group:'Operators',label:'@'+p.username,sub:p.rankName,href:'/player/'+encodeURIComponent(p.id),tag:p.elo+' ELO'});
          });
          (d.matches||[]).forEach(function(m){
            out.push({group:'Matches',label:'Match #'+m.matchCode,sub:m.abilityName+' • '+m.scoreLabel,href:'/match/'+encodeURIComponent(m.matchCode),tag:m.status});
          });
          (d.abilities||[]).forEach(function(ab){
            out.push({group:'Abilities',label:ab.name,sub:ab.tier+' Pool',href:'/meta?q='+encodeURIComponent(ab.name),tag:ab.tier});
          });
          renderList(out,'No operators, matches, or abilities matched "'+q+'".');
        })
        .catch(function(){});
    },160);
  });
  window.sngToast=function(msg){
    var el=document.getElementById('sng-toast');
    if(!el){el=document.createElement('div');el.id='sng-toast';el.className='sng-toast';document.body.appendChild(el);}
    el.textContent=msg;el.classList.add('show');
    clearTimeout(window.__sngToastT);
    window.__sngToastT=setTimeout(function(){el.classList.remove('show');},2400);
  };
})();
`;

export function buildPortalLayout(options: PortalLayoutOptions): RenderedPortalPage {
  const nonce = randomBytes(16).toString('base64');
  const csp = [
    "default-src 'self'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "img-src 'self' https: data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');

  const navLink = (href: string, label: string) =>
    `<a href="${href}"${options.activePath === href ? ' class="active"' : ''}>${escapeHtml(label)}</a>`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="theme-color" content="#7C3AED" />
  <meta name="description" content="${escapeHtml(options.description)}" />
  <meta property="og:site_name" content="SINGULARITY (SNG)" />
  <meta property="og:title" content="${escapeHtml(options.title)}" />
  <meta property="og:description" content="${escapeHtml(options.description)}" />
  <meta property="og:type" content="website" />
  <title>${escapeHtml(options.title)} — SINGULARITY (SNG)</title>
  ${options.extraHeadHtml ?? ''}
  <style nonce="${nonce}">${BASE_CSS}${options.extraStyles ?? ''}</style>
</head>
<body>
  <canvas id="eh-canvas" data-accent="${escapeHtml(options.accentMode ?? 'violet')}"></canvas>
  <div class="noise-layer" aria-hidden="true"></div>
  <div class="shell">
    <header class="topbar">
      <div class="topbar-inner">
        <a class="brand" href="/">
          ${renderSngCrystalEmblem(38)}
          <span class="brand-name">
            <span class="brand-title">SINGULARITY</span>
            <span class="brand-sub">SNG • The Next AA Competitive Clan</span>
          </span>
        </a>
        <nav class="nav" aria-label="Primary">
          ${navLink('/', 'Portal')}
          ${navLink('/leaderboard', 'Leaderboard')}
          ${navLink('/matches', 'Matches')}
          ${navLink('/meta', 'Meta')}
          ${navLink('/compare', 'Compare')}
          ${navLink('/ranks', 'Ranks')}
          <button type="button" id="cmd-trigger" class="cmd-trigger" aria-label="Open global search">
            <span>Search</span><span class="cmd-kbd mono">Ctrl+K</span>
          </button>
        </nav>
      </div>
    </header>
    <main class="main">
      ${options.bodyHtml}
    </main>
    <footer class="footer">
      <div class="footer-inner">
        <span>SINGULARITY (SNG) • Official Competitive League Verification &amp; Elo Portal</span>
        <div class="footer-links">
          <a href="/">Portal</a>
          <a href="/leaderboard">Leaderboard</a>
          <a href="/matches">Matches</a>
          <a href="/meta">Meta</a>
          <a href="/compare">Compare</a>
          <a href="/ranks">Ranks</a>
          <a href="/privacy">Privacy Policy</a>
          <a href="/terms">Terms of Service</a>
        </div>
      </div>
    </footer>
  </div>
  <div id="cmd-backdrop" class="cmd-backdrop" role="dialog" aria-modal="true" aria-label="Global Command Palette">
    <div class="cmd-modal">
      <div class="cmd-input-wrap">
        <span style="color:var(--lilac);font-size:16px;">⌘</span>
        <input id="cmd-input" class="cmd-input" type="search" autocomplete="off" placeholder="Search operators, match codes, abilities, or pages..." />
      </div>
      <div id="cmd-results" class="cmd-results"></div>
      <div class="cmd-foot">
        <span>↑↓ Navigate • Enter Open</span>
        <span>Esc Close</span>
      </div>
    </div>
  </div>
  <script nonce="${nonce}">${EVENT_HORIZON_SCRIPT}${CMD_PALETTE_SCRIPT}${options.extraScript ?? ''}</script>
</body>
</html>`;

  return { html, csp };
}
