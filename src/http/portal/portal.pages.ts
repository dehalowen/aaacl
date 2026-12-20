import type { VerificationCompletedResult } from '../../modules/verification/verification.service.js';
import {
  getTierAuraClass,
  type PrestigeBadge,
} from '../../modules/elo/hype.utils.js';
import {
  escapeHtml,
  type OAuthCallbackHtmlRenderer,
} from '../routes/roblox-oauth.routes.js';
import type {
  PortalLeaderboardEntry,
  PortalMatchCard,
  PortalOverviewStats,
  PortalPlayerProfile,
} from './portal.data.js';
import { renderAalHero3DStage } from './aal-brand.js';
import {
  buildPortalLayout,
  renderSngCrystalEmblem,
  type RenderedPortalPage,
} from './sng-theme.js';

function rankClass(rankName: string): string {
  const clean = rankName.toLowerCase().replace(/[^a-z0-9]/g, '');
  return `rank-badge rank-${clean}`;
}

function formatSigned(n: number | null | undefined): string {
  if (n === null || n === undefined) return '0';
  return n >= 0 ? `+${n}` : `${n}`;
}

function renderAvatar(url: string | null | undefined, label: string, size = 64): string {
  const safeUrl = url && url.startsWith('https://') ? url : null;
  if (safeUrl) {
    return `<img src="${escapeHtml(safeUrl)}" alt="${escapeHtml(label)}" width="${size}" height="${size}" class="op-avatar" loading="lazy" referrerpolicy="no-referrer" />`;
  }
  return `<div class="op-avatar op-avatar-fallback" style="width:${size}px;height:${size}px">${renderSngCrystalEmblem(Math.round(size * 0.62))}</div>`;
}

const BADGE_AND_AURA_CSS = `
.pbadge{display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap}
.pbadge-gold{background:linear-gradient(135deg,rgba(250,204,21,0.28),rgba(245,158,11,0.18));border:1px solid rgba(250,204,21,0.6);color:#FEF08A;box-shadow:0 0 14px rgba(250,204,21,0.2)}
.pbadge-violet{background:rgba(124,58,237,0.24);border:1px solid rgba(192,132,252,0.52);color:#E9D5FF}
.pbadge-crimson{background:rgba(239,68,68,0.22);border:1px solid rgba(248,113,113,0.58);color:#FECACA;box-shadow:0 0 14px rgba(239,68,68,0.2)}
.pbadge-flame{background:linear-gradient(135deg,rgba(249,115,22,0.32),rgba(239,68,68,0.22));border:1px solid rgba(251,146,60,0.72);color:#FED7AA;box-shadow:0 0 16px rgba(249,115,22,0.35);animation:bountyPulse 2.4s ease-in-out infinite}
@keyframes bountyPulse{0%,100%{box-shadow:0 0 12px rgba(249,115,22,0.3)}50%{box-shadow:0 0 24px rgba(249,115,22,0.65)}}
.aura-obsidian{border-color:rgba(139,92,246,0.32);box-shadow:0 24px 60px rgba(0,0,0,0.55),0 0 28px rgba(76,29,149,0.22)}
.aura-plasma{border-color:rgba(168,85,247,0.5);box-shadow:0 24px 60px rgba(0,0,0,0.55),0 0 42px rgba(124,58,237,0.34)}
.aura-amethyst{border-color:rgba(236,72,153,0.52);box-shadow:0 24px 60px rgba(0,0,0,0.55),0 0 48px rgba(190,24,93,0.32),0 0 24px rgba(147,51,234,0.3)}
.aura-singularity{border-color:rgba(250,204,21,0.68);box-shadow:0 24px 60px rgba(0,0,0,0.6),0 0 55px rgba(250,204,21,0.24),0 0 38px rgba(147,51,234,0.45)}
.aura-max{border-color:rgba(253,224,71,0.85);background-image:linear-gradient(145deg,rgba(250,204,21,0.12),rgba(168,85,247,0.16),rgba(10,8,20,0.92));box-shadow:0 24px 64px rgba(0,0,0,0.68),0 0 60px rgba(250,204,21,0.3),0 0 44px rgba(192,132,252,0.52)}
.fomo-banner{margin:20px 0 24px;padding:20px 24px;border-radius:18px;background:linear-gradient(135deg,rgba(124,58,237,0.24),rgba(239,68,68,0.16),rgba(245,158,11,0.14));border:1px solid rgba(250,204,21,0.52);box-shadow:0 0 38px rgba(124,58,237,0.24);display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.fomo-banner strong{color:#FEF08A;letter-spacing:.05em}
`;

function renderPrestigeBadges(badges: readonly PrestigeBadge[]): string {
  if (!badges || badges.length === 0) return '';
  return badges
    .map(
      (b) =>
        `<span class="pbadge pbadge-${b.tone}">${escapeHtml(b.emoji)} ${escapeHtml(b.label)}</span>`,
    )
    .join('');
}

function renderFirstBloodFomoBanner(season: number): string {
  return `<div class="fomo-banner card-3d energy-ring" role="region" aria-label="Season First Blood Callout">
    <div>
      <span class="pbadge pbadge-gold" style="margin-bottom:8px;">🩸 SEASON ${season} • FIRST BLOOD UNCLAIMED</span>
      <div style="font-size:17px;font-weight:800;color:#fff;margin-top:4px;">Be the first verified operator to log a ranked win and claim the permanent <strong>S${season} FIRST BLOOD</strong> badge!</div>
      <div class="muted" style="font-size:13px;margin-top:4px;">Run <code class="mono">/verify</code> in Discord and jump into <code class="mono">#1vs1-search</code> to lock in the first official match of the season.</div>
    </div>
    <a class="btn btn-primary" href="/leaderboard">View Ladder</a>
  </div>`;
}

