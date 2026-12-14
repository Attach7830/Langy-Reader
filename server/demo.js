import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RequestError } from './books.js';

const cookieName = 'langy_visitor';
const lifetime = 24 * 60 * 60 * 1000;
const maxJobs = 4;
export const demoAiLimits = Object.freeze({ perMinute: 8, perVisitor: 3, concurrent: 1 });
export const demoUploadLimit = 20 * 1024 * 1024;
export const demoBookLimit = 4;
export const demoStorageLimit = 512 * 1024 * 1024;

// The public stack is reachable only through its own connector. Check the
// original Host before serving even the app shell or issuing a visitor cookie.
export function publicDemoHost(env) {
  const host = env.READER_DEMO_HOST?.trim().toLowerCase();
  if (!host) return '';
  if (env.READER_DEMO !== '1' || env.READER_DEMO_AUDIO_PREVIEW !== '1'
    || !/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/u.test(host)
    || ['READER_PASSWORD','READER_SYNC_PASSWORD','READER_KOKORO_URL','READER_KOKORO_API_KEY','READER_SEARCH_URL'].some(key => env[key])) {
    throw new Error('Public demo requires isolated demo settings and audio preview.');
  }
  return host;
}

export function publicDemoOnly(host) {
  return (req, res, next) => {
    const authority = req.get('host')?.toLowerCase();
    const probe = req.method === 'GET' && req.path === '/healthz' && req.socket.remoteAddress === '127.0.0.1';
    if (!probe && authority !== host && authority !== host + ':443') {
      return res.status(421).set('Cache-Control', 'no-store').end();
    }
    next();
  };
}

export async function visitorMiddleware(dir) {
  const path = join(dir, 'demo-secret');
  let secret;
  try { secret = await readFile(path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    secret = randomBytes(32);
    await writeFile(path, secret, { flag: 'wx', mode: 0o600 });
  }
  const signature = (id, expiry) => createHmac('sha256', secret).update(`${id}.${expiry}`).digest();
  return (req, res, next) => {
    const cookie = req.get('Cookie')?.split(/;\s*/u).find((part) => part.startsWith(`${cookieName}=`));
    const token = cookie?.slice(cookieName.length + 1);
    const match = /^[\w-]{32}\.(\d{13})\.[\w-]{43}$/u.exec(token || '');
    if (match) {
      const [id, expiry, signed] = token.split('.');
      if (Number(expiry) > Date.now() && timingSafeEqual(signature(id, expiry), Buffer.from(signed, 'base64url'))) {
        req.visitor = { id, expires: Number(expiry) };
        return next();
      }
    }
    const id = randomBytes(24).toString('base64url');
    const expires = Date.now() + lifetime;
    const value = `${id}.${expires}.${signature(id, expires).toString('base64url')}`;
    res.cookie(cookieName, value, { maxAge: lifetime, httpOnly: true, sameSite: 'strict',
      secure: req.secure || req.get('X-Forwarded-Proto') === 'https' });
    req.visitor = { id, expires };
    next();
  };
}

// One API request may make several model calls (chunks, translation, retries).
// Count each call and keep the slot until the model actually finishes.
export function demoGenerationLimit(owner, now = Date.now) {
  let busy = false, history = [];
  return async generate => {
    const visitor = owner(), stamp = now();
    history = history.filter(call => call.stamp > stamp - 60_000);
    if (busy || history.length >= demoAiLimits.perMinute || history.filter(call => call.visitor === visitor).length >= demoAiLimits.perVisitor) {
      throw new RequestError(429, 'The demo is busy. Try again in a moment.');
    }
    history.push({ visitor, stamp });
    busy = true;
    try { return await generate(); }
    finally { busy = false; }
  };
}

export function limitJobs({ perMinute = Infinity, perVisitor = Infinity, concurrent = maxJobs } = {}) {
  let pending = 0;
  let window = 0;
  let started = 0;
  const visitors = new Map();
  return (req, res, next) => {
    const minute = Math.floor(Date.now() / 60_000);
    if (window !== minute) {
      window = minute;
      started = 0;
      visitors.clear();
    }
    const id = req.visitor?.id ?? '';
    const used = visitors.get(id) ?? 0;
    if (pending >= concurrent || started >= perMinute || used >= perVisitor) {
      res.set('Retry-After', '30');
      return next(new RequestError(429, 'The demo is busy. Try again in a moment.'));
    }
    pending++;
    started++;
    visitors.set(id, used + 1);
    res.once('close', () => { pending--; });
    next();
  };
}
