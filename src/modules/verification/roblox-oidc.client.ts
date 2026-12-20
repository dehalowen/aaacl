import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTVerifyGetKey,
  type JWTPayload,
} from 'jose';
import type { Logger } from 'pino';
import { DomainError } from '../../shared/errors.js';
import {
  computePkceS256Challenge,
  safeCompareHex,
  sha256Hex,
} from './pkce-crypto.js';

export interface RobloxOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authorizeUrl?: string;
  tokenUrl?: string;
  revokeUrl?: string;
  userinfoUrl?: string;
  jwksUrl?: string;
  issuer?: string;
  usersApiBaseUrl?: string;
  requestTimeoutMs?: number;
}

export interface RobloxTokenResponse {
  accessToken: string;
  refreshToken?: string;
  idToken: string;
  tokenType: string;
  expiresIn?: number;
  scope?: string;
}

export interface RobloxVerifiedIdentity {
  robloxUserId: string;
  robloxUsername: string;
  robloxDisplayName: string;
  profileUrl: string;
  avatarUrl?: string | null;
}

export interface RobloxUserProfileDetails {
  id: number;
  name: string;
  displayName: string;
  createdAt: Date;
  isBanned: boolean;
  description?: string;
}

export interface RobloxUsernameLookupResult {
  id: number;
  name: string;
  displayName: string;
}

export interface RobloxOAuthClient {
  buildAuthorizeUrl(params: {
    state: string;
    nonce: string;
    codeVerifier: string;
  }): string;
  exchangeCodeForTokens(params: {
    code: string;
    codeVerifier: string;
  }): Promise<RobloxTokenResponse>;
  verifyIdToken(params: {
    idToken: string;
    expectedNonceHash: string;
  }): Promise<{ sub: string; payload: JWTPayload }>;
  fetchUserInfo(accessToken: string): Promise<RobloxVerifiedIdentity>;
  revokeToken(token: string): Promise<void>;
  fetchUserProfile(robloxUserId: string): Promise<RobloxUserProfileDetails>;
  lookupUserByUsername?(
    username: string,
  ): Promise<RobloxUsernameLookupResult | null>;
}

const DEFAULT_AUTHORIZE_URL = 'https://apis.roblox.com/oauth/v1/authorize';
const DEFAULT_TOKEN_URL = 'https://apis.roblox.com/oauth/v1/token';
const DEFAULT_REVOKE_URL = 'https://apis.roblox.com/oauth/v1/token/revoke';
const DEFAULT_USERINFO_URL = 'https://apis.roblox.com/oauth/v1/userinfo';
const DEFAULT_JWKS_URL = 'https://apis.roblox.com/oauth/v1/certs';
const DEFAULT_ISSUER = 'https://apis.roblox.com/oauth/';
const DEFAULT_USERS_API_BASE = 'https://users.roblox.com';
const DEFAULT_TIMEOUT_MS = 8_000;

