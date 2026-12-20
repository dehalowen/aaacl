import { escapeHtml } from '../routes/roblox-oauth.routes.js';
import type {
  PortalCompareData,
  PortalMatchesFeed,
  PortalMetaIntel,
  PortalRanksOverview,
} from './portal.data.js';
import { buildPortalLayout, type RenderedPortalPage } from './sng-theme.js';

function formatSigned(n: number | null): string {
  if (n === null) return '0';
  return n >= 0 ? `+${n}` : `${n}`;
}

function rankClass(rankName: string): string {
  const m = /^r(\d+)/i.exec(rankName.trim());
  return m ? `rank-badge rank-r${m[1]}` : 'rank-badge';
}

export function renderMatchesPage(data: PortalMatchesFeed): RenderedPortalPage {
  const extraStyles = `
.mf-head{display:flex;align-items:flex-end;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:20px}
.mf-filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px}
.fpill{padding:7px 13px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;background:rgba(124,58,237,0.12);border:1px solid var(--border);color:var(--muted);transition:transform var(--ease-hover),background-color var(--ease-hover),border-color var(--ease-hover),color var(--ease-hover)}
.fpill:hover,.fpill.active{background:linear-gradient(135deg,rgba(124,58,237,0.4),rgba(147,51,234,0.28));border-color:var(--border-bright);color:#fff}
.mf-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;perspective:1000px}
.mf-card{background:rgba(10,8,20,0.82);border:1px solid var(--border);border-radius:16px;padding:18px;display:flex;flex-direction:column;justify-content:space-between;gap:12px;transition:transform 220ms var(--ease-out-expo),border-color var(--ease-hover)}
@media(hover:hover) and (pointer:fine){.mf-card:hover{transform:translate3d(0,-3px,0);border-color:var(--border-bright)}}
.mf-card.is-live{border-color:rgba(34,197,94,0.52);box-shadow:0 0 26px rgba(34,197,94,0.16)}
.mf-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.mf-vs{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;background:rgba(5,5,10,0.58);border:1px solid rgba(255,255,255,0.06)}
.live-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#22C55E;box-shadow:0 0 10px #22C55E;margin-right:6px}
.mf-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:18px}
.mf-stat{background:rgba(10,8,20,0.72);border:1px solid var(--border);border-radius:14px;padding:12px 14px;text-align:center}
.mf-stat .v{font-size:20px;font-weight:900;color:#fff}
.mf-stat .l{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.08em}
@media(max-width:640px){.mf-stats{grid-template-columns:repeat(2,1fr)}}
`;

  const cardsHtml =
    data.matches.length === 0
      ? `<div class="glass-card" style="text-align:center;padding:40px;">
          <span class="pill">Season ${data.season}</span>
          <h3 style="margin:12px 0 6px;">No Ranked Matches Logged Yet</h3>
          <p class="muted" style="margin:0;font-size:14px;">Run <code class="mono">/verify</code> in Discord and queue in <code class="mono">#1vs1-search</code> to light up the Live Broadcast Center.</p>
        </div>`
      : `<div class="mf-grid" id="mf-grid">
          ${data.matches
            .map((m) => {
              const isLive =
                m.status === 'IN_PROGRESS' || m.status === 'PENDING_CONFIRMATION';
              const isDisputed =
                m.status === 'DISPUTED' || m.status === 'UNDER_REVIEW';
              const statusBadge = isLive
                ? `<span class="pill pill-emerald" style="padding:3px 10px;font-size:11px;display:inline-flex;align-items:center;gap:6px;"><span class="live-radar"></span>LIVE</span>`
                : isDisputed
                  ? `<span class="pill pill-crimson" style="padding:3px 10px;font-size:11px;">DISPUTED</span>`
                  : `<span class="pill" style="padding:3px 10px;font-size:11px;">${escapeHtml(m.status)}</span>`;
              const modeLabel =
                m.matchMode === 'P2W_VS_P2W'
                  ? 'P2W vs P2W'
                  : m.matchMode === 'P2W_VS_F2P'
                    ? 'P2W vs F2P'
                    : 'F2P vs F2P';
              const abilityLabel =
                m.opponentAbilityName && m.opponentAbilityName !== m.abilityName
                  ? `${m.abilityName} vs ${m.opponentAbilityName}`
                  : m.abilityName;

              return `<div class="mf-card card-3d${isLive ? ' is-live energy-ring' : ''}" data-status="${escapeHtml(m.status)}" data-clip="${m.clipUrl ? '1' : '0'}">
                <div>
                  <div class="mf-top">
                    ${statusBadge}
                    <span class="mono muted" style="font-size:11px;">#${escapeHtml(m.matchCode)}</span>
                  </div>
                  <div class="muted" style="font-size:12px;margin:10px 0 8px;">${escapeHtml(modeLabel)} • <strong style="color:var(--lilac-soft);">${escapeHtml(abilityLabel)}</strong></div>
                  <div class="mf-vs">
                    <div style="min-width:0;">
                      <a href="/player/${encodeURIComponent(m.playerAId)}" style="font-weight:800;color:#fff;">@${escapeHtml(m.playerAName)}</a>
                      ${m.eloDeltaA !== null ? `<div class="mono" style="font-size:11px;color:${m.eloDeltaA >= 0 ? '#86EFAC' : '#FCA5A5'};">${formatSigned(m.eloDeltaA)} ELO</div>` : ''}
                    </div>
                    <div class="mono" style="font-weight:900;font-size:16px;color:#fff;white-space:nowrap;">${escapeHtml(m.scoreLabel)}</div>
                    <div style="text-align:right;min-width:0;">
                      ${m.playerBName && m.playerBId ? `<a href="/player/${encodeURIComponent(m.playerBId)}" style="font-weight:800;color:#fff;">@${escapeHtml(m.playerBName)}</a>` : '<span class="muted">TBD</span>'}
                      ${m.eloDeltaB !== null ? `<div class="mono" style="font-size:11px;color:${m.eloDeltaB >= 0 ? '#86EFAC' : '#FCA5A5'};">${formatSigned(m.eloDeltaB)} ELO</div>` : ''}
                    </div>
                  </div>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <a class="btn btn-ghost" style="padding:8px 12px;font-size:12px;flex:1;" href="/match/${encodeURIComponent(m.matchCode)}">Match Overlay</a>
                  ${m.clipUrl ? `<a class="btn btn-primary" style="padding:8px 12px;font-size:12px;" href="${escapeHtml(m.clipUrl)}" target="_blank" rel="noopener noreferrer">🎬 ${escapeHtml(m.clipHost ?? 'Clip')} ↗</a>` : ''}
                </div>
              </div>`;
            })
            .join('')}
        </div>`;

  const bodyHtml = `
<section class="glass-card">
  <div class="mf-head">
    <div>
      <span class="pill">📡 Live Broadcast Center</span>
      <h1 style="margin:12px 0 4px;font-size:28px;font-weight:900;">Match Center &amp; Hall of Clips</h1>
      <p class="muted" style="margin:0;font-size:14px;">Track live 1v1 bouts, completed ranked overlays, and verified Medal.tv / YouTube clips.</p>
    </div>
    <a class="btn btn-primary" href="/compare">Compare Operators</a>
  </div>
  <div class="mf-stats">
    <div class="mf-stat"><div class="v" style="color:#86EFAC;">${data.liveCount}</div><div class="l">Live Now</div></div>
    <div class="mf-stat"><div class="v">${data.completedCount}</div><div class="l">Completed</div></div>
    <div class="mf-stat"><div class="v" style="color:#FCA5A5;">${data.disputedCount}</div><div class="l">Disputed</div></div>
    <div class="mf-stat"><div class="v" style="color:var(--lilac-soft);">${data.clipCount}</div><div class="l">Verified Clips</div></div>
  </div>
  <div class="mf-filters">
    <button type="button" class="fpill active" data-filter="all">All</button>
    <button type="button" class="fpill" data-filter="live">Live / In Progress</button>
    <button type="button" class="fpill" data-filter="completed">Completed</button>
    <button type="button" class="fpill" data-filter="disputed">Disputed</button>
    <button type="button" class="fpill" data-filter="clips">With Video Clips</button>
  </div>
  ${cardsHtml}
</section>`;

  const extraScript = `
(function(){
  var pills=document.querySelectorAll('.fpill[data-filter]');
  var cards=document.querySelectorAll('.mf-card');
  for(var i=0;i<pills.length;i++){
    pills[i].addEventListener('click',function(){
      for(var j=0;j<pills.length;j++)pills[j].classList.remove('active');
      this.classList.add('active');
      var f=this.getAttribute('data-filter');
      for(var k=0;k<cards.length;k++){
        var st=cards[k].getAttribute('data-status')||'';
        var cl=cards[k].getAttribute('data-clip')==='1';
        var show=true;
        if(f==='live')show=(st==='IN_PROGRESS'||st==='PENDING_CONFIRMATION');
        else if(f==='completed')show=(st==='COMPLETED');
        else if(f==='disputed')show=(st==='DISPUTED'||st==='UNDER_REVIEW');
        else if(f==='clips')show=cl;
        cards[k].style.display=show?'':'none';
      }
    });
  }
})();
`;

  return buildPortalLayout({
    title: 'Match Center & Clips',
    description: 'Live Ability Arena League (AAL) ranked 1v1 match center, active matches, and verified Medal.tv / YouTube clips.',
    activePath: '/matches',
    bodyHtml,
    extraStyles,
    extraScript,
    liveMatches: data.liveCount,
  });
}

