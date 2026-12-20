import { randomBytes } from 'node:crypto';
import { escapeHtml } from '../routes/roblox-oauth.routes.js';
import {
  AAL_BRAND,
  getAalFaviconDataUri,
  renderAalLogoMark,
} from './aal-brand.js';
import { buildAalSpace3DScript } from './aal-space-3d.js';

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
  liveMatches?: number;
}

export interface RenderedPortalPage {
  html: string;
  csp: string;
}

const BASE_CSS = `
@property --angle{syntax:"<angle>";initial-value:0deg;inherits:false}
:root{
  --bg-void:#05040A;
  --bg-deep:#0D0819;
  --glass:rgba(16,14,28,0.72);
  --glass-strong:rgba(12,10,22,0.88);
  --border:rgba(192,132,252,0.18);
  --border-bright:rgba(192,132,252,0.44);
  --violet:#7C3AED;
  --plasma:#A855F7;
  --royal:#6326F6;
  --lilac:#C084FC;
  --lilac-soft:#EDE9FE;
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
::view-transition-old(root){animation:vtOut 160ms var(--ease-out-quart) both}
::view-transition-new(root){animation:vtIn 200ms var(--ease-out-expo) both}
@keyframes vtOut{to{opacity:0;transform:scale(0.985) translate3d(0,-5px,0)}}
@keyframes vtIn{from{opacity:0;transform:scale(0.985) translate3d(0,7px,0)}}
*{box-sizing:border-box}
html{scrollbar-color:#7C3AED #080612;scrollbar-width:thin}
::-webkit-scrollbar{width:8px;height:8px}
::-webkit-scrollbar-track{background:#06050C}
::-webkit-scrollbar-thumb{background:linear-gradient(180deg,#A855F7,#6326F6);border-radius:999px}
html,body{margin:0;padding:0;min-height:100%;background:var(--bg-void);color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;overflow-x:hidden;font-variant-numeric:tabular-nums}
a{color:var(--lilac);text-decoration:none;transition:color var(--ease-hover)}
:focus-visible{outline:2px solid var(--plasma);outline-offset:2px;border-radius:8px}
#eh-canvas{position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;opacity:1}
.scroll-laser{position:fixed;top:0;left:0;right:0;height:2px;z-index:90;background:linear-gradient(90deg,#6326F6,#A855F7,#EDE9FE);transform-origin:0 50%;transform:scaleX(0);pointer-events:none}
.noise-layer{position:fixed;inset:0;z-index:1;pointer-events:none;opacity:.028;background-image:radial-gradient(rgba(255,255,255,.65) 1px,transparent 0);background-size:26px 26px}
.shell{position:relative;z-index:2;min-height:100vh;display:flex;flex-direction:column}
.topbar{position:sticky;top:0;z-index:20;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);background:rgba(5,4,10,0.70);border-bottom:1px solid var(--border)}
.topbar-inner{max-width:1120px;margin:0 auto;padding:11px 20px;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:12px;color:var(--text);font-weight:800;letter-spacing:.08em}
.brand-name{display:flex;flex-direction:column;line-height:1.1}
.brand-title{font-size:14px;letter-spacing:.12em;background:linear-gradient(90deg,#F5D0FE,#C084FC,#A855F7);-webkit-background-clip:text;background-clip:text;color:transparent}
.brand-sub{font-size:10px;letter-spacing:.14em;color:var(--muted);text-transform:uppercase;margin-top:2px}
.nav{position:relative;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.nav a{position:relative;padding:8px 13px;min-height:44px;display:inline-flex;align-items:center;border-radius:999px;font-size:13px;font-weight:600;color:var(--muted);border:1px solid transparent;transition:color var(--ease-hover),background-color var(--ease-hover),border-color var(--ease-hover),transform var(--ease-hover)}
.nav a.active{color:var(--text);background:linear-gradient(135deg,rgba(124,58,237,0.34),rgba(99,38,246,0.22));border-color:var(--border-bright);box-shadow:0 0 18px rgba(124,58,237,0.26)}
.nav a.active::after{content:"";position:absolute;left:16px;right:16px;bottom:4px;height:2px;border-radius:999px;background:linear-gradient(90deg,#A855F7,#EDE9FE)}
.main{flex:1;width:100%;max-width:1120px;margin:0 auto;padding:34px 20px 64px}
.glass-card{position:relative;background:var(--glass);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid var(--border);border-radius:20px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,0.52),inset 0 1px 0 rgba(255,255,255,0.06);transform-style:preserve-3d;transition:transform 260ms var(--ease-out-expo),border-color 180ms ease}
.glass-card::before{content:"";position:absolute;inset:-1px;border-radius:21px;padding:1px;background:radial-gradient(300px circle at var(--mx,50%) var(--my,0%),rgba(237,233,254,0.55),rgba(168,85,247,0.16) 46%,transparent 80%);-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none;opacity:0.85}
.energy-ring{position:relative}
.energy-ring::after{content:"";position:absolute;inset:-1px;border-radius:inherit;padding:1.5px;background:conic-gradient(from var(--angle),rgba(168,85,247,0.08),rgba(237,233,254,0.82) 14%,rgba(168,85,247,0.55) 28%,rgba(99,38,246,0.08) 46%,rgba(168,85,247,0.08));-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none;animation:aalEnergySpin 6s linear infinite;animation-play-state:var(--ring-play,running)}
@keyframes aalEnergySpin{to{--angle:360deg}}
.card-3d{perspective:1000px;transform-style:preserve-3d;will-change:transform}
[data-depth="1"]{transform:translateZ(14px)}
[data-depth="2"]{transform:translateZ(26px)}
/* 3D Floating Extruded Transparent Orbital AAL Hero Stage */
.hero-3d-stage{position:relative;perspective:1200px;width:min(440px,94vw);height:236px;margin:0 auto 10px;display:flex;align-items:center;justify-content:center}
.hero-3d-assembly{position:relative;width:100%;height:233px;transform-style:preserve-3d;transition:transform 220ms var(--ease-out-expo);will-change:transform;animation:aalHeroFloat 6.2s var(--ease-in-out-cubic) infinite}
@keyframes aalHeroFloat{0%,100%{transform:translate3d(0,0,0)}50%{transform:translate3d(0,-6px,0)}}
.hero-3d-stage:hover .hero-3d-assembly{animation-play-state:paused}
.hero-layer{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.hero-layer svg{max-width:100%;height:auto}
.hero-z-back-orbit{transform:translateZ(-14px)}
.hero-z-shadow{transform:translateZ(-10px) translate3d(2px,5px,0)}
.hero-z-bevel-2{transform:translateZ(-6px) translate3d(1.5px,3px,0)}
.hero-z-bevel-1{transform:translateZ(-3px) translate3d(0.75px,1.5px,0)}
.hero-z-front{transform:translateZ(0px);pointer-events:auto;filter:drop-shadow(0 6px 20px rgba(4,3,10,0.88)) drop-shadow(0 0 14px rgba(168,85,247,0.34))}
.hero-z-float{transform:translateZ(16px);overflow:visible;filter:drop-shadow(0 0 9px rgba(183,148,244,0.45))}
.aal-blade-glint{animation:aalBladePulse 3.8s var(--ease-in-out-cubic) infinite}
@keyframes aalBladePulse{0%,100%{opacity:0.94}50%{opacity:1;filter:drop-shadow(0 0 10px rgba(245,243,255,0.85))}}
.hero-orbit-ring{position:absolute;left:50%;top:50%;width:296px;height:296px;margin:-148px 0 0 -148px;border-radius:50%;border:1.5px solid rgba(192,132,252,0.34);pointer-events:none}
.hero-orbit-ring.ring-a{transform:rotateX(72deg) rotateZ(-12deg);animation:aalOrbRingA 14s linear infinite}
.hero-orbit-ring.ring-b{width:336px;height:336px;margin:-168px 0 0 -168px;border-color:rgba(237,233,254,0.20);transform:rotateX(76deg) rotateZ(14deg);animation:aalOrbRingB 20s linear infinite reverse}
@keyframes aalOrbRingA{from{transform:rotateX(72deg) rotateZ(-12deg) rotate(0deg)}to{transform:rotateX(72deg) rotateZ(-12deg) rotate(360deg)}}
@keyframes aalOrbRingB{from{transform:rotateX(76deg) rotateZ(14deg) rotate(0deg)}to{transform:rotateX(76deg) rotateZ(14deg) rotate(360deg)}}
.hero-slash-flash{position:absolute;inset:-16px -40px;background:linear-gradient(102deg,transparent 46%,rgba(237,233,254,0.92) 50%,transparent 54%);transform:translate3d(-120%,0,0) rotate(-12deg);animation:aalSlashFlash 620ms var(--ease-out-expo) 80ms 1 both;pointer-events:none}
@keyframes aalSlashFlash{0%{opacity:0;transform:translate3d(-110%,0,0) rotate(-12deg)}30%{opacity:1}100%{opacity:0;transform:translate3d(110%,0,0) rotate(-12deg)}}
.aal-half-top{animation:aalHalfTop 560ms var(--ease-out-expo) both}
.aal-half-bot{animation:aalHalfBot 560ms var(--ease-out-expo) both}
@keyframes aalHalfTop{from{opacity:0;transform:translate3d(14px,-3px,0)}to{opacity:1;transform:translate3d(0,0,0)}}
@keyframes aalHalfBot{from{opacity:0;transform:translate3d(-14px,3px,0)}to{opacity:1;transform:translate3d(0,0,0)}}
.aal-star{transform-box:fill-box;transform-origin:center;animation:aalStarPulse 3.2s var(--ease-in-out-cubic) infinite}
.aal-star-2{animation-delay:-1.6s}
@keyframes aalStarPulse{0%,100%{transform:scale(0.86) rotate(0deg);opacity:0.78}50%{transform:scale(1.18) rotate(24deg);opacity:1}}
.aal-sat-glide{animation:aalSatFloat 5.4s var(--ease-in-out-cubic) infinite}
.aal-sat-2{animation-delay:-2.7s}
@keyframes aalSatFloat{0%,100%{transform:translate3d(0,0,0);opacity:0.86}50%{transform:translate3d(6px,-4px,0);opacity:1}}
.hero-specular-sheen{position:absolute;inset:0;background:linear-gradient(102deg,transparent 38%,rgba(248,250,252,0.26) 50%,transparent 62%);transform:translate3d(-140%,0,0);animation:aalSheenLoop 7s var(--ease-out-expo) infinite}
@keyframes aalSheenLoop{0%,72%{transform:translate3d(-140%,0,0)}100%{transform:translate3d(140%,0,0)}}
.kinetic-mask{display:block;overflow:hidden}
.kinetic-line{display:block;animation:aalKineticUp 540ms var(--ease-out-expo) both}
.kinetic-line.d2{animation-delay:65ms}
@keyframes aalKineticUp{from{opacity:0;transform:translate3d(0,100%,0)}to{opacity:1;transform:translate3d(0,0,0)}}
/* Live Radar Ripple */
.live-radar{position:relative;display:inline-block;width:8px;height:8px;border-radius:50%;background:#22C55E;margin-right:7px}
.live-radar::after{content:"";position:absolute;inset:-4px;border-radius:50%;border:1.5px solid #22C55E;animation:aalRadar 1.8s var(--ease-out-quart) infinite}
@keyframes aalRadar{0%{transform:scale(0.7);opacity:0.9}100%{transform:scale(2.1);opacity:0}}
/* Progress scaleX fill */
.prog-fill{transform-origin:0 50%;transition:transform 620ms var(--ease-out-expo)}
.pill{display:inline-flex;align-items:center;gap:7px;padding:6px 13px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;background:rgba(124,58,237,0.20);border:1px solid var(--border-bright);color:var(--lilac-soft)}
.pill-emerald{background:rgba(34,197,94,0.16);border-color:rgba(34,197,94,0.45);color:#86EFAC}
.pill-amber{background:rgba(245,158,11,0.16);border-color:rgba(245,158,11,0.45);color:#FDE68A}
.pill-crimson{background:rgba(239,68,68,0.16);border-color:rgba(239,68,68,0.45);color:#FCA5A5}
.btn{position:relative;overflow:hidden;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:11px 20px;border-radius:12px;font-size:14px;font-weight:700;cursor:pointer;border:1px solid transparent;transition:transform 180ms var(--ease-out-expo),box-shadow 180ms ease,background-color 150ms ease,color 150ms ease}
.btn:active{transform:scale(0.97)}
.btn-primary{color:#fff;background:linear-gradient(135deg,var(--royal),var(--plasma));box-shadow:0 10px 28px rgba(124,58,237,0.42)}
.btn-primary::after{content:"";position:absolute;inset:0;background:linear-gradient(102deg,transparent 35%,rgba(255,255,255,0.3) 50%,transparent 65%);transform:translate3d(-130%,0,0);transition:transform 460ms var(--ease-out-expo);pointer-events:none}
.btn-ghost{color:var(--lilac-soft);background:rgba(124,58,237,0.13);border-color:var(--border-bright)}
.rank-badge{display:inline-flex;align-items:center;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:800;letter-spacing:.04em;background:rgba(124,58,237,0.24);border:1px solid rgba(192,132,252,0.4);color:#F3E8FF}
.rank-r10,.rank-r9{background:linear-gradient(135deg,rgba(168,85,247,0.48),rgba(236,72,153,0.36));border-color:#F0ABFC;color:#FFF}
.rank-r8,.rank-r7{background:rgba(124,58,237,0.36);border-color:#C084FC;color:#F5D0FE}
.muted{color:var(--muted)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-variant-numeric:tabular-nums}
.footer{border-top:1px solid var(--border);background:rgba(5,4,10,0.78);backdrop-filter:blur(10px);padding:20px;font-size:12px;color:var(--dim)}
.footer-inner{max-width:1120px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.footer-links{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.footer-links a{color:var(--muted)}
.fx-toggle{min-height:36px;padding:5px 11px;border-radius:999px;background:rgba(124,58,237,0.16);border:1px solid var(--border-bright);color:var(--lilac-soft);font-size:11px;font-weight:800;letter-spacing:.06em;cursor:pointer;transition:background-color var(--ease-hover),color var(--ease-hover),transform var(--ease-hover)}
.fx-toggle:active{transform:scale(0.96)}
.aal-emblem{filter:drop-shadow(0 0 12px rgba(168,85,247,0.48));flex-shrink:0}
.reveal-ready{opacity:0;transform:translate3d(0,16px,0) scale(0.95)}
.reveal-in{opacity:1;transform:translate3d(0,0,0) scale(1);transition:opacity 460ms var(--ease-out-expo),transform 520ms var(--ease-out-expo)}
.pulse-marquee{display:flex;gap:12px;width:max-content;animation:aalMarquee 32s linear infinite}
.pulse-marquee:hover,.pulse-marquee:focus-within{animation-play-state:paused}
@keyframes aalMarquee{from{transform:translate3d(0,0,0)}to{transform:translate3d(-50%,0,0)}}
/* Sparkle Particle Pool */
.aal-spark{position:fixed;top:0;left:0;width:14px;height:14px;pointer-events:none;z-index:130;opacity:0;will-change:transform,opacity}
.cmd-trigger{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:7px 13px;border-radius:999px;background:rgba(124,58,237,0.14);border:1px solid var(--border);color:var(--muted);font-size:12px;font-weight:600;cursor:pointer;transition:color var(--ease-hover),border-color var(--ease-hover),background-color var(--ease-hover)}
.cmd-kbd{padding:2px 6px;border-radius:6px;background:rgba(5,4,10,0.7);border:1px solid var(--border);font-size:10px;color:var(--lilac-soft)}
.cmd-backdrop{position:fixed;inset:0;z-index:100;background:rgba(3,3,8,0.74);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);display:none;align-items:flex-start;justify-content:center;padding:12vh 16px 16px}
.cmd-backdrop.open{display:flex;animation:vtIn 100ms var(--ease-out-expo) both}
.cmd-modal{width:100%;max-width:600px;background:rgba(14,12,26,0.96);border:1px solid var(--border-bright);border-radius:18px;box-shadow:0 32px 90px rgba(0,0,0,0.78),0 0 40px rgba(124,58,237,0.28);overflow:hidden}
.cmd-input-wrap{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid var(--border)}
.cmd-input{flex:1;background:transparent;border:none;outline:none;color:#fff;font-size:15px}
.cmd-input::placeholder{color:var(--dim)}
.cmd-results{max-height:360px;overflow-y:auto;padding:8px}
.cmd-group{font-size:10px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--dim);padding:8px 10px 4px}
.cmd-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;color:#E2E8F0;font-size:13px;font-weight:600;transition:background-color 110ms ease,color 110ms ease}
.cmd-item.sel{background:rgba(124,58,237,0.26);color:#fff}
.cmd-empty{padding:24px;text-align:center;color:var(--muted);font-size:13px}
.cmd-foot{display:flex;justify-content:space-between;padding:8px 14px;border-top:1px solid var(--border);font-size:11px;color:var(--dim);background:rgba(5,4,10,0.6)}
.sng-toast{position:fixed;bottom:22px;right:22px;z-index:120;padding:11px 16px;border-radius:12px;background:rgba(18,14,34,0.95);border:1px solid var(--border-bright);color:#F3E8FF;font-size:13px;font-weight:700;box-shadow:0 16px 40px rgba(0,0,0,0.6);opacity:0;transform:translate3d(0,10px,0) scale(0.95);pointer-events:none;transition:opacity 180ms var(--ease-out-expo),transform 220ms var(--ease-out-expo)}
.sng-toast.show{opacity:1;transform:translate3d(0,0,0) scale(1)}
@media (hover: hover) and (pointer: fine){
  a:hover{color:var(--lilac-soft)}
  .nav a:hover{color:var(--text);background:rgba(124,58,237,0.14);border-color:var(--border)}
  .btn-primary:hover{color:#fff;transform:translate3d(0,-2px,0);box-shadow:0 14px 36px rgba(168,85,247,0.52)}
  .btn-primary:hover::after{transform:translate3d(130%,0,0)}
  .btn-ghost:hover{color:#fff;background:rgba(124,58,237,0.24);transform:translate3d(0,-1px,0)}
  .cmd-trigger:hover,.fx-toggle:hover{color:#fff;border-color:var(--border-bright);background:rgba(124,58,237,0.26)}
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
  .pulse-marquee,.hero-orbit-ring,.energy-ring::after,.hero-specular-sheen,.hero-3d-assembly,.aal-blade-glint{animation:none !important}
}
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
    {label:'Rank Pyramid (r1-r10 & MAX)',sub:'ELO Calculator',href:'/ranks',tag:'Page'}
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
  function open(){bd.classList.add('open');inp.value='';showDefault();inp.focus();}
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
            out.push({group:'Players',label:'@'+p.username,sub:p.rankName,href:'/player/'+encodeURIComponent(p.id),tag:p.elo+' ELO'});
          });
          (d.matches||[]).forEach(function(m){
            out.push({group:'Matches',label:'Match #'+m.matchCode,sub:m.abilityName+' • '+m.scoreLabel,href:'/match/'+encodeURIComponent(m.matchCode),tag:m.status});
          });
          (d.abilities||[]).forEach(function(ab){
            out.push({group:'Abilities',label:ab.name,sub:ab.tier+' Pool',href:'/meta?q='+encodeURIComponent(ab.name),tag:ab.tier});
          });
          renderList(out,'No players, matches, or abilities matched "'+q+'".');
        })
        .catch(function(){});
    },140);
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

const MOTION_CHOREOGRAPHY_SCRIPT = `
(function(){
  var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine=window.matchMedia&&window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  // 1. Top Scroll Laser Bar
  var laser=document.getElementById('scroll-laser');
  var rafScroll=0;
  function updLaser(){
    rafScroll=0;
    if(!laser)return;
    var max=Math.max(1,document.documentElement.scrollHeight-window.innerHeight);
    var pct=Math.max(0,Math.min(1,(window.scrollY||0)/max));
    laser.style.transform='scaleX('+pct.toFixed(4)+')';
  }
  window.addEventListener('scroll',function(){if(!rafScroll)rafScroll=requestAnimationFrame(updLaser);},{passive:true});
  updLaser();

  // 2. Pooled 4-Point Cosmic Sparkle Micro-Burst (Zero GC Churn)
  var sparkPool=[];
  if(!reduced){
    var NS='http://www.w3.org/2000/svg';
    for(var s=0;s<12;s++){
      var sp=document.createElementNS(NS,'svg');
      sp.setAttribute('class','aal-spark');
      sp.setAttribute('viewBox','0 0 20 20');
      var path=document.createElementNS(NS,'path');
      path.setAttribute('d','M10 1 Q11.5 8.5 19 10 Q11.5 11.5 10 19 Q8.5 11.5 1 10 Q8.5 8.5 10 1 Z');
      path.setAttribute('fill',s%2===0?'#F8FAFC':'#C084FC');
      sp.appendChild(path);
      document.body.appendChild(sp);
      sparkPool.push(sp);
    }
  }
  window.aalSparkBurst=function(x,y){
    if(reduced||!sparkPool.length)return;
    var ox=typeof x==='number'?x:window.innerWidth*0.5;
    var oy=typeof y==='number'?y:window.innerHeight*0.5;
    for(var i=0;i<sparkPool.length;i++){
      var el=sparkPool[i];
      var ang=(Math.PI*2/sparkPool.length)*i+(Math.random()*0.35);
      var dist=26+Math.random()*36;
      var tx=Math.cos(ang)*dist,ty=Math.sin(ang)*dist;
      if(el.animate){
        el.animate([
          {transform:'translate3d('+(ox-7)+'px,'+(oy-7)+'px,0) scale(0.4) rotate(0deg)',opacity:1},
          {transform:'translate3d('+(ox-7+tx).toFixed(1)+'px,'+(oy-7+ty).toFixed(1)+'px,0) scale(1.1) rotate(90deg)',opacity:0}
        ],{duration:450,easing:'cubic-bezier(0.19, 1, 0.22, 1)',fill:'none'});
      }
    }
  };

  // 3. Scroll-Triggered Stagger Reveals & Off-Screen Energy Ring Pausing
  var ioReveal=null,ioRings=null;
  if(!reduced&&'IntersectionObserver' in window){
    var targets=document.querySelectorAll('.glass-card,.stat-box,.mf-card,.ab-card,.tier-row,.clip-card,.podium-card');
    ioReveal=new IntersectionObserver(function(entries){
      entries.forEach(function(en){
        if(en.isIntersecting){
          en.target.classList.add('reveal-in');
          ioReveal.unobserve(en.target);
        }
      });
    },{threshold:0.05});
    targets.forEach(function(el,idx){
      if(idx>0){
        el.classList.add('reveal-ready');
        el.style.transitionDelay=(Math.min(idx,12)%4*35)+'ms';
      }
      ioReveal.observe(el);
    });

    var rings=document.querySelectorAll('.energy-ring');
    if(rings.length){
      ioRings=new IntersectionObserver(function(entries){
        entries.forEach(function(en){
          en.target.style.setProperty('--ring-play',en.isIntersecting?'running':'paused');
        });
      });
      rings.forEach(function(r){ioRings.observe(r);});
    }
  }

  // 4. Cursor-Tracking Border Spotlight, 3D Hero Assembly Tilt, 3D Card Tilt & Magnetic Primary CTAs
  var tiltRaf=0,heroTargetX=0,heroTargetY=0,heroCurX=0,heroCurY=0;
  var heroAsm=document.getElementById('hero-3d-assembly');
  if(!reduced&&fine){
    var spotRaf=0,lastSpot=null;
    document.addEventListener('pointermove',function(e){
      lastSpot=e;
      if(spotRaf)return;
      spotRaf=requestAnimationFrame(function(){
        spotRaf=0;
        var ev=lastSpot;if(!ev)return;
        var card=ev.target&&ev.target.closest?ev.target.closest('.glass-card,.card-3d,.podium-card'):null;
        if(card){
          var r=card.getBoundingClientRect();
          card.style.setProperty('--mx',(ev.clientX-r.left)+'px');
          card.style.setProperty('--my',(ev.clientY-r.top)+'px');
        }
      });
    },{passive:true});

    var stage=document.getElementById('hero-3d-stage');
    if(stage&&heroAsm){
      stage.addEventListener('pointermove',function(e){
        var r=stage.getBoundingClientRect();
        heroTargetY=((e.clientX-(r.left+r.width/2))/(r.width/2))*12;
        heroTargetX=-((e.clientY-(r.top+r.height/2))/(r.height/2))*10;
        if(!tiltRaf){
          tiltRaf=requestAnimationFrame(function stepTilt(){
            heroCurX+=(heroTargetX-heroCurX)*0.12;
            heroCurY+=(heroTargetY-heroCurY)*0.12;
            heroAsm.style.transform='rotateX('+heroCurX.toFixed(2)+'deg) rotateY('+heroCurY.toFixed(2)+'deg)';
            if(Math.abs(heroTargetX-heroCurX)>0.05||Math.abs(heroTargetY-heroCurY)>0.05){
              tiltRaf=requestAnimationFrame(stepTilt);
            }else{tiltRaf=0;}
          });
        }
      },{passive:true});
      stage.addEventListener('pointerleave',function(){
        heroTargetX=0;heroTargetY=0;
        heroAsm.style.transform='';
      });
    }

    document.querySelectorAll('.card-3d,.podium-card').forEach(function(el){
      el.addEventListener('pointermove',function(e){
        var r=el.getBoundingClientRect();
        var ry=((e.clientX-(r.left+r.width/2))/(r.width/2))*6.5;
        var rx=-((e.clientY-(r.top+r.height/2))/(r.height/2))*6.5;
        el.style.transform='perspective(1000px) rotateX('+rx.toFixed(2)+'deg) rotateY('+ry.toFixed(2)+'deg) translate3d(0,-3px,0)';
      },{passive:true});
      el.addEventListener('pointerleave',function(){el.style.transform='';});
    });

    document.querySelectorAll('.btn-primary').forEach(function(btn){
      btn.addEventListener('pointermove',function(e){
        var r=btn.getBoundingClientRect();
        var dx=Math.max(-5,Math.min(5,((e.clientX-(r.left+r.width/2))/(r.width/2))*5));
        var dy=Math.max(-5,Math.min(5,((e.clientY-(r.top+r.height/2))/(r.height/2))*5));
        btn.style.transform='translate3d('+dx.toFixed(1)+'px,'+dy.toFixed(1)+'px,0)';
      },{passive:true});
      btn.addEventListener('pointerleave',function(){btn.style.transform='';});
    });
  }

  // 5. Odometer Count-Up Metrics (tabular-nums)
  if(!reduced&&'requestAnimationFrame' in window){
    var nums=document.querySelectorAll('.stat-val,.kpi-v');
    nums.forEach(function(el){
      var raw=(el.textContent||'').trim();
      if(!/^[0-9,]+$/.test(raw))return;
      var target=Number(raw.replace(/,/g,''));
      if(!Number.isFinite(target)||target<=0||target>1000000)return;
      var t0=performance.now(),dur=540;
      function step(now){
        var p=Math.min(1,(now-t0)/dur);
        var eased=1-Math.pow(1-p,4);
        el.textContent=Math.round(target*eased).toLocaleString('en-US');
        if(p<1)requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    });
  }

  window.addEventListener('pagehide',function(){
    if(ioReveal)ioReveal.disconnect();
    if(ioRings)ioRings.disconnect();
    if(tiltRaf)cancelAnimationFrame(tiltRaf);
    if(rafScroll)cancelAnimationFrame(rafScroll);
  },{once:true});
})();
`;

export function buildPortalLayout(options: PortalLayoutOptions): RenderedPortalPage {
  const nonce = randomBytes(16).toString('base64');
  const baseUrl = (process.env.PUBLIC_BASE_URL || 'https://aacl-bot.onrender.com').trim().replace(/\/+$/, '');
  const ogImageUrl = `${baseUrl}/assets/og-banner.jpg`;
  const csp = [
    "default-src 'self'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' https: data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');

  const navLink = (href: string, label: string) =>
    `<a href="${href}"${options.activePath === href ? ' class="active"' : ''}>${escapeHtml(label)}</a>`;

  const spaceScript = buildAalSpace3DScript();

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
  <meta property="og:image" content="${escapeHtml(ogImageUrl)}" />
  <meta property="og:image:width" content="1920" />
  <meta property="og:image:height" content="1080" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />
  <title>${escapeHtml(options.title)} — ${escapeHtml(AAL_BRAND.fullName)} (${escapeHtml(AAL_BRAND.shortName)})</title>
  ${options.extraHeadHtml ?? ''}
  <style nonce="${nonce}">${BASE_CSS}${options.extraStyles ?? ''}</style>
</head>
<body>
  <canvas id="eh-canvas" data-accent="${escapeHtml(options.accentMode ?? 'violet')}" data-live-matches="${Math.max(0, options.liveMatches ?? 0)}"></canvas>
  <div class="scroll-laser" id="scroll-laser" aria-hidden="true"></div>
  <div class="noise-layer" aria-hidden="true"></div>
  <div class="shell">
    <header class="topbar">
      <div class="topbar-inner">
        <a class="brand" href="/">
          ${renderAalLogoMark(34, 'aal-emblem', 'lockup')}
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
          <button type="button" id="aal-fx-toggle" class="fx-toggle mono" aria-label="Toggle 3D space graphics quality">3D: ULTRA</button>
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
  <script nonce="${nonce}">${spaceScript}${CMD_PALETTE_SCRIPT}${MOTION_CHOREOGRAPHY_SCRIPT}${options.extraScript ?? ''}</script>
</body>
</html>`;

  return { html, csp };
}