export class HttpRobloxOAuthClient implements RobloxOAuthClient {
  private readonly authorizeUrl: string;
  private readonly tokenUrl: string;
  private readonly revokeUrl: string;
  private readonly userinfoUrl: string;
  private readonly issuer: string;
  private readonly usersApiBaseUrl: string;
  private readonly timeoutMs: number;
  private readonly jwks: JWTVerifyGetKey;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly config: RobloxOAuthConfig,
    private readonly logger: Logger,
    overrides?: {
      jwks?: JWTVerifyGetKey;
      fetchImpl?: typeof fetch;
    },
  ) {
    this.authorizeUrl = config.authorizeUrl ?? DEFAULT_AUTHORIZE_URL;
    this.tokenUrl = config.tokenUrl ?? DEFAULT_TOKEN_URL;
    this.revokeUrl = config.revokeUrl ?? DEFAULT_REVOKE_URL;
    this.userinfoUrl = config.userinfoUrl ?? DEFAULT_USERINFO_URL;
    this.issuer = config.issuer ?? DEFAULT_ISSUER;
    this.usersApiBaseUrl = (
      config.usersApiBaseUrl ?? DEFAULT_USERS_API_BASE
    ).replace(/\/+$/, '');
    this.timeoutMs = config.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.jwks =
      overrides?.jwks ??
      createRemoteJWKSet(new URL(config.jwksUrl ?? DEFAULT_JWKS_URL));
    this.fetchImpl = overrides?.fetchImpl ?? fetch;
  }

  buildAuthorizeUrl(params: {
    state: string;
    nonce: string;
    codeVerifier: string;
  }): string {
    const url = new URL(this.authorizeUrl);
    url.searchParams.set('client_id', this.config.clientId);
    url.searchParams.set('redirect_uri', this.config.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid profile');
    url.searchParams.set('state', params.state);
    url.searchParams.set('nonce', params.nonce);
    url.searchParams.set(
      'code_challenge',
      computePkceS256Challenge(params.codeVerifier),
    );
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  }

  async exchangeCodeForTokens(params: {
    code: string;
    codeVerifier: string;
  }): Promise<RobloxTokenResponse> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: this.config.redirectUri,
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      code_verifier: params.codeVerifier,
    });

    const response = await this.fetchImpl(this.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      throw new DomainError(
        'ROBLOX_TOKEN_EXCHANGE_FAILED',
        `Roblox OAuth token exchange failed (HTTP ${response.status}).`,
        502,
      );
    }

    const data = (await response.json()) as Record<string, unknown>;
    const accessToken =
      typeof data.access_token === 'string' ? data.access_token : '';
    const idToken = typeof data.id_token === 'string' ? data.id_token : '';

    if (!accessToken || !idToken) {
      throw new DomainError(
        'ROBLOX_TOKEN_RESPONSE_INVALID',
        'Roblox OAuth response did not include required access_token and id_token.',
        502,
      );
    }

    return {
      accessToken,
      refreshToken:
        typeof data.refresh_token === 'string' ? data.refresh_token : undefined,
      idToken,
      tokenType:
        typeof data.token_type === 'string' ? data.token_type : 'Bearer',
      expiresIn:
        typeof data.expires_in === 'number' ? data.expires_in : undefined,
      scope: typeof data.scope === 'string' ? data.scope : undefined,
    };
  }

  async verifyIdToken(params: {
    idToken: string;
    expectedNonceHash: string;
  }): Promise<{ sub: string; payload: JWTPayload }> {
    let payload: JWTPayload;
    try {
      const verified = await jwtVerify(params.idToken, this.jwks, {
        issuer: this.issuer,
        audience: this.config.clientId,
      });
      payload = verified.payload;
    } catch (err) {
      this.logger.warn({ err }, 'Roblox OIDC id_token verification failed');
      throw new DomainError(
        'ROBLOX_ID_TOKEN_INVALID',
        'Failed to verify Roblox OIDC identity token signature or claims.',
        401,
      );
    }

    const nonceClaim =
      typeof payload.nonce === 'string' ? payload.nonce : null;
    if (!nonceClaim) {
      throw new DomainError(
        'ROBLOX_NONCE_MISSING',
        'Roblox OIDC id_token is missing the required nonce claim.',
        401,
      );
    }

    const actualNonceHash = sha256Hex(nonceClaim);
    if (!safeCompareHex(actualNonceHash, params.expectedNonceHash)) {
      throw new DomainError(
        'ROBLOX_NONCE_MISMATCH',
        'Roblox OIDC nonce verification failed.',
        401,
      );
    }

    const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    if (!/^\d+$/.test(sub)) {
      throw new DomainError(
        'ROBLOX_SUBJECT_INVALID',
        'Roblox OIDC subject claim is missing or not a valid numeric User ID.',
        401,
      );
    }

    return { sub, payload };
  }

  async fetchUserInfo(accessToken: string): Promise<RobloxVerifiedIdentity> {
    const response = await this.fetchImpl(this.userinfoUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      throw new DomainError(
        'ROBLOX_USERINFO_FAILED',
        `Failed to fetch Roblox userinfo (HTTP ${response.status}).`,
        502,
      );
    }

    const data = (await response.json()) as Record<string, unknown>;
    const sub = typeof data.sub === 'string' ? data.sub.trim() : '';
    if (!/^\d+$/.test(sub)) {
      throw new DomainError(
        'ROBLOX_USERINFO_INVALID',
        'Roblox userinfo did not return a valid numeric user ID.',
        502,
      );
    }

    const username =
      (typeof data.preferred_username === 'string' &&
        data.preferred_username.trim()) ||
      (typeof data.name === 'string' && data.name.trim()) ||
      `user_${sub}`;
    const displayName =
      (typeof data.nickname === 'string' && data.nickname.trim()) ||
      (typeof data.name === 'string' && data.name.trim()) ||
      username;
    const profileUrl =
      typeof data.profile === 'string' && data.profile.startsWith('https://')
        ? data.profile
        : `https://www.roblox.com/users/${sub}/profile`;
    const avatarUrl =
      typeof data.picture === 'string' && data.picture.startsWith('https://')
        ? data.picture
        : null;

    return {
      robloxUserId: sub,
      robloxUsername: username,
      robloxDisplayName: displayName,
      profileUrl,
      avatarUrl,
    };
  }

  async revokeToken(token: string): Promise<void> {
    const body = new URLSearchParams({
      token,
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
    });

    try {
      const response = await this.fetchImpl(this.revokeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        this.logger.warn(
          { status: response.status },
          'Roblox token revocation returned non-2xx response',
        );
      }
    } catch (err) {
      this.logger.warn({ err }, 'Roblox token revocation request failed');
    }
  }

  async fetchUserProfile(
    robloxUserId: string,
  ): Promise<RobloxUserProfileDetails> {
    if (!/^\d+$/.test(robloxUserId)) {
      throw new DomainError(
        'INVALID_ROBLOX_USER_ID',
        'Roblox User ID must be numeric.',
        400,
      );
    }

    let response: Response;
    try {
      response = await this.fetchImpl(
        `${this.usersApiBaseUrl}/v1/users/${robloxUserId}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
    } catch (err) {
      this.logger.warn(
        { err, robloxUserId },
        'Roblox Users API request failed or timed out',
      );
      throw new DomainError(
        'ROBLOX_USERS_API_UNAVAILABLE',
        'Could not reach Roblox Users API to verify account age. Please retry in a moment.',
        503,
      );
    }

    if (!response.ok) {
      throw new DomainError(
        'ROBLOX_USERS_API_ERROR',
        `Roblox Users API returned HTTP ${response.status} while checking account age.`,
        502,
      );
    }

    const data = (await response.json()) as Record<string, unknown>;
    const createdRaw = typeof data.created === 'string' ? data.created : '';
    const createdAt = new Date(createdRaw);
    if (!createdRaw || Number.isNaN(createdAt.getTime())) {
      throw new DomainError(
        'ROBLOX_ACCOUNT_AGE_UNAVAILABLE',
        'Roblox Users API did not return a valid account creation timestamp.',
        502,
      );
    }

    const id =
      typeof data.id === 'number' ? data.id : Number.parseInt(robloxUserId, 10);
    const name =
      typeof data.name === 'string' && data.name.trim()
        ? data.name.trim()
        : `user_${robloxUserId}`;
    const displayName =
      typeof data.displayName === 'string' && data.displayName.trim()
        ? data.displayName.trim()
        : name;

    return {
      id,
      name,
      displayName,
      createdAt,
      isBanned: Boolean(data.isBanned),
      description:
        typeof data.description === 'string' ? data.description : '',
    };
  }

  async lookupUserByUsername(
    username: string,
  ): Promise<RobloxUsernameLookupResult | null> {
    const cleaned = username.trim();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(cleaned)) {
      return null;
    }

    let response: Response;
    try {
      response = await this.fetchImpl(
        `${this.usersApiBaseUrl}/v1/usernames/users`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            usernames: [cleaned],
            excludeBannedUsers: false,
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
    } catch (err) {
      this.logger.warn(
        { err, username: cleaned },
        'Roblox username lookup failed or timed out',
      );
      throw new DomainError(
        'ROBLOX_USERS_API_UNAVAILABLE',
        'could not reach roblox right now, try again in a sec',
        503,
      );
    }

    if (!response.ok) {
      throw new DomainError(
        'ROBLOX_USERS_API_ERROR',
        `roblox returned http ${response.status} while looking up that username`,
        502,
      );
    }

    const body = (await response.json()) as {
      data?: Array<{ id?: number; name?: string; displayName?: string }>;
    };
    const first = body.data?.[0];
    if (!first || typeof first.id !== 'number' || !first.name) {
      return null;
    }

    return {
      id: first.id,
      name: first.name,
      displayName: first.displayName || first.name,
    };
  }
}