export function renderMetaPage(data: PortalMetaIntel, initialQuery = ''): RenderedPortalPage {
  const extraStyles = `
.meta-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:18px 0 22px}
.meta-stat{background:rgba(10,8,20,0.72);border:1px solid var(--border);border-radius:14px;padding:14px 16px;text-align:center}
.meta-stat .v{font-size:22px;font-weight:900;color:#fff}
.meta-stat .l{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.08em}
.meta-controls{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:18px}
.meta-search{flex:1;min-width:220px;padding:10px 14px;border-radius:12px;background:rgba(5,5,10,0.72);border:1px solid var(--border);color:#fff;font-size:14px;outline:none}
.meta-search:focus{border-color:var(--border-bright)}
.fpill{padding:7px 13px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;background:rgba(124,58,237,0.12);border:1px solid var(--border);color:var(--muted);transition:transform var(--ease-hover),background-color var(--ease-hover),border-color var(--ease-hover),color var(--ease-hover)}
.fpill.active,.fpill:hover{background:linear-gradient(135deg,rgba(124,58,237,0.4),rgba(147,51,234,0.28));border-color:var(--border-bright);color:#fff}
.ab-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;perspective:1000px}
.ab-card{background:rgba(10,8,20,0.8);border:1px solid var(--border);border-radius:14px;padding:16px;transition:transform 220ms var(--ease-out-expo),border-color var(--ease-hover)}
@media(hover:hover) and (pointer:fine){.ab-card:hover{transform:translate3d(0,-3px,0);border-color:var(--border-bright)}}
.wr-bar{height:6px;border-radius:999px;background:rgba(255,255,255,0.08);overflow:hidden;margin:8px 0}
.wr-fill{height:100%;background:linear-gradient(90deg,var(--violet),var(--lilac))}
@media(max-width:640px){.meta-grid{grid-template-columns:1fr}}
`;

  const topPlayed = data.abilities.filter((a) => a.picks > 0).slice(0, 1);
  const topWR = data.abilities
    .filter((a) => a.wins + a.losses >= 2)
    .sort((a, b) => b.winRate - a.winRate)[0];

  const cardsHtml =
    data.abilities.length === 0
      ? `<div class="muted" style="text-align:center;padding:34px;">No abilities configured in the pool yet. Staff can seed them via <code class="mono">/staff-setup</code>.</div>`
      : `<div class="ab-grid">
          ${data.abilities
            .map(
              (ab) => `<div class="ab-card card-3d" data-name="${escapeHtml(ab.name.toLowerCase())}" data-tier="${escapeHtml(ab.tier)}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <strong style="font-size:16px;color:#fff;">${escapeHtml(ab.name)}</strong>
                  <span class="pill ${ab.tier === 'P2W' ? 'pill-amber' : ''}" style="padding:2px 9px;font-size:10px;">${escapeHtml(ab.tier)}</span>
                </div>
                <div class="wr-bar"><div class="wr-fill" style="width:${ab.picks > 0 ? ab.winRate : 0}%"></div></div>
                <div class="mono" style="font-size:12px;color:var(--muted);">
                  ${
                    ab.picks > 0
                      ? `${ab.picks} picks • ${ab.wins}W-${ab.losses}L • <strong style="color:#fff;">${ab.winRate}% WR</strong>`
                      : '0 matches logged yet — be the first specialist!'
                  }
                </div>
                ${
                  ab.topSpecialist
                    ? `<div style="margin-top:8px;font-size:12px;color:var(--lilac-soft);">Top Specialist: <a href="/player/${encodeURIComponent(ab.topSpecialist.id)}">@${escapeHtml(ab.topSpecialist.username)}</a> (${ab.topSpecialist.wins}W)</div>`
                    : ''
                }
              </div>`,
            )
            .join('')}
        </div>`;

  const bodyHtml = `
<section class="glass-card">
  <span class="pill">🧠 Ability Arena Meta Intel</span>
  <h1 style="margin:12px 0 4px;font-size:28px;font-weight:900;">Live Meta &amp; Specialist Pool</h1>
  <p class="muted" style="margin:0;font-size:14px;">Season ${data.season} pick rates, win rates, F2P vs P2W split, and top ability specialists.</p>
  <div class="meta-grid">
    <div class="meta-stat"><div class="v">${data.f2pMatches} / ${data.p2wMatches}</div><div class="l">F2P vs P2W Split (${data.mixedMatches} Mixed)</div></div>
    <div class="meta-stat"><div class="v" style="color:var(--lilac-soft);">${escapeHtml(topPlayed[0]?.name ?? 'Open Meta')}</div><div class="l">Most Played Ability</div></div>
    <div class="meta-stat"><div class="v" style="color:#86EFAC;">${escapeHtml(topWR ? `${topWR.name} (${topWR.winRate}%)` : 'TBD')}</div><div class="l">Highest Win Rate</div></div>
  </div>
  <div class="meta-controls">
    <input id="meta-search" class="meta-search" type="search" value="${escapeHtml(initialQuery)}" placeholder="Search ability pool..." />
    <button type="button" class="fpill active" data-tier="ALL">All</button>
    <button type="button" class="fpill" data-tier="F2P">F2P</button>
    <button type="button" class="fpill" data-tier="P2W">P2W</button>
  </div>
  ${cardsHtml}
</section>`;

  const extraScript = `
(function(){
  var q=document.getElementById('meta-search');
  var pills=document.querySelectorAll('.fpill[data-tier]');
  var cards=document.querySelectorAll('.ab-card');
  var tier='ALL';
  function apply(){
    var term=(q?q.value:'').trim().toLowerCase();
    for(var i=0;i<cards.length;i++){
      var nm=cards[i].getAttribute('data-name')||'';
      var tr=cards[i].getAttribute('data-tier')||'';
      var ok=(tier==='ALL'||tr===tier)&&(!term||nm.indexOf(term)!==-1);
      cards[i].style.display=ok?'':'none';
    }
  }
  if(q)q.addEventListener('input',apply);
  for(var i=0;i<pills.length;i++){
    pills[i].addEventListener('click',function(){
      for(var j=0;j<pills.length;j++)pills[j].classList.remove('active');
      this.classList.add('active');
      tier=this.getAttribute('data-tier')||'ALL';
      apply();
    });
  }
  apply();
})();
`;

  return buildPortalLayout({
    title: 'Ability Meta Intel',
    description: 'Ability Arena League (AAL) Ability Arena meta intel, pick/win rates, F2P vs P2W pool, and top specialists.',
    activePath: '/meta',
    bodyHtml,
    extraStyles,
    extraScript,
  });
}

