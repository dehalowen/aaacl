import { existsSync } from 'node:fs';
import path from 'node:path';
import { escapeHtml } from '../routes/roblox-oauth.routes.js';

/**
 * Modular Ability Arena League (AAL) Brand & Palette Configuration.
 *
 * To swap in a custom logo file later across the ENTIRE web portal,
 * favicon, OAuth pages, and HTML transcripts:
 *   1. Drop your PNG/SVG/WebP logo at `public/aal-logo.png` (or `assets/aal-logo.png`).
 *   2. That's it! `getAalLogoImgUrl()` will automatically detect it and serve it from `/assets/aal-logo`.
 */
export const AAL_BRAND = {
  fullName: 'Ability Arena League',
  shortName: 'AAL',
  tagline: 'Competitive 1v1 & Team League for Ability Arena',
  colorPrimaryHex: '#7C3AED',
  colorPrimaryInt: 0x7c3aed,
  colorAccentHex: '#C084FC',
  colorBgVoidHex: '#05050A',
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
 * Clean minimal geometric AAL inline SVG emblem (used as default mark & favicon).
 * Automatically renders `<img src="/assets/aal-logo">` if a drop-in logo file exists.
 */
export function renderAalLogoMark(size = 44, className = 'aal-emblem'): string {
  if (resolveCustomAalLogoPath()) {
    return `<img class="${escapeHtml(className)}" src="/assets/aal-logo" width="${size}" height="${size}" alt="${escapeHtml(AAL_BRAND.fullName)}" style="border-radius:10px;object-fit:contain;" />`;
  }
  return `<svg class="${escapeHtml(className)}" width="${size}" height="${size}" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="aal-shield" x1="16" y1="8" x2="104" y2="112" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#E9D5FF"/>
      <stop offset="45%" stop-color="#9333EA"/>
      <stop offset="100%" stop-color="#3B0764"/>
    </linearGradient>
    <linearGradient id="aal-stroke" x1="0" y1="0" x2="120" y2="120" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#F3E8FF"/>
      <stop offset="100%" stop-color="#7C3AED"/>
    </linearGradient>
  </defs>
  <polygon points="60,6 106,28 106,74 60,114 14,74 14,28" fill="rgba(124,58,237,0.18)" stroke="url(#aal-stroke)" stroke-width="3"/>
  <polygon points="60,22 90,82 74,82 60,52 46,82 30,82" fill="url(#aal-shield)"/>
  <rect x="44" y="68" width="32" height="9" rx="3" fill="#F3E8FF"/>
</svg>`;
}

export function getAalFaviconDataUri(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0D0819"/><polygon points="32,8 54,48 44,48 32,26 20,48 10,48" fill="#9333EA"/><rect x="22" y="38" width="20" height="6" rx="2" fill="#F3E8FF"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
