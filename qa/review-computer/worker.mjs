import page from './index.html';

const safeHeaders = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};

function respond(body, status, type = 'text/plain; charset=utf-8') {
  return new Response(body, { status, headers: { ...safeHeaders, 'content-type': type } });
}

async function authorized(request, expectedDigest) {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') || '');
  if (!match || !/^[a-f0-9]{64}$/.test(expectedDigest || '')) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(match[1])));
  const expected = Uint8Array.from(expectedDigest.match(/../g), byte => parseInt(byte, 16));
  return crypto.subtle.timingSafeEqual(digest, expected);
}

export default {
  async fetch(request, env) {
    const { pathname, search } = new URL(request.url);
    if (search) return respond('', 404);
    if (pathname === '/' && request.method === 'GET') {
      const response = respond(page, 200, 'text/html; charset=utf-8');
      response.headers.set('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src blob:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
      return response;
    }
    if (pathname === '/viewer.js' && request.method === 'GET') return env.ASSETS.fetch(request);
    if (pathname === '/foreground-microphone.mp4' && ['GET', 'HEAD'].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }
    if (pathname !== '/state' || !['GET', 'PUT'].includes(request.method)) return respond('', 404);
    const write = request.method === 'PUT';
    if (!await authorized(request, write ? env.WRITE_DIGEST : env.READ_DIGEST)) return respond('', 401);
    if (write) {
      const size = Number(request.headers.get('content-length'));
      if (!Number.isSafeInteger(size) || size < 20 || size > 160000) return respond('', 413);
    }
    const computer = env.REVIEW_COMPUTER.get(env.REVIEW_COMPUTER.idFromName('review-computer'));
    return computer.fetch(request);
  }
};

export class ReviewComputer {
  waitingReaders = new Set();

  async fetch(request) {
    if (request.method === 'PUT') {
      const sealed = await request.text();
      if (sealed.length > 160000 || !/^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{24,}$/.test(sealed)) return respond('', 400);
      this.sealed = sealed;
      this.lastSeen = Date.now();
      for (const notify of this.waitingReaders) notify(sealed);
      this.waitingReaders.clear();
      return respond(null, 204);
    }
    if (this.sealed && Date.now() - this.lastSeen <= 45000) return respond(this.sealed, 200);
    this.sealed = undefined;

    // Hibernation can clear memory between the computer's 12-second heartbeats.
    let notify;
    const nextHeartbeat = new Promise(resolve => { notify = resolve; });
    this.waitingReaders.add(notify);
    const timer = setTimeout(() => notify(null), 18000);
    try {
      const sealed = await nextHeartbeat;
      return sealed ? respond(sealed, 200) : respond('Review computer offline', 503);
    } finally {
      clearTimeout(timer);
      this.waitingReaders.delete(notify);
    }
  }
}
