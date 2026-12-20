import { existsSync } from 'node:fs';
import path from 'node:path';
import { escapeHtml } from '../routes/roblox-oauth.routes.js';

/**
 * Modular Ability Arena League (AAL) Brand & Palette Configuration.
 *
 * Orbital-Ring & Starburst AAL geometric wordmark:
 *   - Heavy bold angular AAL with flat top-left slab spurs on A, A, L
 *   - Continuous ~12° diagonal razor slash slicing through A, A, and upper stem of L
 *   - Angled lower-right step cut on the foot of L
 *   - Tapered lavender (#EDE9FE / #F3E8FF) elliptical orbital ring split into back + front arcs
 *   - 2 circular satellite nodes in negative-space breaks along the orbit ring
 *   - 2 sharp 4-pointed cosmic sparkle stars (upper-left & lower-right)
 *
 * Drop `public/aal-logo.png` (or `assets/aal-logo.png`) into the repo anytime to auto-override everywhere.
 */
export const AAL_BRAND = {
  fullName: 'Ability Arena League',
  shortName: 'AAL',
  tagline: 'Competitive 1v1 & Team League for Ability Arena',
  colorPrimaryHex: '#7C3AED',
  colorPrimaryInt: 0x7c3aed,
  colorPlateStartHex: '#A855F7',
  colorPlateEndHex: '#6326F6',
  colorAccentHex: '#C084FC',
  colorOrbitHex: '#EDE9FE',
  colorBgVoidHex: '#05040A',
  colorBgDeepHex: '#0D0819',
  defaultDuelChannelId: '1579632052079296532',
} as const;

