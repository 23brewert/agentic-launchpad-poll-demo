import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createPoll, getPoll, vote, streamUrl } from '../src/api.js';

let calls;
let reply;

beforeEach(() => {
  calls = [];
  reply = { status: 200, body: {} };
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, ...options });
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json: async () => reply.body,
    };
  };
});

test('createPoll posts JSON to the same-origin /api path', async () => {
  reply = { status: 201, body: { id: 'abc123' } };
  assert.deepEqual(await createPoll('Lunch?', ['Pizza', 'Tacos']), { id: 'abc123' });
  assert.equal(calls[0].url, '/api/polls');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].body), { question: 'Lunch?', options: ['Pizza', 'Tacos'] });
});

test('getPoll and vote encode the poll id', async () => {
  await getPoll('a/b');
  assert.equal(calls[0].url, '/api/polls/a%2Fb');
  await vote('x y', 2);
  assert.equal(calls[1].url, '/api/polls/x%20y/vote');
  assert.deepEqual(JSON.parse(calls[1].body), { option: 2 });
});

test('errors carry the server message, status and body', async () => {
  reply = { status: 409, body: { error: 'You already voted in this poll.', counts: [1, 0] } };
  await assert.rejects(vote('abc', 0), (err) => {
    assert.equal(err.message, 'You already voted in this poll.');
    assert.equal(err.status, 409);
    assert.deepEqual(err.data.counts, [1, 0]);
    return true;
  });
});

test('errors without a JSON body still have a useful message', async () => {
  reply = { status: 502, body: undefined };
  globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('not json'); } });
  await assert.rejects(getPoll('abc'), /Request failed \(502\)/);
});

test('streamUrl points at the SSE endpoint', () => {
  assert.equal(streamUrl('abc'), '/api/polls/abc/stream');
});
