import { randomBytes } from 'node:crypto';
import { escapeHtml } from '../routes/roblox-oauth.routes.js';
import {
  AAL_BRAND,
  getAalFaviconDataUri,
  renderAalLogoMark,
} from './aal-brand.js';

/**
 * Backwards-compatible alias delegating to the modular AAL brand mark.
 * Swap logos in one place via `public/aal-logo.png` or `src/http/portal/aal-brand.ts`.
 */
export function renderSngCrystalEmblem(size = 44, className = 'aal-emblem'): string {
  return renderAalLogoMark(size, className);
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
  --bg-void:#06050C;
  --bg-deep:#0D0819;
  --glass:rgba(18,17,29,0.74);
  --glass-strong:rgba(14,12,24,0.88);
  --border:rgba(192,132,252,0.18);
  --border-bright:rgba(192,132,252,0.42);
  --violet:#7C3AED;
  --plasma:#A855F7;
  --royal:#6D28D9;
  --lilac:#C084FC;
  --lilac-soft:#E9D5FF;
  --emerald:#22C55E;
  --amber:#F59E0B;
  --crimson:#EF4444;
  --text:#F8FAFC;
  --muted:#94A3B8;
  --dim:#64748B;
  --ease-out-expo:cubic-bezier(0.19, 1, 0.22, 1);
  --ease-out-quart:cubic-bezier(0.165, 0.84, 0.44, 1);
  --ease-in-out-cubic:cubic-bezier(0.645, 0.045, 0.355, 1);
  --ease-hover:150ms ease;
}
@view-transition{navigation:auto}
::view-transition-old(root){animation:vtOut 180ms var(--ease-out-quart) both}
::view-transition-new(root){animation:vtIn 220ms var(--ease-out-expo) both}
@keyframes vtOut{to{opacity:0;transform:translate3d(0,-6px,0)}}
@keyframes vtIn{from{opacity:0;transform:translate3d(0,8px,0) scale(0.99)}}
*{box-sizing:border-box}
html,body{margin:0;padding:0;min-height:100%;background:radial-gradient(ellipse at 50% 0%,#160b2e 0%,var(--bg-deep) 45%,var(--bg-void) 100%);color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;overflow-x:hidden;font-variant-numeric:tabular-nums}
a{color:var(--lilac);text-decoration:none;transition:color var(--ease-hover)}
a:hover{color:var(--lilac-soft)}
:focus-visible{outline:2px solid var(--plasma);outline-offset:2px;border-radius:8px}
#eh-canvas{position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;opacity:.92}
.scroll-laser{position:fixed;top:0;left:0;right:0;height:2px;z-index:90;background:linear-gradient(90deg,#6D28D9,#A855F7,#E9D5FF);transform-origin:0 50%;transform:scaleX(0);pointer-events:none}
.noise-layer{position:fixed;inset:0;z-index:1;pointer-events:none;opacity:.03;background-image:radial-gradient(rgba(255,255,255,.7) 1px,transparent 0);background-size:24px 24px}
.shell{position:relative;z-index:2;min-height:100vh;display:flex;flex-direction:column}
.topbar{position:sticky;top:0;z-index:20;backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);background:rgba(6,5,12,0.72);border-bottom:1px solid var(--border)}
.topbar-inner{max-width:1120px;margin:0 auto;padding:12px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:12px;color:var(--text);font-weight:800;letter-spacing:.08em}
.brand-name{display:flex;flex-direction:column;line-height:1.1}
.brand-title{font-size:14px;letter-spacing:.12em;background:linear-gradient(90deg,#F5D0FE,#C084FC,#A855F7);-webkit-background-clip:text;background-clip:text;color:transparent}
.brand-sub{font-size:10px;letter-spacing:.14em;color:var(--muted);text-transform:uppercase;margin-top:2px}
.nav{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.nav a{padding:8px 13px;min-height:38px;display:inline-flex;align-items:center;border-radius:999px;font-size:13px;font-weight:600;color:var(--muted);border:1px solid transparent;transition:color var(--ease-hover),background-color var(--ease-hover),border-color var(--ease-hover),transform var(--ease-hover)}
.nav a.active{color:var(--text);background:linear-gradient(135deg,rgba(124,58,237,0.34),rgba(147,51,234,0.22));border-color:var(--border-bright);box-shadow:0 0 18px rgba(124,58,237,0.25)}
.main{flex:1;width:100%;max-width:1120px;margin:0 auto;padding:34px 20px 64px}
.glass-card{position:relative;background:var(--glass);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border:1px solid var(--border);border-radius:20px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,0.48),inset 0 1px 0 rgba(255,255,255,0.06);transition:transform 260ms var(--ease-out-expo),border-color 180ms ease}
.glass-card::before{content:"";position:absolute;inset:-1px;border-radius:21px;padding:1px;background:radial-gradient(280px circle at var(--mx,50%) var(--my,0%),rgba(192,132,252,0.58),rgba(124,58,237,0.12) 48%,transparent 80%);-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none;opacity:0.85}
.pill{display:inline-flex;align-items:center;gap:7px;padding:6px 13px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;background:rgba(124,58,237,0.18);border:1px solid var(--border-bright);color:var(--lilac-soft)}
.pill-emerald{background:rgba(34,197,94,0.16);border-color:rgba(34,197,94,0.45);color:#86EFAC}
.pill-amber{background:rgba(245,158,11,0.16);border-color:rgba(245,158,11,0.45);color:#FDE68A}
.pill-crimson{background:rgba(239,68,68,0.16);border-color:rgba(239,68,68,0.45);color:#FCA5A5}
.btn{position:relative;overflow:hidden;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:11px 20px;border-radius:12px;font-size:14px;font-weight:700;cursor:pointer;border:1px solid transparent;transition:transform 180ms var(--ease-out-expo),box-shadow 180ms ease,background-color 150ms ease,color 150ms ease}
.btn:active{transform:scale(0.97)}
.btn-primary{color:#fff;background:linear-gradient(135deg,var(--violet),var(--plasma));box-shadow:0 10px 28px rgba(124,58,237,0.38)}
.btn-primary::after{content:"";position:absolute;inset:0;background:linear-gradient(102deg,transparent 35%,rgba(255,255,255,0.28) 50%,transparent 65%);transform:translate3d(-130%,0,0);transition:transform 460ms var(--ease-out-expo);pointer-events:none}
.btn-ghost{color:var(--lilac-soft);background:rgba(124,58,237,0.12);border-color:var(--border-bright)}
.rank-badge{display:inline-flex;align-items:center;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:800;letter-spacing:.04em;background:rgba(124,58,237,0.24);border:1px solid rgba(192,132,252,0.4);color:#F3E8FF}
.rank-r10,.rank-r9{background:linear-gradient(135deg,rgba(168,85,247,0.45),rgba(236,72,153,0.35));border-color:#F0ABFC;color:#FFF}
.rank-r8,.rank-r7{background:rgba(124,58,237,0.34);border-color:#C084FC;color:#F5D0FE}
.muted{color:var(--muted)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-variant-numeric:tabular-nums}
.footer{border-top:1px solid var(--border);background:rgba(6,5,12,0.74);backdrop-filter:blur(12px);padding:20px;font-size:12px;color:var(--dim)}
.footer-inner{max-width:1120px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.footer-links{display:flex;gap:18px;flex-wrap:wrap}
.footer-links a{color:var(--muted)}
.aal-emblem{filter:drop-shadow(0 0 12px rgba(168,85,247,0.48));flex-shrink:0}
.aal-plate{animation:aalHeroIn 620ms var(--ease-out-expo) both}
@keyframes aalHeroIn{from{opacity:0;transform:scale(0.95) translate3d(0,8px,0)}to{opacity:1;transform:scale(1) translate3d(0,0,0)}}
.reveal-ready{opacity:0;transform:translate3d(0,14px,0) scale(0.985)}
.reveal-in{opacity:1;transform:translate3d(0,0,0) scale(1);transition:opacity 480ms var(--ease-out-expo),transform 520ms var(--ease-out-expo)}
.pulse-marquee{display:flex;gap:12px;width:max-content;animation:aalMarquee 32s linear infinite}
.pulse-marquee:hover,.pulse-marquee:focus-within{animation-play-state:paused}
@keyframes aalMarquee{from{transform:translate3d(0,0,0)}to{transform:translate3d(-50%,0,0)}}
.cmd-trigger{display:inline-flex;align-items:center;gap:8px;min-height:38px;padding:7px 12px;border-radius:999px;background:rgba(124,58,237,0.14);border:1px solid var(--border);color:var(--muted);font-size:12px;font-weight:600;cursor:pointer;transition:color var(--ease-hover),border-color var(--ease-hover),background-color var(--ease-hover)}
.cmd-kbd{padding:2px 6px;border-radius:6px;background:rgba(6,5,12,0.7);border:1px solid var(--border);font-size:10px;color:var(--lilac-soft)}
.cmd-backdrop{position:fixed;inset:0;z-index:100;background:rgba(3,3,8,0.74);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);display:none;align-items:flex-start;justify-content:center;padding:12vh 16px 16px}
.cmd-backdrop.open{display:flex;animation:vtIn 110ms var(--ease-out-expo) both}
.cmd-modal{width:100%;max-width:600px;background:rgba(14,12,26,0.96);border:1px solid var(--border-bright);border-radius:18px;box-shadow:0 32px 90px rgba(0,0,0,0.75),0 0 40px rgba(124,58,237,0.28);overflow:hidden}
.cmd-input-wrap{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid var(--border)}
.cmd-input{flex:1;background:transparent;border:none;outline:none;color:#fff;font-size:15px}
.cmd-input::placeholder{color:var(--dim)}
.cmd-results{max-height:360px;overflow-y:auto;padding:8px}
.cmd-group{font-size:10px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--dim);padding:8px 10px 4px}
.cmd-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;color:#E2E8F0;font-size:13px;font-weight:600;transition:background-color 120ms ease,color 120ms ease}
.cmd-item.sel{background:rgba(124,58,237,0.26);color:#fff}
.cmd-empty{padding:24px;text-align:center;color:var(--muted);font-size:13px}
.cmd-foot{display:flex;justify-content:space-between;padding:8px 14px;border-top:1px solid var(--border);font-size:11px;color:var(--dim);background:rgba(6,5,12,0.6)}
.sng-toast{position:fixed;bottom:22px;right:22px;z-index:120;padding:11px 16px;border-radius:12px;background:rgba(18,14,34,0.95);border:1px solid var(--border-bright);color:#F3E8FF;font-size:13px;font-weight:700;box-shadow:0 16px 40px rgba(0,0,0,0.6);opacity:0;transform:translate3d(0,10px,0) scale(0.95);pointer-events:none;transition:opacity 180ms var(--ease-out-expo),transform 220ms var(--ease-out-expo)}
.sng-toast.show{opacity:1;transform:translate3d(0,0,0) scale(1)}
@media (hover: hover) and (pointer: fine){
  .nav a:hover{color:var(--text);background:rgba(124,58,237,0.14);border-color:var(--border)}
  .btn-primary:hover{color:#fff;transform:translate3d(0,-2px,0);box-shadow:0 14px 36px rgba(147,51,234,0.52)}
  .btn-primary:hover::after{transform:translate3d(130%,0,0)}
  .btn-ghost:hover{color:#fff;background:rgba(124,58,237,0.24);transform:translate3d(0,-1px,0)}
  .cmd-trigger:hover{color:#fff;border-color:var(--border-bright);background:rgba(124,58,237,0.24)}
  .cmd-item:hover{background:rgba(124,58,237,0.26);color:#fff}
  .footer-links a:hover{color:var(--lilac-soft)}
}
@media (max-width:640px){
  .main{padding:22px 14px 48px}
  .glass-card{padding:20px}
}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:0.001ms !important;animation-iteration-count:1 !important;transition-duration:0.001ms !important;scroll-behavior:auto !important}
  .reveal-ready{opacity:1 !important;transform:none !important}
  .pulse-marquee{animation:none !important}
}
`;

const ARENA_GRID_SCRIPT = `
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
  function resize(){
    dpr=Math.min(window.devicePixelRatio||1,2);
    w=window.innerWidth;h=window.innerHeight;
    c.width=Math.floor(w*dpr);c.height=Math.floor(h*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
  }
  resize();
  window.addEventListener('resize',resize);
  if(!reduced){
    window.addEventListener('pointermove',function(e){
      tx=((e.clientX/Math.max(1,w))-0.5)*22;
      ty=((e.clientY/Math.max(1,h))-0.5)*14;
    },{passive:true});
  }
  document.addEventListener('visibilitychange',function(){paused=document.hidden;});
  var t=0;
  function frame(){
    if(!paused){
      t+=0.012;
      mx+=(tx-mx)*0.05;my+=(ty-my)*0.05;
      ctx.clearRect(0,0,w,h);
      var cx=w*0.5+mx*0.6,cy=Math.min(h*0.34,290)+my*0.5;
      var rad=Math.min(w,h)*(w<700?0.32:0.36);
      var core=ctx.createRadialGradient(cx,cy,8,cx,cy,rad*1.3);
      core.addColorStop(0,'rgba('+palette[1]+',0.22)');
      core.addColorStop(0.35,'rgba('+palette[0]+',0.14)');
      core.addColorStop(1,'rgba(5,5,10,0)');
      ctx.fillStyle=core;ctx.fillRect(0,0,w,h);
      var step=w<700?46:58;
      var shiftY=(reduced?0:(t*18)%step);
      ctx.strokeStyle='rgba('+palette[0]+',0.10)';
      ctx.lineWidth=1;
      ctx.beginPath();
      for(var x=-step;x<w+step;x+=step){
        var gx=x+mx*0.35;
        ctx.moveTo(gx,0);ctx.lineTo(gx,h);
      }
      for(var y=-step;y<h+step;y+=step){
        var gy=y+shiftY+my*0.2;
        ctx.moveTo(0,gy);ctx.lineTo(w,gy);
      }
      ctx.stroke();
      ctx.save();
      ctx.translate(cx,cy);
      var pulse=reduced?1:(1+0.04*Math.sin(t*2.4));
      for(var r=0;r<2;r++){
        ctx.beginPath();
        ctx.strokeStyle='rgba('+palette[r===0?1:0]+','+(r===0?0.26:0.16)+')';
        ctx.lineWidth=r===0?1.5:1;
        var hr=rad*(r===0?0.30:0.44)*pulse;
        for(var k=0;k<6;k++){
          var a=(Math.PI/3)*k+(r===0?t*0.25:-t*0.15);
          var hx=Math.cos(a)*hr,hy=Math.sin(a)*hr;
          if(k===0)ctx.moveTo(hx,hy);else ctx.lineTo(hx,hy);
        }
        ctx.closePath();ctx.stroke();
      }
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
  <meta name="theme-color" content="${AAL_BRAND.colorPrimaryHex}" />
  <link rel="icon" href="${escapeHtml(getAalFaviconDataUri())}" type="image/svg+xml" />
  <meta name="description" content="${escapeHtml(options.description)}" />
  <meta property="og:site_name" content="${escapeHtml(AAL_BRAND.fullName)} (${escapeHtml(AAL_BRAND.shortName)})" />
  <meta property="og:title" content="${escapeHtml(options.title)}" />
  <meta property="og:description" content="${escapeHtml(options.description)}" />
  <meta property="og:type" content="website" />
  <title>${escapeHtml(options.title)} — ${escapeHtml(AAL_BRAND.fullName)} (${escapeHtml(AAL_BRAND.shortName)})</title>
  ${options.extraHeadHtml ?? ''}
  <style nonce="${nonce}">${BASE_CSS}${options.extraStyles ?? ''}</style>
</head>
<body>
  <canvas id="eh-canvas" data-accent="${escapeHtml(options.accentMode ?? 'violet')}"></canvas>
  <div class="scroll-laser" id="scroll-laser" aria-hidden="true"></div>
  <div class="noise-layer" aria-hidden="true"></div>
  <div class="shell">
    <header class="topbar">
      <div class="topbar-inner">
        <a class="brand" href="/">
          ${renderAalLogoMark(38)}
          <span class="brand-name">
            <span class="brand-title">${escapeHtml(AAL_BRAND.fullName.toUpperCase())}</span>
            <span class="brand-sub">${escapeHtml(AAL_BRAND.shortName)} • ${escapeHtml(AAL_BRAND.tagline)}</span>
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
        <span>${escapeHtml(AAL_BRAND.fullName)} (${escapeHtml(AAL_BRAND.shortName)}) • Competitive League Verification &amp; Elo Portal</span>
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
        <input id="cmd-input" class="cmd-input" type="search" autocomplete="off" placeholder="Search players, match codes, abilities, or pages..." />
      </div>
      <div id="cmd-results" class="cmd-results"></div>
      <div class="cmd-foot">
        <span>↑↓ Navigate • Enter Open</span>
        <span>Esc Close</span>
      </div>
    </div>
  </div>
  <script nonce="${nonce}">${ARENA_GRID_SCRIPT}${CMD_PALETTE_SCRIPT}
(function(){
  var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine=window.matchMedia&&window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  var laser=document.getElementById('scroll-laser');
  var rafScroll=0;
  function updLaser(){
    rafScroll=0;
    if(!laser)return;
    var max=Math.max(1,document.documentElement.scrollHeight-window.innerHeight);
    var pct=Math.max(0,Math.min(1,window.scrollY/max));
    laser.style.transform='scaleX('+pct.toFixed(4)+')';
  }
  window.addEventListener('scroll',function(){if(!rafScroll)rafScroll=requestAnimationFrame(updLaser);},{passive:true});
  updLaser();

  if(!reduced&&'IntersectionObserver' in window){
    var targets=document.querySelectorAll('.glass-card,.stat-box,.mf-card,.ab-card,.tier-row,.clip-card');
    var io=new IntersectionObserver(function(entries){
      entries.forEach(function(en){
        if(en.isIntersecting){
          en.target.classList.add('reveal-in');
          io.unobserve(en.target);
        }
      });
    },{threshold:0.06});
    targets.forEach(function(el,idx){
      if(idx>0){el.classList.add('reveal-ready');el.style.transitionDelay=((idx%4)*40)+'ms';}
      io.observe(el);
    });
    window.addEventListener('pagehide',function(){io.disconnect();},{once:true});
  }

  if(!reduced&&fine){
    var spotRaf=0,lastSpot=null;
    document.addEventListener('pointermove',function(e){
      lastSpot=e;
      if(spotRaf)return;
      spotRaf=requestAnimationFrame(function(){
        spotRaf=0;
        var ev=lastSpot;if(!ev)return;
        var card=ev.target&&ev.target.closest?ev.target.closest('.glass-card'):null;
        if(card){
          var r=card.getBoundingClientRect();
          card.style.setProperty('--mx',(ev.clientX-r.left)+'px');
          card.style.setProperty('--my',(ev.clientY-r.top)+'px');
        }
      });
    },{passive:true});
    document.querySelectorAll('.btn-primary').forEach(function(btn){
      btn.addEventListener('pointermove',function(e){
        var r=btn.getBoundingClientRect();
        var dx=Math.max(-5,Math.min(5,((e.clientX-(r.left+r.width/2))/(r.width/2))*5));
        var dy=Math.max(-5,Math.min(5,((e.clientY-(r.top+r.height/2))/(r.height/2))*5));
        btn.style.transform='translate3d('+dx.toFixed(1)+'px,'+dy.toFixed(1)+'px,0)';
      });
      btn.addEventListener('pointerleave',function(){btn.style.transform='';});
    });
  }

  if(!reduced&&'requestAnimationFrame' in window){
    var nums=document.querySelectorAll('.stat-val,.kpi-v');
    nums.forEach(function(el){
      var raw=(el.textContent||'').trim();
      if(!/^[0-9,]+$/.test(raw))return;
      var target=Number(raw.replace(/,/g,''));
      if(!Number.isFinite(target)||target<=0||target>1000000)return;
      var t0=performance.now(),dur=520;
      function step(now){
        var p=Math.min(1,(now-t0)/dur);
        var eased=1-Math.pow(1-p,4);
        el.textContent=Math.round(target*eased).toLocaleString('en-US');
        if(p<1)requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    });
  }
})();
${options.extraScript ?? ''}</script>
</body>
</html>`;

  return { html, csp };
}