export function renderHomePage(stats: PortalOverviewStats): RenderedPortalPage {
  const extraStyles = `${BADGE_AND_AURA_CSS}
.pulse-bar{display:flex;align-items:center;gap:14px;padding:11px 16px;border-radius:14px;background:rgba(14,12,24,0.82);border:1px solid var(--border);margin-bottom:18px;overflow:hidden}
.pulse-live{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#86EFAC;white-space:nowrap;padding-right:12px;border-right:1px solid var(--border);flex-shrink:0}
.pulse-marquee-wrap{overflow:hidden;flex:1;min-width:0}
.pulse-items{display:flex;align-items:center;gap:10px;white-space:nowrap}
.pulse-chip{display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;background:rgba(124,58,237,0.14);border:1px solid var(--border);font-size:12px;color:#E2E8F0;transition:border-color var(--ease-hover),color var(--ease-hover),transform var(--ease-hover)}
@media(hover:hover) and (pointer:fine){.pulse-chip:hover{border-color:var(--border-bright);color:#fff;transform:translate3d(0,-1px,0)}}
.hero{text-align:center;padding:16px 12px 26px;position:relative}
.hero h1{margin:14px auto 12px;font-size:clamp(30px,5.2vw,54px);line-height:1.06;font-weight:900;letter-spacing:-.02em;max-width:820px;background:linear-gradient(180deg,#FFFFFF 0%,#E9D5FF 55%,#A855F7 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
.hero-lead{max-width:640px;margin:0 auto 26px;font-size:16px;line-height:1.65;color:var(--muted)}
.hero-actions{display:flex;justify-content:center;gap:12px;flex-wrap:wrap}
.stats-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:16px;margin:24px 0;perspective:1000px}
.stat-box{background:var(--glass);border:1px solid var(--border);border-radius:16px;padding:18px 20px;backdrop-filter:blur(12px)}
.stat-label{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.14em;color:var(--muted)}
.stat-val{font-size:28px;font-weight:900;margin-top:6px;color:#fff;font-variant-numeric:tabular-nums}
.stat-sub{font-size:12px;color:var(--lilac);margin-top:3px}
.timeline{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:18px;margin-top:24px}
.step-card{background:rgba(13,8,25,0.72);border:1px solid var(--border);border-radius:16px;padding:22px;position:relative;transition:transform 240ms var(--ease-out-expo),border-color var(--ease-hover)}
@media(hover:hover) and (pointer:fine){.step-card:hover{transform:translate3d(0,-3px,0);border-color:var(--border-bright)}}
.step-num{width:32px;height:32px;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:14px;background:linear-gradient(135deg,var(--violet),var(--plasma));color:#fff;margin-bottom:14px;box-shadow:0 6px 18px rgba(124,58,237,0.4)}
.step-card h3{margin:0 0 8px;font-size:16px;color:#fff}
.step-card p{margin:0;font-size:14px;line-height:1.58;color:var(--muted)}
.trust-strip{margin-top:26px;display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
.trust-item{padding:14px 16px;border-radius:14px;background:rgba(124,58,237,0.08);border:1px solid var(--border);font-size:13px;color:var(--lilac-soft);transition:transform 220ms var(--ease-out-expo),border-color var(--ease-hover)}
@media(hover:hover) and (pointer:fine){a.trust-item:hover{transform:translate3d(0,-3px,0);border-color:var(--border-bright)}}
.trust-item strong{display:block;color:#fff;margin-bottom:3px}
.clips-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;margin-top:18px}
.clip-card{display:flex;flex-direction:column;justify-content:space-between;gap:12px;padding:18px;border-radius:16px;background:rgba(10,8,20,0.8);border:1px solid var(--border);transition:transform 220ms var(--ease-out-expo),border-color var(--ease-hover)}
@media(hover:hover) and (pointer:fine){.clip-card:hover{transform:translate3d(0,-3px,0);border-color:var(--border-bright)}}
`;

  const pulseItemsHtml =
    stats.recentPulse.length === 0
      ? `<span class="muted" style="font-size:12px;">Arena standing by — Season ${stats.currentSeason} First Blood is up for grabs!</span>`
      : stats.recentPulse
          .map((item) => {
            const deltaText = item.isDraw
              ? 'DRAW'
              : `+${item.eloGain} ELO`;
            return `<a class="pulse-chip" href="/match/${encodeURIComponent(item.matchCode)}">
              <strong>@${escapeHtml(item.winnerName)}</strong>
              <span class="mono" style="color:var(--lilac-soft);">${escapeHtml(item.scoreLabel)}</span>
              <span class="muted">@${escapeHtml(item.loserName)}</span>
              <span class="mono" style="color:#86EFAC;font-weight:800;">• ${escapeHtml(deltaText)}</span>
            </a>`;
          })
          .join('');

  const fomoBannerHtml =
    stats.completedMatches === 0
      ? renderFirstBloodFomoBanner(stats.currentSeason)
      : '';

  const clipsSectionHtml =
    stats.recentClips.length > 0
      ? `<section class="glass-card" style="margin-top:24px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div>
              <span class="pill">🎬 Hall of Clips</span>
              <h2 style="margin:12px 0 4px;font-size:22px;">Recent Verified POV Clips</h2>
              <p class="muted" style="margin:0;font-size:13px;">Every ranked Ability Arena League match is backed by verified YouTube or Medal.tv proof.</p>
            </div>
            <a class="btn btn-ghost" href="/leaderboard">Full Standings</a>
          </div>
          <div class="clips-grid">
            ${stats.recentClips
              .map(
                (clip) => `<div class="clip-card">
                  <div>
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
                      <span class="pbadge pbadge-violet">${escapeHtml(clip.hostLabel)}</span>
                      <span class="mono" style="font-size:12px;color:#86EFAC;font-weight:800;">±${clip.eloSwing} ELO</span>
                    </div>
                    <div style="font-size:15px;font-weight:800;color:#fff;">@${escapeHtml(clip.playerAName)} vs @${escapeHtml(clip.playerBName)}</div>
                    <div class="muted" style="font-size:13px;margin-top:4px;">Score <strong class="mono" style="color:#fff;">${escapeHtml(clip.scoreLabel)}</strong> • ${escapeHtml(clip.abilityName)}</div>
                  </div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    <a class="btn btn-primary" style="padding:8px 13px;font-size:12px;flex:1;" href="${escapeHtml(clip.videoUrl)}" target="_blank" rel="noopener noreferrer">Watch Clip ↗</a>
                    <a class="btn btn-ghost" style="padding:8px 12px;font-size:12px;" href="/match/${encodeURIComponent(clip.matchCode)}">Card</a>
                  </div>
                </div>`,
              )
              .join('')}
          </div>
        </section>`
      : '';

  const bodyHtml = `
<div class="pulse-bar" aria-label="Arena Pulse">
  <div class="pulse-live"><span class="live-radar"></span>ARENA PULSE • ${stats.activeLiveMatches} LIVE</div>
  <div class="pulse-marquee-wrap">
    <div class="pulse-items${stats.recentPulse.length >= 2 ? ' pulse-marquee' : ''}">${pulseItemsHtml}${stats.recentPulse.length >= 2 ? pulseItemsHtml : ''}</div>
  </div>
</div>

<section class="hero">
  ${renderAalHero3DStage()}
  <span class="pill">Official Roblox OAuth 2.0 Portal</span>
  <h1><span class="kinetic-mask"><span class="kinetic-line">Ability Arena League (AAL)</span></span><span class="kinetic-mask"><span class="kinetic-line" style="animation-delay:110ms">Competitive Arena Portal</span></span></h1>
  <p class="hero-lead">
    Competitive 1v1 &amp; Team League for Ability Arena. Link your Discord and Roblox accounts 1:1 with zero passwords,
    compete in verified 3-round 1v1 Elo ladders, and climb from <strong>r1</strong> to <strong>r10</strong>.
  </p>
  <div class="hero-actions">
    <a class="btn btn-primary" href="/leaderboard">Explore Live Rankings</a>
    <a class="btn btn-ghost" href="/privacy">OAuth Privacy &amp; Security</a>
  </div>
</section>

${fomoBannerHtml}

<section class="stats-grid" aria-label="League Statistics">
  <div class="stat-box card-3d energy-ring">
    <div class="stat-label" data-depth="1">Verified Operators</div>
    <div class="stat-val" data-depth="2" data-countup="${stats.verifiedPlayers}">${stats.verifiedPlayers.toLocaleString('en-US')}</div>
    <div class="stat-sub">1:1 Roblox Linked</div>
  </div>
  <div class="stat-box card-3d">
    <div class="stat-label" data-depth="1">Active Season</div>
    <div class="stat-val" data-depth="2">Season ${stats.currentSeason}</div>
    <div class="stat-sub">${stats.activeLiveMatches} Live Match(es) Now</div>
  </div>
  <div class="stat-box card-3d">
    <div class="stat-label" data-depth="1">Ranked Matches Logged</div>
    <div class="stat-val" data-depth="2" data-countup="${stats.completedMatches}">${stats.completedMatches.toLocaleString('en-US')}</div>
    <div class="stat-sub">Mandatory Clip Integrity</div>
  </div>
  <div class="stat-box card-3d energy-ring">
    <div class="stat-label" data-depth="1">Peak Ladder Rating</div>
    <div class="stat-val" data-depth="2" data-countup="${stats.topElo}">${stats.topElo}</div>
    <div class="stat-sub">${stats.topPlayerName ? `@${escapeHtml(stats.topPlayerName)}` : 'Claim #1 Today'}</div>
  </div>
</section>

<section class="glass-card">
  <span class="pill">How Account Linking Works</span>
  <h2 style="margin:14px 0 6px;font-size:24px;">3 Steps to Competitive Access</h2>
  <p class="muted" style="margin:0;font-size:14px;">Verification starts securely inside the Ability Arena League Discord server using PKCE S256 &amp; single-use OAuth states.</p>
  <div class="timeline">
    <div class="step-card card-3d">
      <div class="step-num" data-depth="2">1</div>
      <h3 data-depth="1">Run <code class="mono">/verify</code> in Discord</h3>
      <p>Use <code class="mono">/verify</code> or click <strong>Connect Roblox Account</strong> in <code class="mono">#verification</code> to receive your private, 10-minute link.</p>
    </div>
    <div class="step-card card-3d">
      <div class="step-num" data-depth="2">2</div>
      <h3 data-depth="1">Authorize via Roblox OAuth 2.0</h3>
      <p>Approve minimal <code class="mono">openid</code> and <code class="mono">profile</code> scopes directly on Roblox. We never see your password or cookie.</p>
    </div>
    <div class="step-card card-3d">
      <div class="step-num" data-depth="2">3</div>
      <h3 data-depth="1">Instant Verified Access</h3>
      <p>Your account is checked for 30+ day age &amp; 1:1 uniqueness, tokens are immediately revoked, and your <strong>Verified</strong> role unlocks live matchmaking.</p>
    </div>
  </div>
  <div class="trust-strip">
    <div class="trust-item"><strong>Zero Stored OAuth Tokens</strong>Access &amp; refresh tokens are revoked immediately after verification completes.</div>
    <div class="trust-item"><strong>Anti-Alt &amp; 30-Day Age Gate</strong>Strict 1:1 Discord ↔ Roblox binding protects ladder integrity from alt evasion.</div>
    <div class="trust-item"><strong>Full Control Anytime</strong>Use <code class="mono">/unlink</code> in Discord to disconnect your Roblox account whenever you choose.</div>
  </div>
</section>

<section class="glass-card" style="margin-top:24px;">
  <span class="pill">⚡ AAL Esports Hub 2.0</span>
  <h2 style="margin:12px 0 6px;font-size:22px;">Explore the Competitive Ecosystem</h2>
  <p class="muted" style="margin:0 0 18px;font-size:14px;">Press <code class="mono">Ctrl+K</code> anywhere to jump straight to any operator, match code, or ability.</p>
  <div class="trust-strip" style="margin-top:0;">
    <a class="trust-item card-3d" href="/leaderboard"><strong>🏆 Live Leaderboard</strong>Top 50 ranked operators, 3D podiums, Bounty flames, and Season 1 badges.</a>
    <a class="trust-item card-3d" href="/matches"><strong>📡 Match Center</strong>Live 1v1 bouts, completed match overlays, and verified POV clips.</a>
    <a class="trust-item card-3d" href="/meta"><strong>🧠 Ability Meta Intel</strong>Pick/win rates, F2P vs P2W pool, and top ability specialists.</a>
    <a class="trust-item card-3d" href="/compare"><strong>⚖️ Compare &amp; Simulator</strong>3D Versus Clash Stage, radar chart, and live ELO stakes.</a>
    <a class="trust-item card-3d" href="/ranks"><strong>🏔️ Rank Pyramid (r1–r10)</strong>3D stepped tier pyramid, aura preview, and ELO calculator.</a>
  </div>
</section>

${clipsSectionHtml}`;

  return buildPortalLayout({
    title: 'Verification Portal',
    description:
      'Ability Arena League (AAL) — Competitive 1v1 & Team League for Ability Arena. Official Roblox OAuth 2.0 verification portal, live Elo leaderboard, Arena Pulse, and Hall of Clips.',
    activePath: '/',
    bodyHtml,
    extraStyles,
    liveMatches: stats.activeLiveMatches,
  });
}

