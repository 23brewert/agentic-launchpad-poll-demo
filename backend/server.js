'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const PORT = Number(process.env.PORT || 8080);
const POLL_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_BODY = 10 * 1024;
const HEARTBEAT_MS = 25_000;

// ---------------------------------------------------------------------------
// Storage: Redis when the catalog injects REDIS_*, in-memory otherwise.
// Updates go through pub/sub so every replica pushes them to its own clients.
// ---------------------------------------------------------------------------

const updates = new EventEmitter();
updates.setMaxListeners(0);

function memoryStore() {
  const polls = new Map();
  return {
    name: 'memory',
    async ready() { return true; },
    async create(poll) { polls.set(poll.id, { poll, counts: poll.options.map(() => 0), voters: new Set() }); },
    async get(id) {
      const p = polls.get(id);
      return p ? { ...p.poll, counts: [...p.counts] } : null;
    },
    async vote(id, idx, voter) {
      const p = polls.get(id);
      if (!p) return { status: 'missing' };
      if (p.voters.has(voter)) return { status: 'duplicate', counts: [...p.counts] };
      p.voters.add(voter);
      p.counts[idx] += 1;
      updates.emit(id, [...p.counts]);
      return { status: 'ok', counts: [...p.counts] };
    },
    async close() {},
  };
}

function redisStore() {
  const { createClient } = require('redis');
  const options = {
    socket: {
      host: process.env.REDIS_HOST,
      port: Number(process.env.REDIS_PORT || 6379),
      reconnectStrategy: (retries) => Math.min(retries * 200, 5000),
    },
  };
  if (process.env.REDIS_PASSWORD) options.password = process.env.REDIS_PASSWORD;

  const client = createClient(options);
  const sub = client.duplicate();
  client.on('error', (err) => console.error('redis client error:', err.message));
  sub.on('error', (err) => console.error('redis subscriber error:', err.message));
  // Start-up order is not guaranteed on Launchpad: keep trying to reach Redis
  // in the background instead of exiting. Until then /healthz answers 503 and
  // API calls fail fast with 503, so the pod only gets traffic once it can serve.
  let connected = false;
  (async function connect(attempt = 1) {
    try {
      if (!client.isOpen) await client.connect();
      if (!sub.isOpen) await sub.connect();
      await sub.pSubscribe('poll:*:updates', (message, channel) => {
        const id = channel.slice('poll:'.length, -':updates'.length);
        try { updates.emit(id, JSON.parse(message)); } catch { /* ignore malformed */ }
      });
      connected = true;
      console.log('connected to redis');
    } catch (err) {
      const wait = Math.min(attempt * 500, 5000);
      console.error(`redis not reachable (attempt ${attempt}): ${err.message}; retrying in ${wait}ms`);
      await Promise.allSettled([client.isOpen && client.destroy(), sub.isOpen && sub.destroy()]);
      setTimeout(() => connect(attempt + 1), wait).unref();
    }
  })();

  const unavailable = () => Object.assign(new Error('Storage is starting up. Try again in a moment.'), { status: 503 });

  const k = (id, suffix) => `poll:${id}${suffix ? ':' + suffix : ''}`;

  async function counts(id, n) {
    const raw = await client.hGetAll(k(id, 'counts'));
    return Array.from({ length: n }, (_, i) => Number(raw[i] || 0));
  }

  return {
    name: 'redis',
    async ready() { return connected && client.isReady && sub.isReady && (await client.ping()) === 'PONG'; },
    async create(poll) {
      if (!connected) throw unavailable();
      await client.multi()
        .set(k(poll.id), JSON.stringify(poll), { EX: POLL_TTL_SECONDS })
        .hSet(k(poll.id, 'counts'), Object.fromEntries(poll.options.map((_, i) => [i, 0])))
        .expire(k(poll.id, 'counts'), POLL_TTL_SECONDS)
        .exec();
    },
    async get(id) {
      if (!connected) throw unavailable();
      const raw = await client.get(k(id));
      if (!raw) return null;
      const poll = JSON.parse(raw);
      return { ...poll, counts: await counts(id, poll.options.length) };
    },
    async vote(id, idx, voter) {
      if (!connected) throw unavailable();
      const raw = await client.get(k(id));
      if (!raw) return { status: 'missing' };
      const poll = JSON.parse(raw);
      const added = await client.sAdd(k(id, 'voters'), voter);
      if (added === 0) return { status: 'duplicate', counts: await counts(id, poll.options.length) };
      await client.multi()
        .expire(k(id, 'voters'), POLL_TTL_SECONDS)
        .hIncrBy(k(id, 'counts'), String(idx), 1)
        .exec();
      const c = await counts(id, poll.options.length);
      await client.publish(k(id, 'updates'), JSON.stringify(c));
      return { status: 'ok', counts: c };
    },
    async close() { await Promise.allSettled([sub.isOpen && sub.quit(), client.isOpen && client.quit()]); },
  };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    ...securityHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function voterId(req, res) {
  const m = /(?:^|;\s*)vid=([A-Za-z0-9_-]{16,64})/.exec(req.headers.cookie || '');
  if (m) return m[1];
  const id = crypto.randomBytes(16).toString('base64url');
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `vid=${id}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${POLL_TTL_SECONDS}${secure}`);
  return id;
}