export function resolveCustomAalLogoPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'public', 'aal-logo.png'),
    path.resolve(process.cwd(), 'assets', 'aal-logo.png'),
    path.resolve(process.cwd(), 'public', 'aal-logo.webp'),
    path.resolve(process.cwd(), 'assets', 'aal-logo.webp'),
    path.resolve(process.cwd(), 'public', 'aal-logo.svg'),
    path.resolve(process.cwd(), 'assets', 'aal-logo.svg'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

/**
 * Pure geometric paths for the diagonal-slash AAL wordmark (viewBox 0 0 240 100).
 * Zero `<text>` dependency — renders sharply across every OS, browser, and DPI.
 */
const AAL_LETTER_PATHS = `
  <path d="M16 22 L44 14 L56 14 L80 86 L62 86 L56 67 L36 67 L30 86 L12 86 L32 28 L16 31 Z M40 53 L52 53 L46 33 Z" fill-rule="evenodd"/>
  <path d="M86 22 L114 14 L126 14 L150 86 L132 86 L126 67 L106 67 L100 86 L82 86 L102 28 L86 31 Z M110 53 L122 53 L116 33 Z" fill-rule="evenodd"/>
  <path d="M158 22 L182 14 L182 70 L226 70 L213 86 L164 86 L164 28 L158 30 Z"/>
`;

/** Sharp 4-pointed cosmic sparkle star path builder */
function fourPointStarPath(cx: number, cy: number, rOut: number, rIn: number): string {
  return `M${cx} ${cy - rOut} Q${cx + rIn * 0.4} ${cy - rIn * 0.4} ${cx + rOut} ${cy} Q${cx + rIn * 0.4} ${cy + rIn * 0.4} ${cx} ${cy + rOut} Q${cx - rIn * 0.4} ${cy + rIn * 0.4} ${cx - rOut} ${cy} Q${cx - rIn * 0.4} ${cy - rIn * 0.4} ${cx} ${cy - rOut} Z`;
}

/**
 * Renders the Orbital-Ring & Starburst AAL logo mark.
 * - `variant: 'lockup'` (default): crisp `#F8FAFC` sliced AAL + `#C084FC` back/front orbit + 2 satellites + 2 four-point stars.
 * - `variant: 'plate'`: obsidian `#05040A` sliced AAL on the `#A855F7 -> #6326F6` bevelled plate with back/front lavender orbit, 2 satellite dots & 2 four-point stars.
 */
export function renderAalLogoMark(
  size = 44,
  className = 'aal-emblem',
  variant: 'lockup' | 'plate' = 'lockup',
): string {
  if (resolveCustomAalLogoPath()) {
    return `<img class="${escapeHtml(className)}" src="/assets/aal-logo" width="${size}" height="${size}" alt="${escapeHtml(AAL_BRAND.fullName)}" style="border-radius:10px;object-fit:contain;" />`;
  }

  const uid = variant === 'plate' ? 'aalp' : 'aall';
  const starTopLeft = fourPointStarPath(26, 20, 10, 2.6);
  const starBotRight = fourPointStarPath(218, 86, 8.5, 2.2);

  if (variant === 'plate') {
    return `<svg class="${escapeHtml(className)} aal-plate" width="${size}" height="${Math.round(size * 0.68)}" viewBox="0 0 260 176" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeHtml(AAL_BRAND.fullName)}">
  <defs>
    <linearGradient id="${uid}-bg" x1="12" y1="8" x2="248" y2="168" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#A855F7"/>
      <stop offset="55%" stop-color="#6D28D9"/>
      <stop offset="100%" stop-color="#6326F6"/>
    </linearGradient>
    <clipPath id="${uid}-top"><polygon points="0,0 240,0 240,36 0,87"/></clipPath>
    <clipPath id="${uid}-bot"><polygon points="0,95 240,44 240,100 0,100"/></clipPath>
  </defs>
  <polygon points="22,10 242,10 252,20 252,152 236,166 18,166 8,156 8,24" fill="url(#${uid}-bg)"/>
  <!-- Back Orbital Ring Arc (behind AAL) -->
  <path class="aal-orbit-back" d="M28 112 C48 44, 186 24, 232 56" stroke="#EDE9FE" stroke-opacity="0.58" stroke-width="3.2" stroke-linecap="round"/>
  <!-- Sliced Angular AAL Wordmark -->
  <g transform="translate(10,38)" fill="#05040A">
    <g clip-path="url(#${uid}-top)" class="aal-half-top">${AAL_LETTER_PATHS}</g>
    <g clip-path="url(#${uid}-bot)" class="aal-half-bot">${AAL_LETTER_PATHS}</g>
  </g>
  <!-- 12-degree Diagonal Razor Slash Accent -->
  <line x1="12" y1="128" x2="248" y2="78" stroke="#F3E8FF" stroke-opacity="0.62" stroke-width="2.4"/>
  <!-- Front Orbital Ring Arc (wraps in front of AAL with negative-space breaks for 2 satellite dots) -->
  <path class="aal-orbit-front" d="M40 124 C96 154, 198 134, 224 84" stroke="#F3E8FF" stroke-width="4" stroke-linecap="round"/>
  <!-- 2 Circular Satellite Nodes -->
  <circle class="aal-sat aal-sat-1" cx="31" cy="119" r="5" fill="#F3E8FF"/>
  <circle class="aal-sat aal-sat-2" cx="231" cy="69" r="4.5" fill="#EDE9FE"/>
  <!-- 2 Sharp Four-Point Cosmic Sparkle Stars -->
  <path class="aal-star aal-star-1" d="${fourPointStarPath(34, 34, 12, 3)}" fill="#F3E8FF"/>
  <path class="aal-star aal-star-2" d="${fourPointStarPath(228, 134, 9.5, 2.5)}" fill="#F3E8FF"/>
</svg>`;
  }

  const width = Math.round(size * 2.15);
  return `<svg class="${escapeHtml(className)}" width="${width}" height="${size}" viewBox="0 0 248 110" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <clipPath id="${uid}-top"><polygon points="0,0 240,0 240,36 0,87"/></clipPath>
    <clipPath id="${uid}-bot"><polygon points="0,95 240,44 240,100 0,100"/></clipPath>
  </defs>
  <!-- Back Orbit Arc -->
  <path class="aal-orbit-back" d="M18 76 C44 14, 184 2, 232 32" stroke="#C084FC" stroke-opacity="0.52" stroke-width="2.8" stroke-linecap="round"/>
  <!-- Crisp White Sliced AAL -->
  <g transform="translate(4,6)" fill="#F8FAFC">
    <g clip-path="url(#${uid}-top)">${AAL_LETTER_PATHS}</g>
    <g clip-path="url(#${uid}-bot)">${AAL_LETTER_PATHS}</g>
  </g>
  <!-- Razor Slash Highlight -->
  <line x1="6" y1="96" x2="242" y2="45" stroke="#A855F7" stroke-width="3.2" stroke-linecap="round"/>
  <!-- Front Orbit Arc -->
  <path class="aal-orbit-front" d="M32 88 C94 112, 198 96, 224 52" stroke="#EDE9FE" stroke-width="3.2" stroke-linecap="round"/>
  <!-- 2 Satellite Nodes -->
  <circle class="aal-sat aal-sat-1" cx="22" cy="83" r="4.2" fill="#F3E8FF"/>
  <circle class="aal-sat aal-sat-2" cx="231" cy="41" r="3.8" fill="#C084FC"/>
  <!-- 2 Four-Point Stars -->
  <path class="aal-star aal-star-1" d="${starTopLeft}" fill="#F3E8FF"/>
  <path class="aal-star aal-star-2" d="${starBotRight}" fill="#EDE9FE"/>
</svg>`;
}

/**
 * True CSS 3D Floating Hero Stage (`perspective: 1200px`, `preserve-3d`)
 * pixel-matched to the user's uploaded white diagonal-slash AAL + tapered lavender orbital logo:
 *   - ZERO rectangular purple background plate — floats cleanly over the 3D WebGL2 black hole
 *   - Exact upright wide geometric A1, A2, L proportions measured directly from the source artwork
 *   - Bold tapered razor diagonal cut + sharp white swoosh blade (~ -12.7° axis)
 *   - 3-layer solid 3D bevel extrusion (Z = -10px shadow, -6px deep violet, -3px electric bevel, 0px pure white face)
 *   - True Z-separated tilted lavender ellipse: back arc (Z = -14px) & tapered front arc (Z = +16px)
 *   - 2 3D specular-lit spherical satellite orbs & 2 curved 4-point cosmic sparkle stars
 *   - Animated razor specular glint clipped along the exact slash axis
 */
export function renderAalHero3DStage(): string {
  if (resolveCustomAalLogoPath()) {
    return `<div class="hero-3d-stage" id="hero-3d-stage">
      <div class="hero-3d-assembly" id="hero-3d-assembly">
        <div class="hero-layer-front">${renderAalLogoMark(148, 'aal-emblem', 'plate')}</div>
      </div>
    </div>`;
  }

  // Exact measured coordinates from the source 480x290 emblem (cropped cleanly into viewBox="30 78 396 212")
  const heroLetters = `
    <path d="M130 131 L161 131 L201 235 L172 235 L165 214 L124 214 L117 235 L89 235 Z M145.5 158 L158 191 L133 191 Z" fill-rule="evenodd"/>
    <path d="M230.5 131 L261.5 131 L301.5 235 L272.5 235 L265.5 214 L224.5 214 L217.5 235 L189.5 235 Z M246 158 L258.5 191 L233.5 191 Z" fill-rule="evenodd"/>
    <path d="M308 131 L334 131 L334 212 L382 212 L382 235 L308 235 Z"/>
  `;

  // Tapered razor swoosh blade slicing smoothly inside the diagonal negative-space wedge
  const heroBladePath = 'M62 221 Q186 186 382 146 Q256 179 112 214 Z';

  // Exact concave 4-point sparkle stars at (94,132) & (405,237)
  const heroStarTL = fourPointStarPath(94, 132, 14, 3.6);
  const heroStarBR = fourPointStarPath(405, 237, 11.5, 2.9);

  // Clean rotated ellipse arcs centered at (226.5, 181), rx=193, ry=68, rotated -19.2 deg
  // Left extremum (local -193,0), Right extremum (local +193,0)
  const orbitBackArc = 'M-193 0 A193 68 0 0 1 193 0';
  const orbitFrontArc = 'M193 0 A193 68 0 0 1 -193 0';

  const clipDefs = (idPrefix: string) => `
    <clipPath id="${idPrefix}-top"><polygon points="0,0 480,0 480,124 380,147 64,217 0,231"/></clipPath>
    <clipPath id="${idPrefix}-bot"><polygon points="0,248 64,234 380,158 480,134 480,290 0,290"/></clipPath>
  `;

  const renderExtrudeLayer = (cls: string, idPrefix: string, fill: string) => `
    <div class="hero-layer ${cls}" aria-hidden="true">
      <svg width="436" height="233" viewBox="30 78 396 212" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>${clipDefs(idPrefix)}</defs>
        <g fill="${fill}">
          <g clip-path="url(#${idPrefix}-top)">${heroLetters}</g>
          <g clip-path="url(#${idPrefix}-bot)">${heroLetters}</g>
          <path d="${heroBladePath}"/>
        </g>
      </svg>
    </div>`;

  return `<div class="hero-3d-stage" id="hero-3d-stage">
  <div class="hero-slash-flash" aria-hidden="true"></div>
  <div class="hero-3d-assembly" id="hero-3d-assembly">
    <!-- Z = -14px: Back Orbital Ring Arc (passes behind upper AAL) -->
    <div class="hero-layer hero-z-back-orbit" aria-hidden="true">
      <svg width="436" height="233" viewBox="30 78 396 212" fill="none" xmlns="http://www.w3.org/2000/svg">
        <g transform="translate(226.5 181) rotate(-19.2)">
          <path class="aal-orbit-back" d="${orbitBackArc}" stroke="#A78BFA" stroke-opacity="0.72" stroke-width="2.6" stroke-linecap="round"/>
        </g>
      </svg>
    </div>
    <!-- Z = -10px / -6px / -3px: True Solid 3D Depth Extrusion Stack -->
    ${renderExtrudeLayer('hero-z-shadow', 'aalhs', 'rgba(4,3,10,0.82)')}
    ${renderExtrudeLayer('hero-z-bevel-2', 'aalhb2', '#3B1E78')}
    ${renderExtrudeLayer('hero-z-bevel-1', 'aalhb1', '#6D28D9')}
    <!-- Z = 0px: Pure Crisp White Floating AAL Face + Animated Slash Glint -->
    <div class="hero-layer hero-z-front">
      <svg class="aal-emblem aal-hero-transparent" width="436" height="233" viewBox="30 78 396 212" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeHtml(AAL_BRAND.fullName)}">
        <defs>
          ${clipDefs('aalhf')}
          <linearGradient id="aalhf-face" x1="89" y1="131" x2="382" y2="235" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#FFFFFF"/>
            <stop offset="58%" stop-color="#F8FAFC"/>
            <stop offset="100%" stop-color="#E9D5FF"/>
          </linearGradient>
          <linearGradient id="aalhf-blade" x1="62" y1="221" x2="382" y2="146" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#E9D5FF"/>
            <stop offset="38%" stop-color="#FFFFFF"/>
            <stop offset="100%" stop-color="#F5F3FF"/>
          </linearGradient>
        </defs>
        <g fill="url(#aalhf-face)">
          <g clip-path="url(#aalhf-top)" class="aal-half-top">${heroLetters}</g>
          <g clip-path="url(#aalhf-bot)" class="aal-half-bot">${heroLetters}</g>
        </g>
        <path class="aal-blade-glint" d="${heroBladePath}" fill="url(#aalhf-blade)"/>
      </svg>
    </div>
    <!-- Z = +16px: Floating Front Orbital Arc, 2 Specular-Lit Satellite Orbs & 2 Curved 4-Point Stars -->
    <div class="hero-layer hero-z-float" aria-hidden="true">
      <svg width="436" height="233" viewBox="30 78 396 212" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="aalhf-orbit" x1="44" y1="243" x2="409" y2="116" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#A78BFA" stop-opacity="0.72"/>
            <stop offset="50%" stop-color="#C4B5FD"/>
            <stop offset="100%" stop-color="#DDD6FE"/>
          </linearGradient>
          <radialGradient id="aalhf-orb" cx="35%" cy="32%" r="68%">
            <stop offset="0%" stop-color="#F5F3FF"/>
            <stop offset="48%" stop-color="#C4B5FD"/>
            <stop offset="100%" stop-color="#7C3AED"/>
          </radialGradient>
        </defs>
        <g transform="translate(226.5 181) rotate(-19.2)">
          <path class="aal-orbit-front" d="${orbitFrontArc}" stroke="url(#aalhf-orbit)" stroke-width="4.2" stroke-linecap="round"/>
        </g>
        <g class="aal-sat-glide aal-sat-1">
          <circle cx="102" cy="271" r="8.6" fill="url(#aalhf-orb)"/>
        </g>
        <g class="aal-sat-glide aal-sat-2">
          <circle cx="351" cy="95" r="8.6" fill="url(#aalhf-orb)"/>
        </g>
        <path class="aal-star aal-star-1" d="${heroStarTL}" fill="#B794F4"/>
        <path class="aal-star aal-star-2" d="${heroStarBR}" fill="#B794F4"/>
      </svg>
    </div>
  </div>
</div>`;
}

/**
 * Simplified high-contrast 16px / 32px Favicon SVG:
 * `#7C3AED -> #4C1D95` tile, bold sliced `A`, thickened mini-orbit arc, and crisp single 4-point star.
 */
export function getAalFaviconDataUri(): string {
  const star = fourPointStarPath(50, 14, 7.5, 2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#7C3AED"/><stop offset="100%" stop-color="#4C1D95"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#g)"/><path d="M12 16 L30 10 L38 10 L52 54 L41 54 L37 42 L25 42 L21 54 L10 54 L23 20 L12 22 Z M28 33 L35 33 L31.5 21 Z" fill="#05040A" fill-rule="evenodd"/><line x1="4" y1="48" x2="60" y2="28" stroke="#A855F7" stroke-width="4"/><path d="M8 50 C24 62, 52 54, 58 34" stroke="#EDE9FE" stroke-width="3.6" fill="none" stroke-linecap="round"/><path d="${star}" fill="#F8FAFC"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