export function renderOAuthSuccessPage(
  result: VerificationCompletedResult,
): RenderedPortalPage {
  const hasWarning = Boolean(result.roleSyncWarning);
  const extraStyles = `${BADGE_AND_AURA_CSS}
.cb-wrap{max-width:560px;margin:24px auto;text-align:center}
.op-card{position:relative;margin:22px auto;padding:28px;border-radius:22px;background:linear-gradient(145deg,rgba(24,18,44,0.9),rgba(10,8,20,0.92));border:1px solid ${hasWarning ? 'rgba(245,158,11,0.5)' : 'rgba(192,132,252,0.45)'};box-shadow:0 30px 70px rgba(0,0,0,0.6),0 0 40px ${hasWarning ? 'rgba(245,158,11,0.18)' : 'rgba(124,58,237,0.3)'};transform-style:preserve-3d;transition:transform .16s ease;overflow:hidden}
.op-card::after{content:"";position:absolute;inset:0;background:radial-gradient(circle at var(--gx,50%) var(--gy,20%),rgba(233,213,255,0.2),transparent 58%);pointer-events:none}
.op-head{display:flex;align-items:center;gap:18px;text-align:left;margin-bottom:20px}
.op-avatar{border-radius:18px;border:2px solid rgba(192,132,252,0.55);background:rgba(124,58,237,0.18);object-fit:cover;flex-shrink:0}
.op-avatar-fallback{display:flex;align-items:center;justify-content:center}
.op-handle{font-size:24px;font-weight:900;color:#fff;margin:0;word-break:break-word}
.op-sub{font-size:13px;color:var(--muted);margin-top:4px}
.meta-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;text-align:left;margin-top:18px}
.meta-cell{background:rgba(5,5,10,0.55);border:1px solid var(--border);border-radius:12px;padding:12px 14px}
.meta-k{font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:var(--dim);font-weight:700}
.meta-v{font-size:15px;font-weight:700;color:#fff;margin-top:4px}
.warn-box{margin-top:18px;padding:14px 16px;border-radius:14px;background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.45);color:#FDE68A;font-size:13px;line-height:1.5;text-align:left}
.next-cta{margin-top:18px;padding:14px 16px;border-radius:14px;background:rgba(124,58,237,0.14);border:1px solid var(--border-bright);font-size:13px;color:#E9D5FF;line-height:1.55}
`;

  const tiltScript = `
(function(){
  var card=document.getElementById('tilt-card');
  var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine=window.matchMedia&&window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if(!reduced&&window.aalSparkBurst&&card){
    var r0=card.getBoundingClientRect();
    setTimeout(function(){window.aalSparkBurst(r0.left+r0.width*0.5,r0.top+r0.height*0.35);},220);
  }
  if(!card||reduced||!fine)return;
  card.addEventListener('pointermove',function(e){
    var r=card.getBoundingClientRect();
    var x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;
    var rx=(0.5-y)*11,ry=(x-0.5)*13;
    card.style.transform='perspective(800px) rotateX('+rx.toFixed(2)+'deg) rotateY('+ry.toFixed(2)+'deg)';
    card.style.setProperty('--gx',(x*100).toFixed(1)+'%');
    card.style.setProperty('--gy',(y*100).toFixed(1)+'%');
  });
  card.addEventListener('pointerleave',function(){
    card.style.transform='perspective(800px) rotateX(0deg) rotateY(0deg)';
  });
})();
`;

  const statusPill = hasWarning
    ? '<span class="pill pill-amber">Account Linked • Role Sync Pending</span>'
    : '<span class="pill pill-emerald">✓ VERIFIED OPERATOR</span>';

  const bodyHtml = `
<div class="cb-wrap">
  ${statusPill}
  <h1 style="margin:14px 0 8px;font-size:32px;font-weight:900;">${
    hasWarning ? 'Account Linked — Role Sync Pending' : 'Identity Confirmed'
  }</h1>
  <p class="muted" style="margin:0;font-size:15px;">
    ${
      hasWarning
        ? 'Your Roblox account is linked in the Ability Arena League database, but Discord role sync needs staff attention.'
        : 'Welcome to Ability Arena League (AAL). Your Verified role is active and ranked matchmaking is unlocked.'
    }
  </p>

  <div id="tilt-card" class="op-card card-3d energy-ring aura-plasma">
    <div class="op-head">
      ${renderAvatar(result.robloxAvatarUrl, result.robloxUsername, 72)}
      <div>
        <h2 class="op-handle">@${escapeHtml(result.robloxUsername)}</h2>
        <div class="op-sub">${escapeHtml(result.robloxDisplayName)} • ID <span class="mono">${escapeHtml(result.robloxUserId)}</span></div>
        <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">
          <span class="rank-badge">r1 • 1000 ELO</span>
          <span class="pill ${hasWarning ? 'pill-amber' : 'pill-emerald'}" style="padding:3px 10px;font-size:11px;">${hasWarning ? 'ROLE SYNC PENDING' : 'VERIFIED'}</span>
        </div>
      </div>
    </div>
    <div class="meta-grid">
      <div class="meta-cell"><div class="meta-k">Account Age</div><div class="meta-v">${result.accountAgeDays} day(s)</div></div>
      <div class="meta-cell"><div class="meta-k">Token Security</div><div class="meta-v">Revoked &amp; Purged</div></div>
    </div>
    ${
      hasWarning && result.roleSyncWarning
        ? `<div class="warn-box"><strong>Role Sync Notice:</strong> ${escapeHtml(result.roleSyncWarning)}</div>`
        : ''
    }
    <div class="next-cta">
      ⚔️ <strong>Ready to climb?</strong> Jump back into Discord and head to <code class="mono">#1vs1-search</code> to queue your first match and claim your Season 1 rank!
    </div>
  </div>

  <p class="muted" style="font-size:13px;margin:16px 0 22px;">You can close this tab and return to Discord.</p>
  <div style="display:flex;justify-content:center;gap:12px;flex-wrap:wrap;">
    <a class="btn btn-primary" href="/leaderboard">🏆 Explore Live Leaderboard</a>
    <a class="btn btn-ghost" href="/player/${encodeURIComponent(result.robloxUserId)}">View Operator Profile</a>
  </div>
</div>`;

  return buildPortalLayout({
    title: hasWarning ? 'Account Linked — Role Sync Pending' : 'Verification Complete',
    description: 'Ability Arena League (AAL) Roblox OAuth 2.0 verification result.',
    bodyHtml,
    extraStyles,
    extraScript: tiltScript,
    accentMode: hasWarning ? 'amber' : 'emerald',
  });
}

