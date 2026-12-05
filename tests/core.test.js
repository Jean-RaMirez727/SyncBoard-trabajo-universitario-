import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomState, applyOperation, snapshotOf } from '../server/core/operations.js';
import { validateRoomCode, validateUserName } from '../server/core/validation.js';
import { joinUser, leaveUser, moveCursor, listUsers, emptyPresence } from '../server/core/presence.js';
import { pipeResult, ok, err } from '../server/core/result.js';
import { LIMITS } from '../shared/protocol.js';

const ana = { id: 'c1', name: 'Ana' };
const luis = { id: 'c2', name: 'Luis' };
const rectPayload = () => ({ type: 'rect', props: { x: 10, y: 20, w: 100, h: 50, color: '#ff0000' } });
const create = (elementId = 'e1', payload = rectPayload()) => ({ opId: `o-${elementId}`, kind: 'create', elementId, payload });
const run = (state, op, user = ana, at = 1000) => applyOperation(state, op, { user, at });
const fresh = () => createRoomState('ROOM1');
const created = () => run(fresh(), create()).value.state;

test('crear: versiona, registra autor e historial', () => {
  const r = run(fresh(), create());
  assert.equal(r.ok, true);
  const { state, applied } = r.value;
  assert.equal(state.seq, 1);
  assert.equal(state.elements.e1.version, 1);
  assert.equal(state.elements.e1.createdBy, 'Ana');
  assert.deepEqual(state.history[0], { seq: 1, opId: 'o-e1', kind: 'create', elementId: 'e1', by: 'Ana', at: 1000, elementVersion: 1, conflict: false });
  assert.equal(applied.origin, 'c1');
});

test('inmutabilidad: el estado anterior no se modifica', () => {
  const before = fresh();
  const snapshot = structuredClone(before);
  const r = run(before, create());
  assert.deepEqual(before, snapshot);
  assert.notEqual(r.value.state, before);
  assert.notEqual(r.value.state.elements, before.elements);
  assert.ok(Object.isFrozen(r.value.state.elements.e1));
});

test('mover: cambia posición, conserva el resto e incrementa versión', () => {
  const r = run(created(), { opId: 'o2', kind: 'move', elementId: 'e1', payload: { x: 300, y: 400 } }, luis, 2000);
  const el = r.value.state.elements.e1;
  assert.deepEqual([el.props.x, el.props.y, el.props.w], [300, 400, 100]);
  assert.equal(el.version, 2);
  assert.equal(el.updatedBy, 'Luis');
});

test('actualizar: aplica propiedades parciales válidas', () => {
  const r = run(created(), { opId: 'o2', kind: 'update', elementId: 'e1', payload: { props: { color: '#00ff00' } } });
  assert.equal(r.value.state.elements.e1.props.color, '#00ff00');
  assert.equal(r.value.state.elements.e1.props.w, 100);
});

test('eliminar: quita el elemento y deja rastro en el historial', () => {
  const r = run(created(), { opId: 'o2', kind: 'delete', elementId: 'e1' });
  assert.equal(Object.keys(r.value.state.elements).length, 0);
  assert.equal(r.value.state.history.at(-1).kind, 'delete');
  assert.equal(r.value.applied.element, null);
  assert.deepEqual(snapshotOf(r.value.state).elements, []);
});

const rejects = [
  ['crear duplicado', (s) => run(s, create()), 'element_exists'],
  ['mover inexistente', (s) => run(s, { opId: 'o', kind: 'move', elementId: 'zz', payload: { x: 1, y: 1 } }), 'element_not_found'],
  ['eliminar inexistente', (s) => run(s, { opId: 'o', kind: 'delete', elementId: 'zz' }), 'element_not_found'],
  ['operación desconocida', (s) => run(s, { opId: 'o', kind: 'explode', elementId: 'e9' }), 'unknown_kind'],
  ['coordenada NaN', (s) => run(s, create('e2', { type: 'rect', props: { ...rectPayload().props, x: NaN } })), 'invalid_payload'],
  ['coordenada fuera de rango', (s) => run(s, create('e2', { type: 'rect', props: { ...rectPayload().props, x: 1e9 } })), 'invalid_payload'],
  ['propiedad no permitida', (s) => run(s, create('e2', { type: 'rect', props: { ...rectPayload().props, evil: 1 } })), 'invalid_payload'],
  ['tipo de elemento desconocido', (s) => run(s, create('e2', { type: 'triangle', props: {} })), 'invalid_payload'],
  ['faltan propiedades', (s) => run(s, create('e2', { type: 'rect', props: { x: 1, y: 1 } })), 'invalid_payload'],
  ['update con valor inválido', (s) => run(s, { opId: 'o', kind: 'update', elementId: 'e1', payload: { props: { color: 'rojo' } } }), 'invalid_payload'],
  ['operación nula', (s) => applyOperation(s, null, { user: ana, at: 1 }), 'invalid_operation'],
  ['elementId malicioso', (s) => run(s, { opId: 'o', kind: 'delete', elementId: '../x' }), 'invalid_operation'],
  ['baseVersion inválida', (s) => run(s, { opId: 'o', kind: 'delete', elementId: 'e1', baseVersion: -1 }), 'invalid_operation'],
  ['usuario inválido', (s) => applyOperation(s, create('e2'), { user: { id: 'c9', name: '' }, at: 1 }), 'invalid_context'],
];
for (const [name, attempt, code] of rejects) {
  test(`rechaza (${name}) con error explícito ${code}`, () => {
    const r = attempt(created());
    assert.equal(r.ok, false);
    assert.equal(r.error.code, code);
  });
}

