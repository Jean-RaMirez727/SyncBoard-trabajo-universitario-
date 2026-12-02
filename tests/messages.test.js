import test from 'node:test';
import assert from 'node:assert/strict';
import { parseClientMessage } from '../server/core/messages.js';
import { createBucket, takeToken } from '../server/core/rate-limit.js';

const parse = (obj) => parseClientMessage(typeof obj === 'string' ? obj : JSON.stringify(obj));

test('join válido: normaliza sala y nombre', () => {
  const r = parse({ type: 'join', room: ' ab12 ', name: ' Ana ' });
  assert.deepEqual(r, { ok: true, value: { type: 'join', room: 'AB12', name: 'Ana' } });
});

test('join inválido: propaga el error de sala o de nombre', () => {
  assert.equal(parse({ type: 'join', room: '../x', name: 'Ana' }).error.code, 'invalid_room_code');
  assert.equal(parse({ type: 'join', room: 'ROOM1', name: '<b>' }).error.code, 'invalid_user_name');
});

test('op y cursor válidos', () => {
  assert.equal(parse({ type: 'op', op: { opId: 'a' } }).value.type, 'op');
  assert.deepEqual(parse({ type: 'cursor', x: 1, y: 2 }).value, { type: 'cursor', x: 1, y: 2 });
});

const bad = [
  ['JSON roto', '{no es json'],
  ['arreglo', '[1,2]'],
  ['null', 'null'],
  ['tipo desconocido', { type: 'hack' }],
  ['sin tipo', { room: 'ROOM1' }],
  ['op no objeto', { type: 'op', op: 'x' }],
  ['cursor con NaN como texto', { type: 'cursor', x: 'a', y: 1 }],
  ['prototype pollution', '{"type":"__proto__"}'],
  ['constructor', { type: 'constructor' }],
];
for (const [name, input] of bad) {
  test(`rechaza (${name}) con invalid_message o error de validación`, () => {
    const r = parse(input);
    assert.equal(r.ok, false);
    assert.ok(typeof r.error.code === 'string');
  });
}

test('rechaza entradas que no son texto y mensajes enormes', () => {
  assert.equal(parseClientMessage(Buffer.from('x')).ok, false);
  assert.equal(parseClientMessage('x'.repeat(300000)).error.code, 'invalid_message');
});

test('cubeta de tokens: consume, se agota y se rellena (inmutable)', () => {
  const b0 = createBucket(3, 10, 0);
  let b = b0;
  const results = [];
  for (let i = 0; i < 4; i++) {
    const r = takeToken(b, 0);
    results.push(r.allowed);
    b = r.bucket;
  }
  assert.deepEqual(results, [true, true, true, false]);
  assert.equal(b0.tokens, 3, 'la cubeta original no cambia');
  assert.equal(takeToken(b, 200).allowed, true, 'tras 200 ms se rellenan 2 tokens');
  assert.equal(takeToken(createBucket(3, 10, 0), 99999).bucket.tokens, 2, 'nunca supera la capacidad');
});