export function renderOAuthErrorPage(params: {
  statusCode: number;
  code: string;
  heading: string;
  message: string;
}): RenderedPortalPage {
  const nextStep =
    params.code === 'OAUTH_STATE_EXPIRED' ||
    params.code === 'OAUTH_STATE_REPLAY' ||
    params.code === 'OAUTH_SESSION_NOT_FOUND'
      ? 'Return to Discord and run /verify to generate a fresh single-use verification link.'
      : params.code === 'UNDERAGE_ROBLOX_ACCOUNT'
        ? 'Your Roblox account must be at least 30 days old to compete. Contact a Founder if you believe this is an error.'
        : params.code === 'ROBLOX_ACCOUNT_BLACKLISTED' || params.code === 'ROBLOX_ACCOUNT_BANNED'
          ? 'This Roblox account is restricted from competing in Ability Arena League (AAL). Contact staff if you want to appeal.'
          : params.code === 'ROBLOX_LINK_CONFLICT' || params.code === 'DISCORD_ALREADY_LINKED'
            ? 'Each Discord account maps 1:1 to one Roblox account. Run /unlink on the original account or open a support ticket.'
            : 'Return to Discord and run /verify again. If the issue persists, wait a minute and retry.';

  const extraStyles = `
.err-wrap{max-width:560px;margin:28px auto;text-align:center}
.diag-box{margin-top:20px;text-align:left;background:rgba(13,8,25,0.82);border:1px solid rgba(239,68,68,0.38);border-radius:16px;padding:18px 20px}
.diag-row{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.06);font-size:13px}
.diag-row:last-child{border-bottom:none}
`;

  const bodyHtml = `
<div class="err-wrap">
  <div class="glass-card" style="border-top:3px solid ${params.code === 'OAUTH_DENIED' ? '#F59E0B' : '#EF4444'}">
    <span class="pill ${params.code === 'OAUTH_DENIED' ? 'pill-amber' : 'pill-crimson'}">${escapeHtml(params.code)}</span>
    <h1 style="margin:16px 0 10px;font-size:28px;font-weight:900;">${escapeHtml(params.heading)}</h1>
    <p class="muted" style="margin:0;font-size:15px;line-height:1.6;">${escapeHtml(params.message)}</p>
    <div class="diag-box">
      <div class="diag-row"><span class="muted">HTTP Status</span><strong class="mono">${params.statusCode}</strong></div>
      <div class="diag-row"><span class="muted">Diagnostic Code</span><strong class="mono">${escapeHtml(params.code)}</strong></div>
      <div class="diag-row" style="flex-direction:column;gap:4px;"><span class="muted">Next Action</span><span style="color:#E2E8F0;line-height:1.5;">${escapeHtml(nextStep)}</span></div>
    </div>
    <div style="margin-top:22px;display:flex;justify-content:center;gap:12px;flex-wrap:wrap;">
      <a class="btn btn-primary" href="/">Return to Portal</a>
      <a class="btn btn-ghost" href="/leaderboard">View Leaderboard</a>
    </div>
  </div>
</div>`;

  return buildPortalLayout({
    title: params.heading,
    description: params.message,
    bodyHtml,
    extraStyles,
    accentMode: params.code === 'OAUTH_DENIED' ? 'amber' : 'crimson',
  });
}

export const sngOAuthCallbackRenderer: OAuthCallbackHtmlRenderer = {
  renderSuccess: (result) => renderOAuthSuccessPage(result),
  renderError: (params) => renderOAuthErrorPage(params),
};

export function renderLeaderboardPage(data: {
  season: number;
  totalVerified: number;
  completedMatches?: number;
  entries: PortalLeaderboardEntry[];
}): RenderedPortalPage {
  const extraStyles = `${BADGE_AND_AURA_CSS}
.lb-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:24px}
.podium{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:18px;margin-bottom:26px;perspective:1100px;transform-style:preserve-3d}
.pod-card{position:relative;border-radius:20px;padding:22px;background:var(--glass);border:1px solid var(--border);backdrop-filter:blur(12px);text-align:center;transition:transform 260ms var(--ease-out-expo),border-color var(--ease-hover)}
.pod-1{border-color:rgba(250,204,21,0.6);box-shadow:0 24px 56px rgba(250,204,21,0.14),0 0 40px rgba(124,58,237,0.34);transform:translate3d(0,-6px,18px)}
.pod-2{border-color:rgba(203,213,225,0.45);transform:translate3d(0,0,0)}
.pod-3{border-color:rgba(251,146,60,0.45);transform:translate3d(0,4px,-8px)}
@media(hover:hover) and (pointer:fine){.pod-card:hover{transform:translate3d(0,-10px,24px);border-color:var(--border-bright)}}
.pod-place{font-size:12px;font-weight:900;letter-spacing:.14em;text-transform:uppercase;color:var(--lilac-soft);margin-bottom:10px}
.pod-1 .pod-place{color:#FDE047}
.pod-elo{font-size:32px;font-weight:900;margin:8px 0 4px;color:#fff}
.controls{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:16px}
.search-input{flex:1;min-width:220px;max-width:380px;padding:11px 14px;border-radius:12px;border:1px solid var(--border-bright);background:rgba(5,5,10,0.72);color:#fff;font-size:14px;outline:none}
.search-input:focus{border-color:var(--lilac);box-shadow:0 0 0 3px rgba(124,58,237,0.25)}
.filter-pills{display:flex;gap:6px;flex-wrap:wrap}
.fpill{padding:7px 12px;border-radius:999px;background:rgba(124,58,237,0.12);border:1px solid var(--border);color:var(--muted);font-size:12px;font-weight:700;cursor:pointer}
.fpill.active,.fpill:hover{color:#fff;background:rgba(124,58,237,0.32);border-color:var(--border-bright)}
.tbl-wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:14px}
th{text-align:left;padding:12px 14px;font-size:11px;text-transform:uppercase;letter-spacing:.12em;color:var(--dim);border-bottom:1px solid var(--border)}
td{padding:13px 14px;border-bottom:1px solid rgba(255,255,255,0.05);vertical-align:middle}
tr.lb-row{transition:background .15s ease}
tr.lb-row:hover{background:rgba(124,58,237,0.12)}
.op-cell{display:flex;align-items:center;gap:11px}
.op-avatar{border-radius:10px;border:1px solid var(--border-bright);object-fit:cover;background:rgba(124,58,237,0.16)}
.op-avatar-fallback{display:flex;align-items:center;justify-content:center}
.wr-bar{width:84px;height:7px;border-radius:999px;background:rgba(255,255,255,0.08);overflow:hidden;display:inline-block;vertical-align:middle;margin-right:8px}
.wr-fill{height:100%;border-radius:999px;background:linear-gradient(90deg,var(--violet),var(--lilac))}
`;

  const showFomo = (data.completedMatches ?? data.entries.length) === 0;
  const fomoHtml = showFomo ? renderFirstBloodFomoBanner(data.season) : '';

  const podium = data.entries.slice(0, 3);
  const podiumHtml =
    podium.length > 0
      ? `<section class="podium">${podium
          .map((p) => {
            const medal = p.rankPosition === 1 ? '👑 #1 APEX' : p.rankPosition === 2 ? '🥈 #2 VANGUARD' : '🥉 #3 CONTENDER';
            return `<a class="pod-card card-3d pod-${p.rankPosition}${p.rankPosition === 1 ? ' energy-ring' : ''}" href="/player/${encodeURIComponent(p.id)}">
              <div class="pod-place" data-depth="2">${medal}</div>
              <div style="display:flex;justify-content:center;margin-bottom:10px;" data-depth="2">${renderAvatar(p.robloxAvatarUrl, p.robloxUsername, 64)}</div>
              <div style="font-size:18px;font-weight:800;color:#fff;" data-depth="1">@${escapeHtml(p.robloxUsername)}</div>
              <div class="pod-elo" data-depth="2" data-countup="${p.elo}">${p.elo} <span style="font-size:13px;color:var(--lilac);font-weight:700;">ELO</span></div>
              <div style="display:flex;justify-content:center;gap:8px;align-items:center;margin-top:6px;">
                <span class="${rankClass(p.rankName)}">${escapeHtml(p.rankName)}</span>
                <span class="muted" style="font-size:12px;">${p.wins}W-${p.losses}L (${p.winRate}%)</span>
              </div>
              ${
                p.badges.length > 0
                  ? `<div style="margin-top:10px;display:flex;justify-content:center;gap:6px;flex-wrap:wrap;">${renderPrestigeBadges(p.badges)}</div>`
                  : ''
              }
            </a>`;
          })
          .join('')}</section>`
      : '';

  const rowsHtml =
    data.entries.length === 0
      ? `<tr><td colspan="6" style="text-align:center;padding:34px;color:var(--muted);">No verified ranked operators yet. Run <code class="mono">/verify</code> in Discord to claim a <strong>S${data.season} PIONEER</strong> slot!</td></tr>`
      : data.entries
          .map(
            (p) => `<tr class="lb-row" data-name="${escapeHtml(p.robloxUsername.toLowerCase())}" data-rank="${p.rankNumber}" data-streak="${p.currentWinStreak}">
              <td class="mono" style="font-weight:800;color:${p.rankPosition <= 3 ? '#E9D5FF' : 'var(--muted)'}">#${p.rankPosition}</td>
              <td>
                <a class="op-cell" href="/player/${encodeURIComponent(p.id)}">
                  ${renderAvatar(p.robloxAvatarUrl, p.robloxUsername, 36)}
                  <div>
                    <div style="font-weight:700;color:#fff;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span>@${escapeHtml(p.robloxUsername)}</span>
                      ${renderPrestigeBadges(p.badges)}
                    </div>
                    <div style="font-size:12px;color:var(--dim);">Peak ${p.peakElo}</div>
                  </div>
                </a>
              </td>
              <td><span class="${rankClass(p.rankName)}">${escapeHtml(p.rankName)}</span></td>
              <td class="mono" style="font-weight:800;color:#fff;font-size:15px;">${p.elo}</td>
              <td>
                <span class="wr-bar"><span class="wr-fill" style="width:${p.winRate}%"></span></span>
                <span class="mono" style="font-size:12px;color:var(--muted);">${p.wins}W-${p.losses}L (${p.winRate}%)</span>
              </td>
              <td>${
                p.isBounty
                  ? `<span class="pbadge pbadge-flame">🔥 BOUNTY ${p.currentWinStreak}W</span>`
                  : p.currentWinStreak >= 2
                    ? `<span style="color:#FDBA74;font-weight:800;">🔥 ${p.currentWinStreak}W</span>`
                    : `<span class="muted">Best ${p.bestWinStreak}W</span>`
              }</td>
            </tr>`,
          )
          .join('');

  const filterScript = `
(function(){
  var q=document.getElementById('lb-search');
  var pills=document.querySelectorAll('.fpill');
  var rows=document.querySelectorAll('tr.lb-row');
  var mode='all';
  function apply(){
    var term=(q?q.value:'').trim().toLowerCase();
    for(var i=0;i<rows.length;i++){
      var r=rows[i];
      var name=r.getAttribute('data-name')||'';
      var rn=Number(r.getAttribute('data-rank')||0);
      var st=Number(r.getAttribute('data-streak')||0);
      var okName=!term||name.indexOf(term)!==-1;
      var okMode=mode==='all'||(mode==='r10'&&rn===10)||(mode==='r7plus'&&rn>=7)||(mode==='hot'&&st>=3);
      r.style.display=(okName&&okMode)?'':'none';
    }
  }
  if(q)q.addEventListener('input',apply);
  for(var j=0;j<pills.length;j++){
    pills[j].addEventListener('click',function(){
      for(var k=0;k<pills.length;k++)pills[k].classList.remove('active');
      this.classList.add('active');
      mode=this.getAttribute('data-filter')||'all';
      apply();
    });
  }
})();
`;

  const bodyHtml = `
<div class="lb-head">
  <div>
    <span class="pill">Season ${data.season} • Live Standings</span>
    <h1 style="margin:10px 0 4px;font-size:34px;font-weight:900;">Ability Arena League Leaderboard</h1>
    <p class="muted" style="margin:0;font-size:14px;">Top ${data.entries.length} of ${data.totalVerified} verified competitive operators.</p>
  </div>
  <a class="btn btn-ghost" href="/">How to Join</a>
</div>
${fomoHtml}
${podiumHtml}
<section class="glass-card">
  <div class="controls">
    <input id="lb-search" class="search-input" type="search" placeholder="Search @roblox username..." aria-label="Search player" />
    <div class="filter-pills">
      <button type="button" class="fpill active" data-filter="all">All</button>
      <button type="button" class="fpill" data-filter="r10">r10 Elite</button>
      <button type="button" class="fpill" data-filter="r7plus">r7+</button>
      <button type="button" class="fpill" data-filter="hot">🔥 Bounties (3+)</button>
    </div>
  </div>
  <div class="tbl-wrap">
    <table>
      <thead>
        <tr><th>#</th><th>Operator</th><th>Tier</th><th>Elo</th><th>Record &amp; Win Rate</th><th>Bounty / Streak</th></tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>
</section>`;

  return buildPortalLayout({
    title: `Season ${data.season} Leaderboard`,
    description: `Live Ability Arena League (AAL) Season ${data.season} competitive 1v1 Elo rankings across ${data.totalVerified} verified operators.`,
    activePath: '/leaderboard',
    bodyHtml,
    extraStyles,
    extraScript: filterScript,
  });
}