function cleanText(v, max) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

const sseClients = new Set();

function createServer(store) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    // The ingress routes /api/* here. Accept paths with or without that prefix
    // so the service works whether or not the ingress strips it.
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'api') parts.shift();

    try {
      if (req.method === 'GET' && parts.length === 1 && parts[0] === 'healthz') {
        const ok = await store.ready().catch(() => false);
        return send(res, ok ? 200 : 503, { ok, store: store.name });
      }

      if (parts[0] !== 'polls') return send(res, 404, { error: 'Not found' });

      // POST /api/polls
      if (parts.length === 1 && req.method === 'POST') {
        const body = await readJson(req);
        const question = cleanText(body.question, 200);
        const options = Array.isArray(body.options)
          ? [...new Set(body.options.map((o) => cleanText(o, 100)).filter(Boolean))]
          : [];
        if (!question) return send(res, 400, { error: 'Question is required.' });
        if (options.length < 2 || options.length > 8) return send(res, 400, { error: 'Give between 2 and 8 different options.' });
        const poll = { id: crypto.randomBytes(6).toString('base64url'), question, options, createdAt: new Date().toISOString() };
        await store.create(poll);
        return send(res, 201, { id: poll.id });
      }

      const id = parts[1];
      if (!id || !/^[A-Za-z0-9_-]{4,32}$/.test(id)) return send(res, 404, { error: 'Poll not found.' });

      // GET /api/polls/:id
      if (parts.length === 2 && req.method === 'GET') {
        const poll = await store.get(id);
        return poll ? send(res, 200, poll) : send(res, 404, { error: 'Poll not found.' });
      }

      // POST /api/polls/:id/vote
      if (parts.length === 3 && parts[2] === 'vote' && req.method === 'POST') {
        const voter = voterId(req, res);
        const body = await readJson(req);
        const poll = await store.get(id);
        if (!poll) return send(res, 404, { error: 'Poll not found.' });
        const idx = Number(body.option);
        if (!Number.isInteger(idx) || idx < 0 || idx >= poll.options.length) return send(res, 400, { error: 'Unknown option.' });
        const result = await store.vote(id, idx, voter);
        if (result.status === 'missing') return send(res, 404, { error: 'Poll not found.' });
        if (result.status === 'duplicate') return send(res, 409, { error: 'You already voted in this poll.', counts: result.counts });
        return send(res, 200, { counts: result.counts });
      }

      // GET /api/polls/:id/stream  (Server-Sent Events)
      if (parts.length === 3 && parts[2] === 'stream' && req.method === 'GET') {
        const poll = await store.get(id);
        if (!poll) return send(res, 404, { error: 'Poll not found.' });
        res.writeHead(200, {
          ...securityHeaders,
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const push = (counts) => res.write(`event: counts\ndata: ${JSON.stringify(counts)}\n\n`);
        push(poll.counts);
        const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
        updates.on(id, push);
        const client = { res, close: () => res.end() };
        sseClients.add(client);
        req.on('close', () => {
          clearInterval(heartbeat);
          updates.off(id, push);
          sseClients.delete(client);
        });
        return;
      }

      return send(res, 405, { error: 'Method not allowed' });
    } catch (err) {
      if (err.status) return send(res, err.status, { error: err.message });
      console.error('request failed:', err);
      if (!res.headersSent) send(res, 500, { error: 'Something went wrong.' });
      else res.end();
    }
  });
}

async function main() {
  const store = process.env.REDIS_HOST ? redisStore() : memoryStore();
  const server = createServer(store);
  server.listen(PORT, '0.0.0.0', () => console.log(`live polling API listening on :${PORT} (store: ${store.name})`));

  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received, shutting down`);
    for (const c of sseClients) c.close();
    server.close(async () => { await store.close(); process.exit(0); });
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (require.main === module) {
  main().catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { createServer, memoryStore };
