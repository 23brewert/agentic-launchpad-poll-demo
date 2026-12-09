'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createServer, memoryStore } = require('../server.js');

let server;
let base;

before(async () => {
  server = createServer(memoryStore());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

const post = (path, body, headers = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function newPoll(options = ['Yes', 'No']) {
  const res = await post('/api/polls', { question: 'Ship it?', options });
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

test('health check answers under /api and at the root', async () => {
  for (const path of ['/api/healthz', '/healthz']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.deepEqual(await res.json(), { ok: true, store: 'memory' });
  }
});

test('creates a poll and reads it back with zero counts', async () => {
  const id = await newPoll(['A', 'B', 'C']);
  const res = await fetch(`${base}/api/polls/${id}`);
  const poll = await res.json();
  assert.equal(poll.question, 'Ship it?');
  assert.deepEqual(poll.options, ['A', 'B', 'C']);
  assert.deepEqual(poll.counts, [0, 0, 0]);
});

test('rejects invalid polls', async () => {
  assert.equal((await post('/api/polls', { question: '', options: ['a', 'b'] })).status, 400);
  assert.equal((await post('/api/polls', { question: 'q', options: ['a'] })).status, 400);
  assert.equal((await post('/api/polls', { question: 'q', options: ['a', 'a'] })).status, 400, 'duplicates collapse to one');
  assert.equal((await post('/api/polls', { question: 'q', options: Array.from({ length: 9 }, (_, i) => `o${i}`) })).status, 400);
  const bad = await fetch(`${base}/api/polls`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' });
  assert.equal(bad.status, 400);
});

test('counts one vote per voter', async () => {
  const id = await newPoll();
  const first = await post(`/api/polls/${id}/vote`, { option: 1 });
  assert.equal(first.status, 200);
  assert.deepEqual((await first.json()).counts, [0, 1]);

  const cookie = first.headers.get('set-cookie').split(';')[0];
  assert.match(first.headers.get('set-cookie'), /Path=\/api; HttpOnly/);
  const again = await post(`/api/polls/${id}/vote`, { option: 0 }, { Cookie: cookie });
  assert.equal(again.status, 409);
  assert.deepEqual((await again.json()).counts, [0, 1]);

  const other = await post(`/api/polls/${id}/vote`, { option: 0 });
  assert.deepEqual((await other.json()).counts, [1, 1]);
});

test('rejects unknown options and polls', async () => {
  const id = await newPoll();
  assert.equal((await post(`/api/polls/${id}/vote`, { option: 5 })).status, 400);
  assert.equal((await post('/api/polls/doesnotexist/vote', { option: 0 })).status, 404);
  assert.equal((await fetch(`${base}/api/polls/doesnotexist`)).status, 404);
  assert.equal((await fetch(`${base}/api/nothing`)).status, 404);
});

test('streams live counts to subscribers', async () => {
  const id = await newPoll();
  const ac = new AbortController();
  const res = await fetch(`${base}/api/polls/${id}/stream`, { signal: ac.signal });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const readUntil = async (needle) => {
    while (!text.includes(needle)) text += decoder.decode((await reader.read()).value);
  };

  await readUntil('data: [0,0]');
  await post(`/api/polls/${id}/vote`, { option: 0 });
  await readUntil('data: [1,0]');
  ac.abort();
});