export function renderPlayerPage(player: PortalPlayerProfile): RenderedPortalPage {
  const auraClass = getTierAuraClass(player.rankNumber);
  const extraStyles = `${BADGE_AND_AURA_CSS}
.prof-hero{display:flex;align-items:center;justify-content:space-between;gap:22px;flex-wrap:wrap;margin-bottom:22px}
.prof-id{display:flex;align-items:center;gap:18px;flex-wrap:wrap}
.op-avatar{border-radius:18px;border:2px solid var(--border-bright);object-fit:cover;background:rgba(124,58,237,0.18)}
.op-avatar-fallback{display:flex;align-items:center;justify-content:center}
.kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px;margin-bottom:22px}
.kpi{background:rgba(5,5,10,0.52);border:1px solid var(--border);border-radius:14px;padding:14px 16px}
.kpi-k{font-size:11px;text-transform:uppercase;letter-spacing:.12em;color:var(--dim);font-weight:700}
.kpi-v{font-size:24px;font-weight:900;margin-top:4px;color:#fff}
.tension-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;margin-bottom:22px}
.tension-card{background:rgba(13,8,25,0.72);border:1px solid var(--border);border-radius:16px;padding:16px 18px}
.prog-track{height:10px;border-radius:999px;background:rgba(255,255,255,0.08);overflow:hidden;margin-top:10px}
.prog-fill{height:100%;width:100%;border-radius:999px;background:linear-gradient(90deg,var(--violet),var(--lilac),#F5D0FE);transform-origin:left center;transition:transform 620ms var(--ease-out-expo)}
.rivalry-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin-bottom:24px}
.rival-box{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;border-radius:14px;background:rgba(5,5,10,0.55);border:1px solid var(--border)}
.rival-box:hover{border-color:var(--border-bright)}
.m-list{display:flex;flex-direction:column;gap:10px}
.m-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:13px 16px;border-radius:14px;background:rgba(5,5,10,0.5);border:1px solid var(--border);transition:border-color .15s ease,transform .15s ease}
.m-row:hover{border-color:var(--border-bright);transform:translateX(3px)}
.res-win{color:#86EFAC;font-weight:800}
.res-loss{color:#FCA5A5;font-weight:800}
.res-draw{color:#FDE68A;font-weight:800}
`;

  const matchesHtml =
    player.recentMatches.length === 0
      ? '<p class="muted" style="margin:0;">No completed ranked matches recorded yet.</p>'
      : `<div class="m-list">${player.recentMatches
          .map((m) => {
            const cls =
              m.result === 'WIN'
                ? 'res-win'
                : m.result === 'LOSS'
                  ? 'res-loss'
                  : 'res-draw';
            return `<a class="m-row" href="/match/${encodeURIComponent(m.matchCode)}">
              <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
                <span class="${cls}">${m.result} ${escapeHtml(m.scoreLabel)}</span>
                <span style="color:#fff;font-weight:700;">vs @${escapeHtml(m.opponentName)}</span>
                <span class="muted" style="font-size:13px;">${escapeHtml(m.abilityName)}</span>
              </div>
              <div style="display:flex;align-items:center;gap:12px;">
                <span class="mono ${cls}">${formatSigned(m.eloDelta)} ELO</span>
                <span class="mono muted" style="font-size:12px;">#${escapeHtml(m.matchCode)}</span>
              </div>
            </a>`;
          })
          .join('')}</div>`;

  const nextTargetHtml = player.nextTarget
    ? `<a href="/player/${encodeURIComponent(player.nextTarget.profileId)}" style="display:block;color:inherit;">
        <div class="kpi-k">🎯 Next Ladder Target</div>
        <div style="font-size:18px;font-weight:900;color:#fff;margin-top:6px;">Target #${player.nextTarget.rankPosition}: @${escapeHtml(player.nextTarget.robloxUsername)}</div>
        <div style="font-size:13px;color:var(--lilac);margin-top:4px;">+${player.nextTarget.eloAhead} ELO ahead (${player.nextTarget.elo} ELO)</div>
      </a>`
    : `<div class="kpi-k">👑 Ladder Position</div>
       <div style="font-size:18px;font-weight:900;color:#FEF08A;margin-top:6px;">${player.rankPosition === 1 ? '#1 APEX — Holding the Throne' : 'Unranked Operator'}</div>
       <div class="muted" style="font-size:13px;margin-top:4px;">${player.rankPosition === 1 ? 'Every challenger is hunting your crown.' : 'Play ranked 1v1s to climb the standings.'}</div>`;

  const rivalryHtml =
    player.nemesis || player.favoriteTarget
      ? `<div class="rivalry-grid">
          ${
            player.nemesis
              ? `<a class="rival-box" href="/player/${encodeURIComponent(player.nemesis.opponentProfileId)}">
                  <div>
                    <div class="kpi-k" style="color:#FCA5A5;">💀 Biggest Nemesis</div>
                    <div style="font-size:16px;font-weight:800;color:#fff;margin-top:4px;">@${escapeHtml(player.nemesis.opponentName)}</div>
                  </div>
                  <div class="mono" style="font-size:15px;font-weight:800;color:#FCA5A5;">${player.nemesis.wins}W - ${player.nemesis.losses}L</div>
                </a>`
              : `<div class="rival-box"><div><div class="kpi-k">💀 Biggest Nemesis</div><div class="muted" style="font-size:13px;margin-top:4px;">Undefeated so far</div></div></div>`
          }
          ${
            player.favoriteTarget
              ? `<a class="rival-box" href="/player/${encodeURIComponent(player.favoriteTarget.opponentProfileId)}">
                  <div>
                    <div class="kpi-k" style="color:#86EFAC;">⚔️ Favorite Target</div>
                    <div style="font-size:16px;font-weight:800;color:#fff;margin-top:4px;">@${escapeHtml(player.favoriteTarget.opponentName)}</div>
                  </div>
                  <div class="mono" style="font-size:15px;font-weight:800;color:#86EFAC;">${player.favoriteTarget.wins}W - ${player.favoriteTarget.losses}L</div>
                </a>`
              : `<div class="rival-box"><div><div class="kpi-k">⚔️ Favorite Target</div><div class="muted" style="font-size:13px;margin-top:4px;">No wins logged yet</div></div></div>`
          }
        </div>`
      : '';

  const rbxLink = player.robloxUserId
    ? `<a class="btn btn-ghost" href="https://www.roblox.com/users/${encodeURIComponent(player.robloxUserId)}/profile" target="_blank" rel="noopener noreferrer">Roblox Profile ↗</a>`
    : '';
  const compareLink = `<a class="btn btn-ghost" href="/compare?a=${encodeURIComponent(player.robloxUserId ?? player.discordId)}">Compare vs…</a>`;
  const copyBtn = `<button type="button" id="copy-profile-btn" class="btn btn-ghost">Copy Link</button>`;

  const eloPointsRaw = (player.eloHistory ?? []).map((pt) => ({
    elo: pt.eloAfter,
    delta: pt.delta,
    label: pt.createdAt.toISOString().slice(0, 10),
    matchCode: pt.matchCode,
  }));
  const chartPoints =
    eloPointsRaw.length > 0
      ? eloPointsRaw
      : [{ elo: player.elo || 1000, delta: 0, label: 'Start', matchCode: null }];
  const chartJson = JSON.stringify(chartPoints).replaceAll('<', '\\u003c');

  const bodyHtml = `
<section class="glass-card card-3d ${auraClass}${player.rankNumber >= 9 ? ' energy-ring' : ''}" style="margin-bottom:22px;">
  <div class="prof-hero">
    <div class="prof-id">
      <div data-depth="2">${renderAvatar(player.robloxAvatarUrl, player.robloxUsername, 84)}</div>
      <div data-depth="1">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          ${player.rankPosition ? `<span class="pill" style="padding:3px 10px;font-size:11px;">#${player.rankPosition}</span>` : ''}
          <span class="${rankClass(player.rankName)}">${escapeHtml(player.rankName)}</span>
          <span class="pill pill-emerald" style="padding:3px 10px;font-size:11px;">VERIFIED</span>
          ${renderPrestigeBadges(player.badges)}
        </div>
        <h1 style="margin:8px 0 4px;font-size:32px;font-weight:900;">@${escapeHtml(player.robloxUsername)}</h1>
        <div class="muted" style="font-size:13px;">${escapeHtml(player.robloxDisplayName)}${player.robloxUserId ? ` • Roblox ID <span class="mono">${escapeHtml(player.robloxUserId)}</span>` : ''}</div>
      </div>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      ${compareLink}
      ${copyBtn}
      ${rbxLink}
      <a class="btn btn-primary" href="/leaderboard">Leaderboard</a>
    </div>
  </div>

  <div class="tension-grid">
    <div class="tension-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span class="kpi-k">⚡ Next-Rank Promotion</span>
        <span class="mono" style="font-size:12px;color:var(--lilac-soft);font-weight:700;">${player.progressPercent}%</span>
      </div>
      <div style="font-size:17px;font-weight:800;color:#fff;margin-top:6px;">${escapeHtml(player.promotionTension)}</div>
      <div class="prog-track"><div class="prog-fill" style="transform:scaleX(${(Math.max(4, Math.min(100, player.progressPercent)) / 100).toFixed(3)})"></div></div>
    </div>
    <div class="tension-card">${nextTargetHtml}</div>
  </div>

  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-k">Current Elo</div><div class="kpi-v" data-countup="${player.elo}">${player.elo}</div></div>
    <div class="kpi"><div class="kpi-k">Peak Elo</div><div class="kpi-v"><span data-countup="${player.peakElo}">${player.peakElo}</span> <span style="font-size:13px;color:var(--lilac);">${escapeHtml(player.peakRankName)}</span></div></div>
    <div class="kpi"><div class="kpi-k">1v1 Record</div><div class="kpi-v">${player.wins}W-${player.losses}L${player.draws > 0 ? `-${player.draws}D` : ''}</div></div>
    <div class="kpi"><div class="kpi-k">Win Rate</div><div class="kpi-v">${player.winRate}%</div></div>
    <div class="kpi"><div class="kpi-k">Win Streak</div><div class="kpi-v">${player.currentWinStreak >= 2 ? `🔥 ${player.currentWinStreak}` : player.currentWinStreak} <span style="font-size:12px;color:var(--muted);">/ Best ${player.bestWinStreak}</span></div></div>
    <div class="kpi"><div class="kpi-k">Kingslayer</div><div class="kpi-v">👑 ${player.kingslayerCount}</div></div>
  </div>

  <div style="background:rgba(5,5,10,0.56);border:1px solid var(--border);border-radius:16px;padding:16px 18px;margin-bottom:22px;">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
      <span class="kpi-k">📈 ELO Trajectory</span>
      <span id="elo-hover-readout" class="mono muted" style="font-size:12px;">${eloPointsRaw.length > 0 ? 'Hover a point to inspect match delta' : 'Baseline starting rating (1000 ELO)'}</span>
    </div>
    <canvas id="elo-chart" width="900" height="170" style="width:100%;height:170px;display:block;" data-points='${chartJson}'></canvas>
  </div>

  ${rivalryHtml}

  <h2 style="margin:0 0 14px;font-size:18px;">Recent Ranked Matches</h2>
  ${matchesHtml}
</section>`;

  const extraScript = `
(function(){
  var cp=document.getElementById('copy-profile-btn');
  if(cp){
    cp.addEventListener('click',function(ev){
      if(window.aalSparkBurst)window.aalSparkBurst(ev.clientX,ev.clientY);
      var url=window.location.href;
      if(navigator.clipboard&&navigator.clipboard.writeText){
        navigator.clipboard.writeText(url).then(function(){if(window.sngToast)window.sngToast('Profile link copied!');}).catch(function(){if(window.sngToast)window.sngToast(url);});
      }else if(window.sngToast){window.sngToast('Link: '+url);}
    });
  }
  var c=document.getElementById('elo-chart');
  var ro=document.getElementById('elo-hover-readout');
  if(!c||!c.getContext)return;
  try{
    var pts=JSON.parse(c.getAttribute('data-points')||'[]');
    if(!pts.length)return;
    var ctx=c.getContext('2d');
    var W=c.width,H=c.height,padL=48,padR=20,padT=18,padB=28;
    var minE=pts[0].elo,maxE=pts[0].elo;
    pts.forEach(function(p){if(p.elo<minE)minE=p.elo;if(p.elo>maxE)maxE=p.elo;});
    if(maxE===minE){minE-=25;maxE+=25;}else{minE-=15;maxE+=15;}
    var coords=pts.map(function(p,i){
      var x=pts.length===1?(padL+(W-padL-padR)/2):(padL+(i/(pts.length-1))*(W-padL-padR));
      var y=padT+(1-((p.elo-minE)/(maxE-minE)))*(H-padT-padB);
      return {x:x,y:y,p:p};
    });
    var progress=1;
    function draw(activeIdx){
      ctx.clearRect(0,0,W,H);
      ctx.strokeStyle='rgba(192,132,252,0.14)';ctx.lineWidth=1;
      for(var g=0;g<=2;g++){
        var gy=padT+(g/2)*(H-padT-padB);
        ctx.beginPath();ctx.moveTo(padL,gy);ctx.lineTo(W-padR,gy);ctx.stroke();
        var val=Math.round(maxE-(g/2)*(maxE-minE));
        ctx.fillStyle='#94A3B8';ctx.font='600 11px monospace';ctx.textAlign='right';ctx.fillText(String(val),padL-8,gy+4);
      }
      var visCount=Math.max(1,Math.ceil(coords.length*progress));
      if(coords.length>1&&visCount>1){
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL-4,0,(W-padL-padR+8)*progress,H);
        ctx.clip();
        var grad=ctx.createLinearGradient(0,padT,0,H-padB);
        grad.addColorStop(0,'rgba(124,58,237,0.34)');grad.addColorStop(1,'rgba(124,58,237,0.02)');
        ctx.beginPath();ctx.moveTo(coords[0].x,H-padB);
        coords.forEach(function(k){ctx.lineTo(k.x,k.y);});
        ctx.lineTo(coords[coords.length-1].x,H-padB);ctx.closePath();ctx.fillStyle=grad;ctx.fill();
        ctx.beginPath();ctx.strokeStyle='#C084FC';ctx.lineWidth=2.5;
        coords.forEach(function(k,idx){if(idx===0)ctx.moveTo(k.x,k.y);else ctx.lineTo(k.x,k.y);});
        ctx.stroke();
        ctx.restore();
      }
      coords.forEach(function(k,idx){
        if(idx>=visCount)return;
        ctx.beginPath();ctx.arc(k.x,k.y,idx===activeIdx?6:3.8,0,Math.PI*2);
        ctx.fillStyle=idx===activeIdx?'#FEF08A':(k.p.delta>=0?'#22C55E':'#EF4444');
        ctx.fill();ctx.strokeStyle='#05050A';ctx.lineWidth=1.5;ctx.stroke();
      });
    }
    var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(reduced||typeof IntersectionObserver==='undefined'){
      draw(-1);
    }else{
      progress=0.05;
      draw(-1);
      var io=new IntersectionObserver(function(es){
        if(!es[0].isIntersecting)return;
        io.disconnect();
        var t0=performance.now();
        function step(now){
          var p=Math.min(1,(now-t0)/600);
          progress=1-Math.pow(1-p,4);
          draw(-1);
          if(p<1)requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
      },{threshold:0.2});
      io.observe(c);
    }
    c.addEventListener('pointermove',function(ev){
      progress=1;
      var rect=c.getBoundingClientRect();
      var mx=((ev.clientX-rect.left)/Math.max(1,rect.width))*W;
      var best=0,bestD=1e9;
      coords.forEach(function(k,idx){var d=Math.abs(k.x-mx);if(d<bestD){bestD=d;best=idx;}});
      draw(best);
      var pt=coords[best].p;
      if(ro){
        var dTxt=pt.delta>=0?'+'+pt.delta:String(pt.delta);
        ro.textContent=pt.label+' • '+pt.elo+' ELO ('+dTxt+')'+(pt.matchCode?' • Match #'+pt.matchCode:'');
      }
    });
    c.addEventListener('pointerleave',function(){draw(-1);});
  }catch(e){}
})();
`;

  return buildPortalLayout({
    title: `@${player.robloxUsername} (${player.elo} Elo • ${player.rankName})`,
    description: `Ability Arena League (AAL) Operator @${player.robloxUsername} — ${player.elo} Elo (${player.rankName}), Peak ${player.peakElo}, ${player.wins}W-${player.losses}L (${player.winRate}% WR), Best Streak ${player.bestWinStreak}W.`,
    bodyHtml,
    extraStyles,
    extraScript,
  });
}

export function renderMatchPage(match: PortalMatchCard): RenderedPortalPage {
  const extraStyles = `
.vs-grid{display:grid;grid-template-columns:1fr auto 1fr;gap:18px;align-items:center;margin:24px 0}
.side-card{background:rgba(5,5,10,0.58);border:1px solid var(--border);border-radius:18px;padding:22px;text-align:center}
.side-win{border-color:rgba(34,197,94,0.55);box-shadow:0 0 32px rgba(34,197,94,0.14)}
.vs-score{font-size:36px;font-weight:900;text-align:center;color:#fff;padding:0 8px}
.rounds{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:20px}
.r-pill{background:rgba(124,58,237,0.1);border:1px solid var(--border);border-radius:12px;padding:12px;text-align:center;font-size:13px}
.op-avatar{border-radius:14px;border:2px solid var(--border-bright);object-fit:cover;background:rgba(124,58,237,0.18)}
.op-avatar-fallback{display:flex;align-items:center;justify-content:center}
@media (max-width:700px){
  .vs-grid{grid-template-columns:1fr}
  .rounds{grid-template-columns:1fr}
}
`;

  const modeLabel =
    match.matchMode === 'P2W_VS_P2W'
      ? 'P2W vs P2W'
      : match.matchMode === 'P2W_VS_F2P'
        ? 'P2W vs F2P'
        : 'F2P vs F2P';
  const scoreDisplay =
    match.pointsA !== null && match.pointsB !== null
      ? `${match.pointsA} — ${match.pointsB}`
      : 'LIVE';

  const renderSide = (
    side: PortalMatchCard['playerA'] | null,
    isWinner: boolean,
    slot: string,
  ) => {
    if (!side) {
      return `<div class="side-card"><div class="muted">${slot} • Awaiting Opponent</div></div>`;
    }
    const deltaColor =
      (side.eloDelta ?? 0) > 0
        ? '#86EFAC'
        : (side.eloDelta ?? 0) < 0
          ? '#FCA5A5'
          : '#E2E8F0';
    return `<div class="side-card card-3d${isWinner ? ' side-win energy-ring' : ''}">
      <div style="display:flex;justify-content:center;margin-bottom:10px;">${renderAvatar(side.robloxAvatarUrl, side.robloxUsername, 64)}</div>
      ${isWinner ? '<div style="margin-bottom:6px;"><span class="pill pill-emerald" style="padding:3px 10px;font-size:11px;">WINNER</span></div>' : ''}
      <a href="/player/${encodeURIComponent(side.discordId)}" style="font-size:20px;font-weight:900;color:#fff;">@${escapeHtml(side.robloxUsername)}</a>
      <div style="margin-top:8px;"><span class="${rankClass(side.rankName)}">${escapeHtml(side.rankName)}</span></div>
      <div class="mono" style="margin-top:12px;font-size:15px;">
        ${side.eloBefore} → <strong>${side.eloAfter ?? side.eloBefore}</strong>
        <span style="color:${deltaColor};font-weight:800;margin-left:6px;">(${formatSigned(side.eloDelta)})</span>
      </div>
      ${
        side.videoUrl
          ? `<div style="margin-top:14px;"><a class="btn btn-ghost" style="padding:8px 14px;font-size:12px;" href="${escapeHtml(side.videoUrl)}" target="_blank" rel="noopener noreferrer">🎬 Watch POV Clip ↗</a></div>`
          : ''
      }
    </div>`;
  };

  const formatRound = (num: number, r: PortalMatchCard['round1Result']) => {
    const label =
      r === 'A'
        ? `@${match.playerA.robloxUsername}`
        : r === 'B'
          ? `@${match.playerB?.robloxUsername ?? 'Player 2'}`
          : r === 'DRAW'
            ? 'Draw (0.5 - 0.5)'
            : 'Pending';
    return `<div class="r-pill"><div class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.1em;">Round ${num}</div><div style="font-weight:800;margin-top:4px;color:#fff;">${escapeHtml(label)}</div></div>`;
  };

  const abilityText =
    match.opponentAbilityName && match.opponentAbilityName !== match.abilityName
      ? `${match.abilityName} vs ${match.opponentAbilityName}`
      : match.abilityName;

  const bodyHtml = `
<section class="glass-card">
  <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
      <span class="pill">Match #${escapeHtml(match.matchCode)}</span>
      <span class="pill" style="background:rgba(255,255,255,0.06);border-color:var(--border);color:#E2E8F0;">${escapeHtml(modeLabel)}</span>
      <span class="pill ${match.status === 'COMPLETED' ? 'pill-emerald' : match.status === 'DISPUTED' || match.status === 'FORFEITED' ? 'pill-crimson' : 'pill-amber'}">${escapeHtml(match.status)}</span>
    </div>
    <span class="muted" style="font-size:13px;">Season ${match.seasonNumber} • ${escapeHtml(abilityText)}</span>
  </div>

  <div class="vs-grid">
    ${renderSide(match.playerA, match.winnerSide === 'A', 'Player 1')}
    <div class="vs-score">
      <div>${escapeHtml(scoreDisplay)}</div>
      <div class="muted" style="font-size:12px;font-weight:600;margin-top:4px;">3-ROUND 1V1</div>
    </div>
    ${renderSide(match.playerB, match.winnerSide === 'B', 'Player 2')}
  </div>

  <div class="rounds">
    ${formatRound(1, match.round1Result)}
    ${formatRound(2, match.round2Result)}
    ${formatRound(3, match.round3Result)}
  </div>

  <div style="margin-top:24px;text-align:center;">
    <a class="btn btn-ghost" href="/leaderboard">← Back to Live Leaderboard</a>
  </div>
</section>`;

  const isLiveMatch = match.status === 'IN_PROGRESS' || match.status === 'PENDING_CONFIRMATION';
  const ogDesc = `Match #${match.matchCode} (${modeLabel} • ${abilityText}): @${match.playerA.robloxUsername} vs @${match.playerB?.robloxUsername ?? 'TBD'} — Score ${scoreDisplay}.`;

  return buildPortalLayout({
    title: `Match #${match.matchCode} (${scoreDisplay})`,
    description: ogDesc,
    bodyHtml,
    extraStyles,
    liveMatches: isLiveMatch ? 1 : 0,
  });
}