export function renderComparePage(data: PortalCompareData): RenderedPortalPage {
  const extraStyles = `
.cmp-pickers{display:grid;grid-template-columns:1fr auto 1fr;gap:14px;align-items:end;margin:18px 0 22px}
.cmp-select{width:100%;padding:11px 14px;border-radius:12px;background:rgba(5,5,10,0.8);border:1px solid var(--border);color:#fff;font-size:14px}
.cmp-stage{position:relative;perspective:1100px;transform-style:preserve-3d}
.cmp-grid{display:grid;grid-template-columns:1fr auto 1fr;gap:16px;align-items:stretch}
.vs-slash-divider{display:flex;align-items:center;justify-content:center;position:relative;width:44px}
.vs-slash-divider::before{content:"";position:absolute;top:6%;bottom:6%;width:2px;background:linear-gradient(180deg,transparent,#A855F7,#F3E8FF,#6D28D9,transparent);transform:rotate(12deg);box-shadow:0 0 18px rgba(168,85,247,0.8)}
.vs-slash-badge{position:relative;z-index:2;padding:6px 10px;border-radius:999px;background:#090612;border:1px solid rgba(192,132,252,0.55);color:#F3E8FF;font-size:11px;font-weight:900;letter-spacing:.12em;box-shadow:0 0 20px rgba(124,58,237,0.45)}
.op-box{background:rgba(10,8,20,0.82);border:1px solid var(--border);border-radius:16px;padding:20px;transition:transform 260ms var(--ease-out-expo),border-color var(--ease-hover)}
@media(hover:hover) and (pointer:fine){
  .op-box-a{transform:rotateY(6deg)}
  .op-box-b{transform:rotateY(-6deg)}
  .op-box-a:hover,.op-box-b:hover{transform:rotateY(0deg) translate3d(0,-4px,12px);border-color:var(--border-bright)}
}
.stat-row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.06);font-size:13px}
.sim-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:14px}
.sim-cell{background:rgba(5,5,10,0.65);border:1px solid var(--border);border-radius:12px;padding:12px;text-align:center}
.manual-inputs{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:14px}
.manual-inputs label{display:block;font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px}
.manual-inputs input{width:100%;padding:9px 12px;border-radius:10px;background:rgba(5,5,10,0.8);border:1px solid var(--border);color:#fff;font-size:14px}
.radar-wrap{display:flex;justify-content:center;align-items:center;margin:18px 0}
@media(max-width:740px){.cmp-pickers,.cmp-grid{grid-template-columns:1fr}.vs-slash-divider{width:100%;height:34px}.vs-slash-divider::before{width:60%;height:2px;top:auto;bottom:auto;transform:rotate(-4deg)}}
`;

  const optionsHtml = (selectedId?: string) =>
    data.options
      .map(
        (o) =>
          `<option value="${escapeHtml(o.id)}"${selectedId && (o.id === selectedId || o.discordId === selectedId) ? ' selected' : ''}>@${escapeHtml(o.username)} (${o.elo} ELO • ${escapeHtml(o.rankName)})</option>`,
      )
      .join('');

  const pA = data.playerA;
  const pB = data.playerB;

  const renderOpBox = (
    p: PortalCompareData['playerA'],
    label: string,
    sideCls: 'op-box-a' | 'op-box-b',
  ) =>
    p
      ? `<div class="op-box card-3d ${sideCls}">
          <div class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.1em;">${label}</div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin:8px 0 12px;" data-depth="1">
            <a href="/player/${encodeURIComponent(p.robloxUserId ?? p.discordId)}" style="font-size:20px;font-weight:900;color:#fff;">@${escapeHtml(p.robloxUsername)}</a>
            <span class="${rankClass(p.rankName)}">${escapeHtml(p.rankName)}</span>
          </div>
          <div class="stat-row"><span class="muted">Elo Rating</span><strong class="mono">${p.elo}</strong></div>
          <div class="stat-row"><span class="muted">Peak Elo</span><strong class="mono">${p.peakElo}</strong></div>
          <div class="stat-row"><span class="muted">Record</span><strong class="mono">${p.wins}W-${p.losses}L-${p.draws}D</strong></div>
          <div class="stat-row"><span class="muted">Win Rate</span><strong class="mono">${p.winRate}%</strong></div>
          <div class="stat-row"><span class="muted">Current / Best Streak</span><strong class="mono">${p.currentWinStreak}W / ${p.bestWinStreak}W</strong></div>
        </div>`
      : `<div class="op-box card-3d ${sideCls}" style="text-align:center;color:var(--muted);padding:34px;">Select an operator above (or use the manual ELO simulator below).</div>`;

  const simSeedA = pA?.elo ?? 1000;
  const simSeedB = pB?.elo ?? 1000;
  const simMatchesA = pA?.rankedMatchesPlayed ?? 10;
  const simMatchesB = pB?.rankedMatchesPlayed ?? 10;

  const radarPayload = JSON.stringify({
    labelA: pA?.robloxUsername ?? 'Operator A',
    labelB: pB?.robloxUsername ?? 'Operator B',
    statsA: pA
      ? [
          Math.min(100, Math.round((pA.elo / 2000) * 100)),
          pA.winRate,
          Math.min(100, pA.bestWinStreak * 12),
          Math.min(100, Math.round((pA.peakElo / 2000) * 100)),
          Math.min(100, pA.rankedMatchesPlayed * 4),
        ]
      : [50, 50, 20, 50, 20],
    statsB: pB
      ? [
          Math.min(100, Math.round((pB.elo / 2000) * 100)),
          pB.winRate,
          Math.min(100, pB.bestWinStreak * 12),
          Math.min(100, Math.round((pB.peakElo / 2000) * 100)),
          Math.min(100, pB.rankedMatchesPlayed * 4),
        ]
      : [50, 50, 20, 50, 20],
  }).replaceAll('<', '\\u003c');

  const bodyHtml = `
<section class="glass-card">
  <span class="pill">⚖️ Tale of the Tape</span>
  <h1 style="margin:12px 0 4px;font-size:28px;font-weight:900;">1v1 Operator Compare &amp; ELO Simulator</h1>
  <p class="muted" style="margin:0;font-size:14px;">Compare two verified operators side-by-side and simulate exact 3-round ELO outcomes using the live league formula.</p>

  <form method="GET" action="/compare" class="cmp-pickers">
    <div>
      <label class="muted" for="sel-a" style="font-size:11px;text-transform:uppercase;letter-spacing:.08em;display:block;margin-bottom:6px;">Operator A</label>
      <select id="sel-a" name="a" class="cmp-select">${optionsHtml(pA?.robloxUserId ?? pA?.discordId)}</select>
    </div>
    <button type="submit" class="btn btn-primary" style="padding:11px 20px;">Compare VS</button>
    <div>
      <label class="muted" for="sel-b" style="font-size:11px;text-transform:uppercase;letter-spacing:.08em;display:block;margin-bottom:6px;">Operator B</label>
      <select id="sel-b" name="b" class="cmp-select">${optionsHtml(pB?.robloxUserId ?? pB?.discordId)}</select>
    </div>
  </form>

  <div class="cmp-stage">
    <div class="cmp-grid">
      ${renderOpBox(pA, 'Operator A', 'op-box-a')}
      <div class="vs-slash-divider" aria-hidden="true"><span class="vs-slash-badge">VS</span></div>
      ${renderOpBox(pB, 'Operator B', 'op-box-b')}
    </div>
  </div>

  ${
    pA && pB
      ? `<div style="text-align:center;margin-top:16px;padding:12px 16px;border-radius:12px;background:rgba(124,58,237,0.14);border:1px solid var(--border);">
          <span class="muted" style="font-size:12px;text-transform:uppercase;letter-spacing:.08em;">Direct Head-to-Head</span>
          <div class="mono" style="font-size:20px;font-weight:900;color:#fff;margin-top:4px;">${data.headToHead.winsA}W — ${data.headToHead.draws}D — ${data.headToHead.winsB}W (${data.headToHead.matches} Match${data.headToHead.matches === 1 ? '' : 'es'})</div>
        </div>
        <div class="radar-wrap"><canvas id="cmp-radar" width="320" height="270" data-radar='${radarPayload}'></canvas></div>`
      : ''
  }

  <div style="margin-top:26px;padding-top:22px;border-top:1px solid var(--border);">
    <span class="pill">⚡ Live ELO Outcome Simulator</span>
    <p class="muted" style="margin:8px 0 0;font-size:13px;">Adjust ratings below to simulate exact 3-round stakes (AAL League Scale K=20 with 24h same-opponent decay).</p>
    <div class="manual-inputs">
      <div><label for="sim-elo-a">Player A ELO</label><input id="sim-elo-a" type="number" min="0" max="99999" value="${simSeedA}" /></div>
      <div><label for="sim-elo-b">Player B ELO</label><input id="sim-elo-b" type="number" min="0" max="99999" value="${simSeedB}" /></div>
      <div><label for="sim-mp-a">A Matches Played</label><input id="sim-mp-a" type="number" min="0" max="999" value="${simMatchesA}" /></div>
      <div><label for="sim-mp-b">B Matches Played</label><input id="sim-mp-b" type="number" min="0" max="999" value="${simMatchesB}" /></div>
      <div>
        <label for="sim-prior">Prior Matches (24h)</label>
        <select id="sim-prior">
          <option value="0" selected>0–1 matches (100%)</option>
          <option value="2">2 matches (50%)</option>
          <option value="3">3 matches (25%)</option>
          <option value="4">4+ matches (0%)</option>
        </select>
      </div>
    </div>
    <div class="sim-grid" id="sim-grid"></div>
  </div>
</section>`;

  const extraScript = `
(function(){
  var rc=document.getElementById('cmp-radar');
  if(rc&&rc.getContext){
    try{
      var payload=JSON.parse(rc.getAttribute('data-radar')||'{}');
      var ctx=rc.getContext('2d');
      var cx=160,cy=138,rad=92;
      var labels=['ELO','Win%','Streak','Peak','Exp'];
      function drawRadar(scale){
        ctx.clearRect(0,0,rc.width,rc.height);
        ctx.strokeStyle='rgba(192,132,252,0.18)';ctx.lineWidth=1;
        for(var ring=1;ring<=4;ring++){
          ctx.beginPath();
          for(var i=0;i<5;i++){
            var a=(-Math.PI/2)+(i*Math.PI*2/5);
            var x=cx+Math.cos(a)*rad*(ring/4),y=cy+Math.sin(a)*rad*(ring/4);
            if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
          }
          ctx.closePath();ctx.stroke();
        }
        ctx.fillStyle='#CBD5E1';ctx.font='700 11px sans-serif';ctx.textAlign='center';
        for(var i=0;i<5;i++){
          var a=(-Math.PI/2)+(i*Math.PI*2/5);
          ctx.fillText(labels[i],cx+Math.cos(a)*(rad+18),cy+Math.sin(a)*(rad+18)+4);
        }
        function poly(vals,stroke,fill){
          ctx.beginPath();
          for(var i=0;i<5;i++){
            var a=(-Math.PI/2)+(i*Math.PI*2/5);
            var v=Math.max(0.08,Math.min(1,((vals[i]||0)/100)*scale));
            var x=cx+Math.cos(a)*rad*v,y=cy+Math.sin(a)*rad*v;
            if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
          }
          ctx.closePath();ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=stroke;ctx.lineWidth=2;ctx.stroke();
        }
        poly(payload.statsA,'#C084FC','rgba(192,132,252,0.22)');
        poly(payload.statsB,'#22C55E','rgba(34,197,94,0.18)');
      }
      var reducedR=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if(reducedR||typeof IntersectionObserver==='undefined'){
        drawRadar(1);
      }else{
        drawRadar(0.08);
        var ioR=new IntersectionObserver(function(es){
          if(!es[0].isIntersecting)return;
          ioR.disconnect();
          var t0=performance.now();
          function stepR(now){
            var p=Math.min(1,(now-t0)/600);
            drawRadar(1-Math.pow(1-p,4));
            if(p<1)requestAnimationFrame(stepR);
          }
          requestAnimationFrame(stepR);
        },{threshold:0.2});
        ioR.observe(rc);
      }
    }catch(e){}
  }

  var eA=document.getElementById('sim-elo-a');
  var eB=document.getElementById('sim-elo-b');
  var mA=document.getElementById('sim-mp-a');
  var mB=document.getElementById('sim-mp-b');
  var pEl=document.getElementById('sim-prior');
  var grid=document.getElementById('sim-grid');
  function parseElo(el){
    var raw=el?el.value.trim():'';
    if(raw==='')return 1000;
    var n=Number(raw);
    if(!Number.isFinite(n))return 1000;
    return Math.max(0,Math.min(99999,Math.round(n)));
  }
  function sameOppMult(prior){
    if(prior<2)return 1.0;
    if(prior===2)return 0.5;
    if(prior===3)return 0.25;
    return 0;
  }
  function calc(){
    if(!eA||!eB||!grid)return;
    var a=parseElo(eA),b=parseElo(eB);
    var mpA=Math.max(0,Math.floor(Number(mA&&mA.value)||0));
    var mpB=Math.max(0,Math.floor(Number(mB&&mB.value)||0));
    var prior=Math.max(0,Math.floor(Number(pEl&&pEl.value)||0));
    var mult24=sameOppMult(prior);
    var K=20;
    var expA=1/(1+Math.pow(10,(b-a)/400));
    var expB=1-expA;
    var outs=[
      {l:'3 - 0 Win',pA:3,pB:0},
      {l:'2 - 1 Win',pA:2,pB:1},
      {l:'1.5 - 1.5 Draw',pA:1.5,pB:1.5},
      {l:'1 - 2 Loss',pA:1,pB:2},
      {l:'0 - 3 Loss',pA:0,pB:3}
    ];
    while(grid.firstChild)grid.removeChild(grid.firstChild);
    outs.forEach(function(o){
      var dA=0,dB=0;
      if(mult24>0){
        if(o.pA===o.pB){
          dA=Math.round(K*(0.5-expA)*mult24);
          dB=-dA;
        }else{
          var aWon=o.pA>o.pB;
          var m=0.5+Math.abs(o.pA-o.pB)/6;
          var expW=aWon?expA:expB;
          var dw=Math.max(1,Math.round(K*(1-expW)*m*mult24));
          dA=aWon?dw:-dw;
          dB=-dA;
        }
      }
      var cell=document.createElement('div');cell.className='sim-cell';
      var t=document.createElement('div');t.style.fontSize='11px';t.style.color='var(--muted)';t.textContent=o.l+(mpA<10||mpB<10?' (K=20)':'');
      var vA=document.createElement('div');vA.className='mono';vA.style.fontWeight='900';vA.style.marginTop='4px';vA.style.color=dA>=0?'#86EFAC':'#FCA5A5';vA.textContent='A: '+(dA>=0?'+'+dA:dA);
      var vB=document.createElement('div');vB.className='mono';vB.style.fontSize='12px';vB.style.color=dB>=0?'#86EFAC':'#FCA5A5';vB.textContent='B: '+(dB>=0?'+'+dB:dB);
      cell.appendChild(t);cell.appendChild(vA);cell.appendChild(vB);grid.appendChild(cell);
    });
  }
  [eA,eB,mA,mB,pEl].forEach(function(el){if(el){el.addEventListener('input',calc);el.addEventListener('change',calc);}});
  calc();
})();
`;

  return buildPortalLayout({
    title: 'Compare & ELO Simulator',
    description: 'Ability Arena League (AAL) 1v1 Head-to-Head operator comparison, radar stats, and live ELO outcome simulator.',
    activePath: '/compare',
    bodyHtml,
    extraStyles,
    extraScript,
  });
}

