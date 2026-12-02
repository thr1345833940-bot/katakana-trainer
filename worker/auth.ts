import { ACCOUNT_ID, codeProblem, normalizeCode, utf8 } from '../src/cloud-schema';
import { count, isObject } from '../src/validation';
import { Fault } from './github';

const lifetime = 30 * 24 * 60 * 60 * 1000;
const now = () => Date.now();

export interface Claims { sub: string; cv: number; exp: number; jti: string }
export interface Profile {
  schemaVersion: 1;
  accountId: string;
  loginHash: string;
  createdAt: string;
  credentialVersion: number;
}

export function unauthorized() {
  return new Fault(401, 'auth_required', '登录码无效或会话已失效，请重新登录。');
}

async function key(secret: string) {
  return crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
function base64url(value: Uint8Array) {
  return btoa(String.fromCharCode(...value)).replace(/=+$/u, '').replaceAll('+', '-').replaceAll('/', '_');
}
function unbase64(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}
export function hex(value: ArrayBuffer) {
  return [...new Uint8Array(value)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function loginHash(value: unknown, secret: string, creating = false) {
  const problem = codeProblem(value, creating);
  if (problem) throw new Fault(400, 'login_code', problem);
  return hex(await crypto.subtle.sign('HMAC', await key(secret), utf8.encode(normalizeCode(value as string))));
}

export async function inviteMatches(value: unknown, invite: string, secret: string) {
  if (typeof value !== 'string' || value.length > 256) return false;
  const sign = await key(secret);
  const digest = await crypto.subtle.sign('HMAC', sign, utf8.encode('invite\0' + invite));
  return crypto.subtle.verify('HMAC', sign, digest, utf8.encode('invite\0' + value));
}

export async function issueSession(profile: Profile, secret: string) {
  const claims: Claims = { sub: profile.accountId, cv: profile.credentialVersion, exp: now() + lifetime, jti: crypto.randomUUID() };
  const payload = base64url(utf8.encode(JSON.stringify(claims)));
  const signature = await crypto.subtle.sign('HMAC', await key(secret), utf8.encode('katakana-session-v1.' + payload));
  return { accountId: claims.sub, token: payload + '.' + base64url(new Uint8Array(signature)), expiresAt: claims.exp };
}

export async function authenticate(request: Request, secret: string): Promise<Claims> {
  const header = request.headers.get('Authorization') ?? '';
  const match = /^Bearer ([\w-]{12,1024})\.([\w-]{43})$/u.exec(header);
  if (!match) throw unauthorized();
  try {
    if (!await crypto.subtle.verify('HMAC', await key(secret), unbase64(match[2]), utf8.encode('katakana-session-v1.' + match[1])))
      throw unauthorized();
    const claims: unknown = JSON.parse(new TextDecoder().decode(unbase64(match[1])));
    if (!isObject(claims) || typeof claims.sub !== 'string' || !ACCOUNT_ID.test(claims.sub) ||
        !count(claims.cv) || claims.cv < 1 || !count(claims.exp) || claims.exp <= now() ||
        typeof claims.jti !== 'string' || !ACCOUNT_ID.test(claims.jti)) throw unauthorized();
    return claims as unknown as Claims;
  } catch {
    throw unauthorized();
  }
}