export function renderPrivacyPage(): RenderedPortalPage {
  const extraStyles = `
.doc-card{max-width:820px;margin:0 auto}
.doc-card h1{margin:12px 0 8px;font-size:32px;font-weight:900}
.doc-card h2{margin:26px 0 8px;font-size:18px;color:var(--lilac-soft)}
.doc-card p,.doc-card li{color:var(--muted);line-height:1.7;font-size:14px}
.doc-card ul{padding-left:20px;margin:8px 0}
`;

  const bodyHtml = `
<article class="glass-card doc-card">
  <span class="pill">Last Updated: December 2026</span>
  <h1>Privacy Policy</h1>
  <p>Ability Arena League (AAL) operates an official Discord bot and web verification portal for competitive Ability Arena matchmaking. This policy explains clearly what data we collect, why we collect it, and how you control it.</p>

  <h2>1. Data We Collect &amp; Store</h2>
  <ul>
    <li><strong>Discord Account Identifier:</strong> Your Discord numeric User ID and guild membership role state needed to assign your Verified and competitive rank roles (<code class="mono">r1–r10</code>).</li>
    <li><strong>Roblox Public Identity (via OAuth 2.0):</strong> Your numeric Roblox User ID, Roblox username, display name, public avatar URL, and public account creation date (used strictly for our 30-day minimum account age gate).</li>
    <li><strong>Competitive League Records:</strong> Your Elo rating, match history, round outcomes, submitted YouTube/Medal.tv clip links, win streaks, and league moderation/sanction history (e.g., queue bans, pair locks, or anti-abuse flags).</li>
  </ul>

  <h2>2. Minimal OAuth Scopes &amp; Zero Credential Access</h2>
  <p>We request only the minimal Roblox OAuth 2.0 scopes: <code class="mono">openid</code> and <code class="mono">profile</code>. We <strong>never</strong> request, view, or store your Roblox password, email address, billing information, inventory, or browser session cookies. OAuth access and refresh tokens are used strictly to verify your identity once and are immediately revoked and discarded.</p>

  <h2>3. How Your Data Is Used</h2>
  <ul>
    <li>Enforcing strict 1:1 Discord ↔ Roblox account linking and preventing alt-account ban evasion.</li>
    <li>Computing Elo ratings, displaying public leaderboard/profile/match cards, and syncing Discord rank roles.</li>
    <li>Detecting win-trading, match manipulation, or spam/raid abuse to keep competition fair.</li>
  </ul>
  <p>We never sell, rent, or share user data with third-party advertisers.</p>

  <h2>4. Retention, Unlinking &amp; Deletion</h2>
  <p>You may disconnect your Roblox account at any time by running <code class="mono">/unlink</code> inside the Ability Arena League Discord server (subject to active match or sanction checks). To request full deletion of your profile records, open a support ticket via <code class="mono">/ticket-create</code> in Discord or contact a Server Founder.</p>
</article>`;

  return buildPortalLayout({
    title: 'Privacy Policy',
    description: 'Privacy Policy for Ability Arena League (AAL) Roblox OAuth 2.0 verification and competitive league services.',
    activePath: '/privacy',
    bodyHtml,
    extraStyles,
  });
}

