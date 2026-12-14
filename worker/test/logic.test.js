import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Limiter, normaliseIce, sha256, validPin, validRoom, validVid } from '../src/logic.js';

test('validators', () => {
  assert.ok(validRoom('abcdefghijkmnpqrstu2'));
  assert.ok(!validRoom('../etc'));
  assert.ok(validVid('a'.repeat(24)));
  assert.ok(!validVid('short'));
  assert.ok(validPin('123456'));
  assert.ok(!validPin('12345'));
});

test('limiter', () => {
  const l = new Limiter(2, 1000);
  assert.ok(l.allow('ip', 0)); assert.ok(l.allow('ip', 10)); assert.ok(!l.allow('ip', 20)); assert.ok(l.allow('ip', 1500));
});

test('ice shapes', () => {
  assert.deepEqual(normaliseIce({ iceServers: { urls: 'turn:a', username: 'u', credential: 'c' } }), [{ urls: ['turn:a'], username: 'u', credential: 'c' }]);
  assert.deepEqual(normaliseIce({ iceServers: [{ urls: ['stun:b'] }] }), [{ urls: ['stun:b'] }]);
  assert.deepEqual(normaliseIce({}), []);
});

test('sha256', async () => {
  assert.equal(await sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
