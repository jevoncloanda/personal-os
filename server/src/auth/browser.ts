import type { FastifyReply, FastifyRequest } from 'fastify';
import { refreshPattern, sessionLifetimeMs } from './tokens.js';

const accessName = '__Host-poros-access';
const refreshName = '__Host-poros-refresh';
const cookieAttributes = 'Path=/; HttpOnly; Secure; SameSite=Strict';
const validRefresh = new RegExp(refreshPattern);

export function isBrowserRequest(request: FastifyRequest) {
  return request.headers['x-poros-browser'] === '1';
}

export function browserRequestAllowed(request: FastifyRequest, origin: string) {
  const host = new URL(origin).host;
  const safeMethod = request.method === 'GET' || request.method === 'HEAD';
  const requestOrigin = request.headers.origin;

  return isBrowserRequest(request) && request.headers.host === host &&
    (safeMethod && requestOrigin === undefined || requestOrigin === origin) &&
    (!request.headers['sec-fetch-site'] || request.headers['sec-fetch-site'] === 'same-origin') &&
    !request.headers.authorization;
}

function readCookie(request: FastifyRequest, name: string) {
  const prefix = name + '=';
  const cookies = request.headers.cookie?.split(';').map((cookie) => cookie.trim()) ?? [];
  const matches = cookies.filter((cookie) => cookie.startsWith(prefix));
  return matches.length === 1 ? matches[0].slice(prefix.length) : undefined;
}

export function browserAccess(request: FastifyRequest) {
  return readCookie(request, accessName);
}

export function browserRefresh(request: FastifyRequest) {
  const token = readCookie(request, refreshName);
  return token && validRefresh.test(token) ? token : undefined;
}

export function setBrowserCookies(
  reply: FastifyReply,
  credentials?: { accessToken: string; refreshToken: string; expiresIn: number },
) {
  reply.header('Set-Cookie', [
    `${accessName}=${credentials?.accessToken ?? ''}; ${cookieAttributes}; Max-Age=${credentials?.expiresIn ?? 0}`,
    `${refreshName}=${credentials?.refreshToken ?? ''}; ${cookieAttributes}; Max-Age=${credentials ? sessionLifetimeMs / 1000 : 0}`,
  ]);
}