export function renderTermsPage(): RenderedPortalPage {
  const extraStyles = `
.doc-card{max-width:820px;margin:0 auto}
.doc-card h1{margin:12px 0 8px;font-size:32px;font-weight:900}
.doc-card h2{margin:26px 0 8px;font-size:18px;color:var(--lilac-soft)}
.doc-card p,.doc-card li{color:var(--muted);line-height:1.7;font-size:14px}
.doc-card ul{padding-left:20px;margin:8px 0}
`;

  const bodyHtml = `
<article class="glass-card doc-card">
  <span class="pill">Last Updated: December 2026</span>
  <h1>Terms of Service</h1>
  <p>By linking your Roblox account and participating in Ability Arena League (AAL) ranked matchmaking, you agree to the following competitive integrity rules and service terms.</p>

  <h2>1. Eligibility &amp; 1:1 Account Linking</h2>
  <ul>
    <li>Each Discord account may be linked to <strong>only one</strong> Roblox account at a time (1:1 binding).</li>
    <li>Your Roblox account must be at least <strong>30 days old</strong> and not banned on Roblox to participate in ranked ladders.</li>
    <li>Using alt accounts to bypass queue bans, pair locks, or Elo penalties is strictly prohibited and may result in a permanent Roblox ID league blacklist.</li>
  </ul>

  <h2>2. Fair Play &amp; Competitive Integrity</h2>
  <ul>
    <li><strong>No Win-Trading or Boosting:</strong> Intentionally throwing matches, farming Elo against the same opponent, or manipulating match outcomes is prohibited.</li>
    <li><strong>Mandatory Video Proof:</strong> Ranked 1v1 matches require authentic YouTube or Medal.tv clip links. Reusing clips across matches or fabricating scores triggers automated review and sanctions.</li>
    <li><strong>Neutrality &amp; No Clan Jumping:</strong> Harassing opponents or calling outside clans/friends to target players after a match results in severe Elo penalties and queue bans.</li>
  </ul>

  <h2>3. Dispute Finality &amp; Moderation</h2>
  <p>Disputed matches, unconfirmed timeouts, and integrity flags are reviewed by neutral Ability Arena League staff (moderators cannot adjudicate matches they play in). Staff decisions regarding match voids, Elo reversals, queue bans, and blacklists are final, with appeals handled exclusively via official Discord tickets.</p>

  <h2>4. Account Linking Revocation &amp; Affiliation</h2>
  <p>You may revoke your link anytime with <code class="mono">/unlink</code> or through your Roblox account's Authorized Apps settings. Ability Arena League (AAL) is an independent community competitive league and is not affiliated with, endorsed by, or sponsored by Roblox Corporation or Discord Inc.</p>
</article>`;

  return buildPortalLayout({
    title: 'Terms of Service',
    description: 'Terms of Service and competitive fair-play rules for Ability Arena League (AAL).',
    activePath: '/terms',
    bodyHtml,
    extraStyles,
  });
}

export function renderNotFoundPage(title: string, message: string): RenderedPortalPage {
  return buildPortalLayout({
    title,
    description: message,
    accentMode: 'crimson',
    bodyHtml: `
<div style="max-width:520px;margin:40px auto;text-align:center;">
  <div class="glass-card">
    <span class="pill pill-crimson">404 • Not Found</span>
    <h1 style="margin:14px 0 8px;font-size:28px;font-weight:900;">${escapeHtml(title)}</h1>
    <p class="muted" style="margin:0 0 22px;font-size:14px;line-height:1.6;">${escapeHtml(message)}</p>
    <div style="display:flex;justify-content:center;gap:12px;flex-wrap:wrap;">
      <a class="btn btn-primary" href="/leaderboard">Browse Leaderboard</a>
      <a class="btn btn-ghost" href="/">Back to Portal</a>
    </div>
  </div>
</div>`,
  });
}
