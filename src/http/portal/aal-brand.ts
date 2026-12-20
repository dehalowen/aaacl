import { existsSync } from 'node:fs';
import path from 'node:path';
import { escapeHtml } from '../routes/roblox-oauth.routes.js';

/**
 * Modular Ability Arena League (AAL) Brand & Palette Configuration.
 *
 * Diagonal-slash AAL geometric wordmark:
 *   - Bold angular AAL letterforms with left top slab spurs on A, A, L
 *   - Continuous ~12° diagonal razor slash slicing from lower-left through A, A, and upper L
 *   - Angled cut on the lower-right foot of L
 *   - Brand gradient plate: #A855F7 -> #6D28D9 with obsidian #06050C ink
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
  colorPlateEndHex: '#6D28D9',
  colorAccentHex: '#C084FC',
  colorBgVoidHex: '#06050C',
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
 * Shared pure geometric paths for the diagonal-slash AAL wordmark (viewBox 0 0 240 100).
 * Zero `<text>` dependency — renders identically across every OS, browser, and DPI.
 */
const AAL_LETTER_PATHS = `
  <!-- First A (bold geometric with left top slab spur) -->
  <path d="M12 22 L40 14 L52 14 L76 86 L58 86 L52 67 L32 67 L26 86 L8 86 L28 28 L12 31 Z M36 53 L48 53 L42 33 Z" fill-rule="evenodd"/>
  <!-- Second A (bold geometric with left top slab spur) -->
  <path d="M84 22 L112 14 L124 14 L148 86 L130 86 L124 67 L104 67 L98 86 L80 86 L100 28 L84 31 Z M108 53 L120 53 L114 33 Z" fill-rule="evenodd"/>
  <!-- L (left top slab spur + angled cut on lower-right foot) -->
  <path d="M158 22 L182 14 L182 70 L228 70 L214 86 L164 86 L164 28 L158 30 Z"/>
`;

/**
 * Renders the diagonal-slash AAL emblem.
 * - `variant: 'lockup'` (default): crisp `#F8FAFC` sliced AAL with `#A855F7` slash highlight for dark surfaces.
 * - `variant: 'plate'`: obsidian `#06050C` sliced AAL on the `#A855F7 -> #6D28D9` bevelled badge plate for heroes.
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
  if (variant === 'plate') {
    return `<svg class="${escapeHtml(className)} aal-plate" width="${size}" height="${size}" viewBox="0 0 240 160" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeHtml(AAL_BRAND.fullName)}">
  <defs>
    <linearGradient id="${uid}-bg" x1="10" y1="8" x2="230" y2="152" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#A855F7"/>
      <stop offset="100%" stop-color="#6D28D9"/>
    </linearGradient>
    <clipPath id="${uid}-top">
      <polygon points="0,0 240,0 240,62 0,113"/>
    </clipPath>
    <clipPath id="${uid}-bot">
      <polygon points="0,121 240,70 240,160 0,160"/>
    </clipPath>
  </defs>
  <polygon points="18,8 228,8 236,16 236,142 222,152 12,152 4,144 4,22" fill="url(#${uid}-bg)"/>
  <g transform="translate(0,30)" fill="#06050C">
    <g clip-path="url(#${uid}-top)" class="aal-half-top">${AAL_LETTER_PATHS}</g>
    <g clip-path="url(#${uid}-bot)" class="aal-half-bot">${AAL_LETTER_PATHS}</g>
  </g>
  <line x1="2" y1="147" x2="238" y2="96" stroke="#F3E8FF" stroke-opacity="0.55" stroke-width="2.5"/>
</svg>`;
  }

  const width = Math.round(size * 1.9);
  return `<svg class="${escapeHtml(className)}" width="${width}" height="${size}" viewBox="0 0 240 100" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <clipPath id="${uid}-top">
      <polygon points="0,0 240,0 240,36 0,87"/>
    </clipPath>
    <clipPath id="${uid}-bot">
      <polygon points="0,95 240,44 240,100 0,100"/>
    </clipPath>
  </defs>
  <g fill="#F8FAFC">
    <g clip-path="url(#${uid}-top)">${AAL_LETTER_PATHS}</g>
    <g clip-path="url(#${uid}-bot)">${AAL_LETTER_PATHS}</g>
  </g>
  <line x1="4" y1="90" x2="236" y2="40" stroke="#A855F7" stroke-width="3.5" stroke-linecap="round"/>
</svg>`;
}

export function getAalFaviconDataUri(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#A855F7"/><stop offset="100%" stop-color="#6D28D9"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#g)"/><path d="M12 16 L30 10 L38 10 L52 54 L41 54 L37 42 L25 42 L21 54 L10 54 L23 20 L12 22 Z M28 33 L35 33 L31.5 21 Z" fill="#06050C" fill-rule="evenodd"/><line x1="4" y1="48" x2="60" y2="28" stroke="#A855F7" stroke-width="4.5"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