test('conflicto: última modificación aceptada gana y se marca', () => {
  let state = created(); // e1 v1
  const a = run(state, { opId: 'oa', kind: 'update', elementId: 'e1', baseVersion: 1, payload: { props: { color: '#111111' } } }, ana, 2000);
  assert.equal(a.value.applied.conflict, false);
  state = a.value.state; // v2
  const l = run(state, { opId: 'ol', kind: 'update', elementId: 'e1', baseVersion: 1, payload: { props: { color: '#222222' } } }, luis, 2001);
  assert.equal(l.ok, true);
  assert.equal(l.value.applied.conflict, true);
  assert.deepEqual(l.value.applied.overwrote, { version: 2, by: 'Ana' });
  const final = l.value.state.elements.e1;
  assert.equal(final.props.color, '#222222');
  assert.equal(final.version, 3);
  assert.equal(l.value.state.history.at(-1).conflict, true);
});

test('determinismo: repetir la misma secuencia produce el mismo estado', () => {
  const ops = [
    [create('a'), ana, 1],
    [create('b'), luis, 2],
    [{ opId: 'm1', kind: 'move', elementId: 'a', payload: { x: 5, y: 6 } }, luis, 3],
    [{ opId: 'd1', kind: 'delete', elementId: 'b' }, ana, 4],
  ];
  const fold = () => ops.reduce((s, [op, user, at]) => run(s, op, user, at).value.state, fresh());
  assert.deepEqual(fold(), fold());
});

test('historial acotado a HISTORY_MAX', () => {
  let s = created();
  for (let i = 0; i < LIMITS.HISTORY_MAX + 5; i++) {
    s = run(s, { opId: `m${i}`, kind: 'move', elementId: 'e1', payload: { x: i, y: i } }).value.state;
  }
  assert.equal(s.history.length, LIMITS.HISTORY_MAX);
  assert.equal(s.seq, LIMITS.HISTORY_MAX + 6);
});

test('validadores de sala y usuario', () => {
  assert.equal(validateRoomCode(' ab12 ').value, 'AB12');
  for (const bad of ['x', 'ab', '../etc', 'ABCDEFGHI', 42, null]) assert.equal(validateRoomCode(bad).ok, false);
  assert.equal(validateUserName(' Ana_1 ').value, 'Ana_1');
  for (const bad of ['', '   ', '<script>', 'x'.repeat(21), 7]) assert.equal(validateUserName(bad).ok, false);
});

test('pipeResult: compone pasos y se detiene en el primer error', () => {
  let called = false;
  const f = pipeResult((n) => ok(n + 1), () => err('x', 'falla'), () => { called = true; return ok(0); });
  assert.deepEqual(f(1), { ok: false, error: { code: 'x', message: 'falla' } });
  assert.equal(called, false);
  assert.deepEqual(pipeResult((n) => ok(n + 1), (n) => ok(n * 2))(1), { ok: true, value: 4 });
});

test('presencia: unir, mover cursor, salir (inmutable)', () => {
  const p0 = emptyPresence();
  const p1 = joinUser(p0, ana, 1);
  const p2 = moveCursor(p1, 'c1', 10, 20);
  assert.deepEqual(p0, { users: {} });
  assert.deepEqual(p2.users.c1.cursor, { x: 10, y: 20 });
  assert.equal(moveCursor(p2, 'fantasma', 1, 1), p2);
  assert.equal(moveCursor(p2, 'c1', NaN, 1), p2);
  assert.deepEqual(listUsers(leaveUser(p2, 'c1')), []);
});
