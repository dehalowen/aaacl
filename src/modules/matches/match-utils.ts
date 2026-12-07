import { randomInt } from 'node:crypto';
import { ValidationError } from '../../shared/errors.js';

export const DEFAULT_ALLOWED_VIDEO_HOSTS = [
  'medal.tv',
  'youtube.com',
  'youtu.be',
] as const;

/**
 * Generates a cryptographically random 10-digit numeric Match ID (1000000000 - 9999999999).
 */
export function generateTenDigitMatchCode(): string {
  return String(randomInt(1_000_000_000, 10_000_000_000));
}

export function isValidTenDigitMatchCode(code: string): boolean {
  return /^\d{10}$/.test(code.trim());
}

export function generateTicketCode(): string {
  return `TKT-${randomInt(100_000, 1_000_000)}`;
}

export function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export interface ValidatedVideoUrl {
  rawUrl: string;
  normalizedUrl: string;
  host: string;
}

export function validateAndNormalizeVideoUrl(
  rawInput: string,
  allowedHosts: readonly string[] = DEFAULT_ALLOWED_VIDEO_HOSTS,
): ValidatedVideoUrl {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new ValidationError('drop a valid medal.tv or youtube link');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError('that link isnt a valid url, use medal.tv or youtube');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ValidationError('video link needs to start with https://');
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const normalizedAllowed = allowedHosts.map((h) =>
    h.toLowerCase().replace(/^www\./, ''),
  );

  const isAllowed = normalizedAllowed.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );

  if (!isAllowed) {
    throw new ValidationError(
      `only ${normalizedAllowed.join(', ')} links are allowed for match proof`,
    );
  }

  if (!parsed.pathname || parsed.pathname === '/') {
    throw new ValidationError('paste the full clip or video link, not just the homepage');
  }

  // Canonical normalization for duplicate-proof comparison:
  // - youtu.be/<id>, youtube.com/watch?v=<id>, youtube.com/shorts/<id>, youtube.com/embed/<id> -> https://youtube.com/watch?v=<id>
  // - medal.tv/.../clips/<clipId>/... -> https://medal.tv/clips/<clipId>
  let normalizedUrl: string;

  if (host === 'youtu.be') {
    const videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    if (!videoId) {
      throw new ValidationError('missing youtube video id in that link');
    }
    normalizedUrl = `https://youtube.com/watch?v=${videoId}`;
  } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
    let videoId = parsed.searchParams.get('v')?.trim() ?? '';
    if (!videoId) {
      const pathMatch = /^\/(?:shorts|embed|live)\/([^/?#]+)/i.exec(parsed.pathname);
      if (pathMatch?.[1]) {
        videoId = pathMatch[1];
      }
    }
    if (videoId) {
      normalizedUrl = `https://youtube.com/watch?v=${videoId}`;
    } else {
      normalizedUrl = `https://youtube.com${parsed.pathname.replace(/\/+$/, '')}`;
    }
  } else if (host === 'medal.tv' || host.endsWith('.medal.tv')) {
    const clipMatch = /\/clips\/([^/?#]+)/i.exec(parsed.pathname);
    if (clipMatch?.[1]) {
      normalizedUrl = `https://medal.tv/clips/${clipMatch[1]}`;
    } else {
      normalizedUrl = `https://medal.tv${parsed.pathname.replace(/\/+$/, '')}`;
    }
  } else {
    const cleanUrl = new URL(parsed.toString());
    cleanUrl.protocol = 'https:';
    cleanUrl.hostname = host;
    cleanUrl.hash = '';
    cleanUrl.search = '';
    normalizedUrl = cleanUrl.toString().replace(/\/+$/, '');
  }

  return {
    rawUrl: trimmed,
    normalizedUrl,
    host,
  };
}
