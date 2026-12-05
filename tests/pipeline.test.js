import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomPipeline, guard } from '../server/rx/room-pipeline.js';

const ana = { id: 'c1', name: 'Ana' };
const luis = { id: 'c2', name: 'Luis' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clock = () => 5000;
const rect = (id) => ({
  type: 'op', user: ana,
  op: { opId: `o-${id}`, kind: 'create', elementId: id, payload: { type: 'rect', props: { x: 1, y: 2, w: 10, h: 10, color: '#abcdef' } } },
});
const collect = (obs$) => {
  const out = [];
  const sub = obs$.subscribe((v) => out.push(v));
  return { out, sub };
};

test('código de sala inválido lanza RangeError', () => {
  assert.throws(() => createRoomPipeline({ code: '../x' }), RangeError);
});

test('operación válida: se difunde, versiona y cuenta en métricas', () => {
  const room = createRoomPipeline({ code: 'room1', clock });
  const applied = collect(room.applied$);
  room.push(rect('e1'));
  room.push({ type: 'op', user: luis, op: { opId: 'o2', kind: 'move', elementId: 'e1', payload: { x: 9, y: 9 } } });
  assert.deepEqual(applied.out.map((e) => e.seq), [1, 2]);
  assert.equal(applied.out[1].by, 'Luis');
  assert.equal(room.getState().elements.e1.props.x, 9);
  assert.equal(room.getMetrics().accepted, 2);
  assert.equal(room.getMetrics().byKind.create, 1);
  room.dispose();
});

test('operación inválida: rechazo dirigido al emisor, estado intacto', () => {
  const room = createRoomPipeline({ code: 'ROOM1', clock });
  const rejected = collect(room.rejected$);
  room.push({ type: 'op', user: luis, op: { opId: 'bad', kind: 'move', elementId: 'nope', payload: { x: 1, y: 1 } } });
  assert.equal(rejected.out.length, 1);
  assert.equal(rejected.out[0].to, 'c2');
  assert.equal(rejected.out[0].opId, 'bad');
  assert.equal(rejected.out[0].error.code, 'element_not_found');
  assert.equal(room.getState().seq, 0);
  assert.equal(room.getMetrics().byError.element_not_found, 1);
  room.dispose();
});

test('mensajes malformados no rompen el flujo', () => {
  const room = createRoomPipeline({ code: 'ROOM1', clock });
  const applied = collect(room.applied$);
  room.push({ type: 'op', user: null, op: null });
  room.push({ type: 'op' });
  assert.equal(room.push(null), false);
  room.push(rect('ok1'));
  assert.equal(applied.out.length, 1);
  assert.equal(room.getMetrics().rejected, 2);
  room.dispose();
});

test('aislamiento: dos salas no comparten estado ni eventos', () => {
  const a = createRoomPipeline({ code: 'AAAA', clock });
  const b = createRoomPipeline({ code: 'BBBB', clock });
  const evB = collect(b.applied$);
  a.push(rect('solo-a'));
  assert.equal(Object.keys(a.getState().elements).length, 1);
  assert.equal(Object.keys(b.getState().elements).length, 0);
  assert.equal(evB.out.length, 0);
  a.dispose();
  b.dispose();
});

test('conflicto a través del pipeline: se marca y se cuenta', () => {
  const room = createRoomPipeline({ code: 'ROOM1', clock });
  const applied = collect(room.applied$);
  room.push(rect('e1'));
  const upd = (user, id, color) => ({ type: 'op', user, op: { opId: id, kind: 'update', elementId: 'e1', baseVersion: 1, payload: { props: { color } } } });
  room.push(upd(ana, 'oa', '#111111'));
  room.push(upd(luis, 'ol', '#222222'));
  assert.equal(applied.out[2].conflict, true);
  assert.equal(room.getState().elements.e1.props.color, '#222222');
  assert.equal(room.getMetrics().conflicts, 1);
  room.dispose();
});

test('presencia: join inmediato, ráfaga de cursores limitada y operaciones sin pérdida', async () => {
  const room = createRoomPipeline({ code: 'ROOM1', clock, cursorThrottleMs: 40 });
  const presence = collect(room.presence$);
  const applied = collect(room.applied$);
  room.push({ type: 'join', user: ana });
  assert.equal(presence.out[0].type, 'presence');
  assert.deepEqual(room.getSnapshot().users.map((u) => u.name), ['Ana']);

  for (let i = 0; i < 30; i++) {
    room.push({ type: 'cursor', userId: 'c1', x: i, y: i });
    room.push(rect(`e${i}`));
  }
  await sleep(150);

  const cursors = presence.out.filter((e) => e.type === 'cursor');
  assert.ok(cursors.length >= 1 && cursors.length < 30, `cursores emitidos: ${cursors.length}`);
  assert.equal(cursors.at(-1).x, 29, 'la última posición no se pierde (trailing)');
  assert.equal(applied.out.length, 30, 'ninguna operación de edición se pierde');
  room.dispose();
});

test('salida de usuario: actualiza presencia y libera su grupo de cursores', () => {
  const room = createRoomPipeline({ code: 'ROOM1', clock });
  room.push({ type: 'join', user: ana });
  room.push({ type: 'leave', userId: 'c1' });
  assert.deepEqual(room.getSnapshot().users, []);
  room.dispose();
});

test('dispose: completa los flujos, ignora nuevos mensajes y es idempotente', () => {
  const room = createRoomPipeline({ code: 'ROOM1', clock });
  let completed = 0;
  room.applied$.subscribe({ complete: () => completed++ });
  room.presence$.subscribe({ complete: () => completed++ });
  room.dispose();
  room.dispose();
  assert.equal(completed, 2);
  assert.equal(room.isDisposed(), true);
  assert.equal(room.push(rect('tarde')), false);
});

test('guard: devuelve el resultado del reductor, y el valor de respaldo si lanza', () => {
  const sum = guard((acc, n) => acc + n, (acc) => acc);
  assert.equal(sum(1, 2), 3);
  const broken = guard(() => { throw new Error('fallo'); }, (acc) => `respaldo:${acc}`);
  assert.equal(broken('x', 1), 'respaldo:x');
});

test('un mensaje envenenado no mata el flujo de presencia: la sala sigue funcionando', () => {
  const room = createRoomPipeline({ code: 'ROOM1', clock });
  const { out } = collect(room.presence$);
  room.push({ type: 'join', user: null }); // lanza dentro del reductor (user.id sobre null)
  room.push({ type: 'join', user: ana });  // sin la protección, el flujo ya estaba cerrado
  assert.deepEqual(room.getSnapshot().users.map((u) => u.name), ['Ana']);
  assert.equal(out.length, 1);
  assert.equal(out[0].users[0].name, 'Ana');
  room.dispose();
});