export function renderRanksPage(data: PortalRanksOverview): RenderedPortalPage {
  const extraStyles = `
.pyramid{display:flex;flex-direction:column;gap:10px;margin:20px 0 26px;perspective:1000px;transform-style:preserve-3d}
.tier-row{display:grid;grid-template-columns:120px 1fr 120px;align-items:center;gap:14px;padding:12px 16px;border-radius:14px;background:rgba(10,8,20,0.8);border:1px solid var(--border);transition:transform 220ms var(--ease-out-expo),border-color var(--ease-hover)}
@media(hover:hover) and (pointer:fine){.tier-row:hover{transform:translate3d(0,-2px,10px);border-color:var(--border-bright)}}
.tier-row.t-hi{border-color:rgba(250,204,21,0.52);box-shadow:0 0 26px rgba(250,204,21,0.16)}
.tier-row.t-max{border-color:rgba(253,224,71,0.85);background:linear-gradient(135deg,rgba(250,204,21,0.14),rgba(168,85,247,0.2),rgba(10,8,20,0.88));box-shadow:0 0 38px rgba(250,204,21,0.24),0 0 28px rgba(192,132,252,0.4)}
.tier-row.t-mid{border-color:rgba(192,132,252,0.4)}
.tier-bar{height:10px;border-radius:999px;background:rgba(255,255,255,0.08);overflow:hidden}
.tier-fill{height:100%;background:linear-gradient(90deg,var(--violet),var(--lilac))}
.calc-inputs{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-top:14px}
.calc-inputs label{display:block;font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px}
.calc-inputs input,.calc-inputs select{width:100%;padding:9px 12px;border-radius:10px;background:rgba(5,5,10,0.82);border:1px solid var(--border);color:#fff;font-size:14px}
.calc-out{margin-top:14px;padding:14px 18px;border-radius:12px;background:rgba(124,58,237,0.16);border:1px solid var(--border-bright);text-align:center;font-size:18px;font-weight:900}
@media(max-width:640px){.tier-row{grid-template-columns:1fr;gap:8px}}
`;

  const pyramidRows = data.tiers
    .slice()
    .reverse()
    .map((t) => {
      const range = t.maxElo === null ? `${t.minElo}+ ELO` : `${t.minElo} – ${t.maxElo} ELO`;
      const rowCls = t.rankNumber >= 10 ? ' t-hi energy-ring' : t.rankNumber >= 7 ? ' t-mid' : '';
      return `<div class="tier-row card-3d${rowCls}">
        <div><span class="${rankClass(t.name)}">${escapeHtml(t.name)}</span></div>
        <div>
          <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:6px;">
            <span class="mono" style="color:#fff;font-weight:700;">${escapeHtml(range)}</span>
            <span class="muted">${t.sharePercent}% of ladder</span>
          </div>
          <div class="tier-bar"><div class="tier-fill" style="width:${Math.max(t.playerCount > 0 ? 4 : 0, t.sharePercent)}%"></div></div>
        </div>
        <div class="mono" style="text-align:right;font-weight:800;color:var(--lilac-soft);">${t.playerCount} operator${t.playerCount === 1 ? '' : 's'}</div>
      </div>`;
    })
    .join('');

  const maxCount = data.maxPlayerCount ?? 0;
  const maxPct = data.maxSharePercent ?? 0;
  const maxApexRow = `<div class="tier-row card-3d t-max energy-ring">
    <div><span class="rank-badge" style="border-color:rgba(253,224,71,0.8);color:#FEF08A;background:linear-gradient(135deg,rgba(250,204,21,0.26),rgba(168,85,247,0.34));">👑 MAX Lv.1+</span></div>
    <div>
      <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:6px;">
        <span class="mono" style="color:#FEF08A;font-weight:800;">2200+ ELO • Uncapped (+1 Lv every 100 ELO)</span>
        <span class="muted">${maxPct}% of ladder</span>
      </div>
      <div class="tier-bar"><div class="tier-fill" style="width:${Math.max(maxCount > 0 ? 4 : 0, maxPct)}%;background:linear-gradient(90deg,#FACC15,#C084FC,#A855F7)"></div></div>
    </div>
    <div class="mono" style="text-align:right;font-weight:800;color:#FEF08A;">${maxCount} operator${maxCount === 1 ? '' : 's'}</div>
  </div>`;

  const bodyHtml = `
<section class="glass-card">
  <span class="pill">🏔️ Competitive Tier Pyramid</span>
  <h1 style="margin:12px 0 4px;font-size:28px;font-weight:900;">Ability Arena League Ranks (r1 → r10 → MAX Lv.N)</h1>
  <p class="muted" style="margin:0;font-size:14px;">Season ${data.season} live distribution across ${data.totalVerified} verified operator(s). Starting rating: 1000 (r1). Reaching r10 requires 105 equal-ELO 3-0 wins.</p>
  <div class="pyramid">${maxApexRow}${pyramidRows}</div>
  <div style="padding-top:20px;border-top:1px solid var(--border);">
    <span class="pill">🧮 Standalone ELO Calculator</span>
    <div class="calc-inputs">
      <div><label for="rc-a">Your ELO</label><input id="rc-a" type="number" min="0" max="99999" value="1000" /></div>
      <div><label for="rc-b">Opponent ELO</label><input id="rc-b" type="number" min="0" max="99999" value="1000" /></div>
      <div>
        <label for="rc-score">Match Score</label>
        <select id="rc-score">
          <option value="3-0" selected>3 - 0 Win (+10 equal)</option>
          <option value="2-1">2 - 1 Win (+7 equal)</option>
          <option value="1.5-1.5">1.5 - 1.5 Draw (0 equal)</option>
          <option value="1-2">1 - 2 Loss (-7 equal)</option>
          <option value="0-3">0 - 3 Loss (-10 equal)</option>
        </select>
      </div>
      <div>
        <label for="rc-prior">Prior Matches (24h)</label>
        <select id="rc-prior">
          <option value="0" selected>0–1 matches (100%)</option>
          <option value="2">2 matches (50%)</option>
          <option value="3">3 matches (25%)</option>
          <option value="4">4+ matches (0%)</option>
        </select>
      </div>
      <div>
        <label for="rc-k">K-Factor</label>
        <select id="rc-k">
          <option value="20" selected>AAL League Scale (K=20)</option>
        </select>
      </div>
    </div>
    <div class="calc-out mono" id="rc-out">Estimated change: +10 ELO → 1010 ELO</div>
  </div>
</section>`;

  const extraScript = `
(function(){
  var a=document.getElementById('rc-a'),b=document.getElementById('rc-b'),s=document.getElementById('rc-score'),pEl=document.getElementById('rc-prior'),k=document.getElementById('rc-k'),out=document.getElementById('rc-out');
  function parseElo(el){
    var raw=el?el.value.trim():'';
    if(raw==='')return 1000;
    var n=Number(raw);
    if(!Number.isFinite(n))return 1000;
    return Math.max(0,Math.min(99999,Math.round(n)));
  }
  function sameOppMult(prior){
    if(prior<2)return 1.0;
    if(prior===2)return 0.5;
    if(prior===3)return 0.25;
    return 0;
  }
  function upd(){
    if(!a||!b||!s||!k||!out)return;
    var ea=parseElo(a),eb=parseElo(b),kf=Number(k.value)||20;
    var prior=Math.max(0,Math.floor(Number(pEl&&pEl.value)||0));
    var mult24=sameOppMult(prior);
    var exp=1/(1+Math.pow(10,(eb-ea)/400));
    var map={'3-0':[3,0],'2-1':[2,1],'1.5-1.5':[1.5,1.5],'1-2':[1,2],'0-3':[0,3]};
    var pair=map[s.value]||[1.5,1.5];
    var delta=0;
    if(mult24>0){
      if(pair[0]===pair[1]){delta=Math.round(kf*(0.5-exp)*mult24);}
      else{
        var won=pair[0]>pair[1];
        var m=0.5+Math.abs(pair[0]-pair[1])/6;
        var expW=won?exp:(1-exp);
        var dw=Math.max(1,Math.round(kf*(1-expW)*m*mult24));
        delta=won?dw:-dw;
      }
    }
    var after=Math.max(0,ea+delta);
    out.style.color=delta>=0?'#86EFAC':'#FCA5A5';
    out.textContent='Estimated change: '+(delta>=0?'+'+delta:delta)+' ELO  →  '+after+' ELO';
  }
  [a,b,s,pEl,k].forEach(function(el){if(el)el.addEventListener('input',upd);if(el)el.addEventListener('change',upd);});
  upd();
})();
`;

  return buildPortalLayout({
    title: 'Rank Pyramid (r1–r10)',
    description: 'Ability Arena League (AAL) competitive rank tiers r1 to r10, live distribution, and standalone ELO calculator.',
    activePath: '/ranks',
    bodyHtml,
    extraStyles,
    extraScript,
  });
}
