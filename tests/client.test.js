import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createAckTracker, AckTimeoutError, OpRejectedError } from '../client/js/ack.js';
import { emptyBoard, applyEvent, detectGap, orderedElements, collapseHistory } from '../client/js/state.js';
import { hitTest, toRelativeStroke, decimate, normalizeRect, boundsOf, textColorFor } from '../client/js/geometry.js';
import { createConnection } from '../client/js/net.js';
import { createSyncServer } from '../server/shell/server.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, ms = 3000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('Condición no cumplida a tiempo');
    await sleep(10);
  }
};

// ---------- ack con tiempo límite (reloj falso) ----------
const fakeTimers = () => {
  let id = 0;
  const timers = new Map();
  return {
    setTimer: (fn, ms) => {
      timers.set(++id, { fn, ms });
      return id;
    },
    clearTimer: (i) => timers.delete(i),
    fire: (i) => {
      const t = timers.get(i);
      timers.delete(i);
      t.fn();
    },
    count: () => timers.size,
    first: () => [...timers.keys()][0],
  };
};

test('ack: se resuelve al confirmar y libera su temporizador', async () => {
  const ft = fakeTimers();
  const tr = createAckTracker(ft);
  const p = tr.track('o1', 5000);
  assert.equal(tr.size(), 1);
  tr.confirm('o1', { seq: 1 });
  assert.deepEqual(await p, { seq: 1 });
  assert.equal(tr.size(), 0);
  assert.equal(ft.count(), 0);
});

test('ack: vence el tiempo -> AckTimeoutError', async () => {
  const ft = fakeTimers();
  const tr = createAckTracker(ft);
  const p = tr.track('o1', 5000);
  ft.fire(ft.first());
  await assert.rejects(p, (e) => e instanceof AckTimeoutError && e.opId === 'o1');
  assert.equal(tr.size(), 0);
});

test('ack: rechazo del servidor y caída de la conexión', async () => {
  const tr = createAckTracker(fakeTimers());
  const a = tr.track('a', 100);
  const b = tr.track('b', 100);
  tr.fail('a', new OpRejectedError({ code: 'element_not_found', message: 'no existe' }));
  await assert.rejects(a, (e) => e.code === 'element_not_found');
  tr.failAll(new Error('Conexión perdida'));
  await assert.rejects(b, /Conexión perdida/);
  assert.equal(tr.confirm('desconocida', 1), false);
});

test('ack con reloj real: expira a los 30 ms', async () => {
  const tr = createAckTracker();
  const t0 = Date.now();
  await assert.rejects(tr.track('x', 30), AckTimeoutError);
  assert.ok(Date.now() - t0 >= 25);
});

// ---------- estado local puro ----------
const el = (id, extra = {}) => ({ id, type: 'rect', props: { x: 0, y: 0, w: 10, h: 10, color: '#000000' }, version: 1, createdAt: 1, ...extra });
const applied = (seq, id, element) => ({ type: 'applied', seq, opId: `o${seq}`, kind: 'create', elementId: id, element, by: 'Ana', at: 1, elementVersion: 1, conflict: false });

test('estado: snapshot reemplaza todo y applied versiona sin mutar', () => {
  const b0 = emptyBoard();
  const b1 = applyEvent(b0, { type: 'snapshot', seq: 2, elements: [el('a'), el('b')], history: [], users: [{ id: 'u1', name: 'Ana' }] });
  assert.deepEqual(Object.keys(b1.elements), ['a', 'b']);
  assert.equal(b1.seq, 2);
  const b2 = applyEvent(b1, applied(3, 'c', el('c')));
  assert.equal(Object.keys(b1.elements).length, 2, 'inmutable');
  assert.equal(Object.keys(b2.elements).length, 3);
  const b3 = applyEvent(b2, { ...applied(4, 'a', null), kind: 'delete' });
  assert.deepEqual(Object.keys(b3.elements), ['b', 'c']);
  assert.equal(b3.history.at(-1).kind, 'delete');
});

test('estado: ignora eventos viejos y detecta huecos', () => {
  const b = applyEvent(emptyBoard(), { type: 'snapshot', seq: 5, elements: [], history: [], users: [] });
  assert.equal(applyEvent(b, applied(5, 'x', el('x'))), b);
  assert.equal(detectGap(b, applied(7, 'x', el('x'))), true);
  assert.equal(detectGap(b, applied(6, 'x', el('x'))), false);
});

test('estado: presencia limpia cursores de usuarios que se fueron; eventos desconocidos no cambian nada', () => {
  let b = applyEvent(emptyBoard(), { type: 'snapshot', seq: 0, elements: [], history: [], users: [{ id: 'u1' }, { id: 'u2' }] });
  b = applyEvent(b, { type: 'cursor', userId: 'u2', x: 1, y: 2 });
  assert.deepEqual(b.cursors.u2, { x: 1, y: 2 });
  b = applyEvent(b, { type: 'presence', users: [{ id: 'u1' }] });
  assert.deepEqual(b.cursors, {});
  assert.equal(applyEvent(b, { type: 'raro' }), b);
  assert.equal(applyEvent(b, null), b);
});

test('estado: orden de dibujo estable', () => {
  const b = applyEvent(emptyBoard(), { type: 'snapshot', seq: 0, history: [], users: [], elements: [el('z', { createdAt: 1 }), el('a', { createdAt: 2 }), el('m', { createdAt: 1 })] });
  assert.deepEqual(orderedElements(b).map((e) => e.id), ['m', 'z', 'a']);
});

test('estado: el historial agrupa movimientos consecutivos del mismo usuario y elemento', () => {
  const h = (seq, by, kind, elementId, conflict = false) => ({ seq, by, kind, elementId, at: seq, conflict });
  const out = collapseHistory([h(1, 'Ana', 'create', 'a'), h(2, 'Ana', 'move', 'a'), h(3, 'Ana', 'move', 'a', true), h(4, 'Ana', 'move', 'a'), h(5, 'Luis', 'move', 'a'), h(6, 'Ana', 'move', 'b')]);
  assert.deepEqual(out.map((e) => [e.by, e.kind, e.elementId, e.count, e.conflict]), [
    ['Ana', 'create', 'a', 1, false],
    ['Ana', 'move', 'a', 3, true],
    ['Luis', 'move', 'a', 1, false],
    ['Ana', 'move', 'b', 1, false],
  ]);
});

// ---------- geometría ----------
test('geometría: clic sobre rectángulo, elipse, trazo y nota; el último dibujado gana', () => {
  const rect = el('r', { props: { x: 100, y: 100, w: 50, h: 50, color: '#000000' } });
  const ell = el('e', { type: 'ellipse', props: { x: 300, y: 300, w: 100, h: 60, color: '#000000' } });
  const stroke = el('s', { type: 'stroke', props: { x: 10, y: 10, points: [[0, 0], [100, 0]], color: '#000000', width: 4 } });
  const note = el('n', { type: 'note', props: { x: 500, y: 500, text: 'hola', color: '#ffee00' } });
  const all = [rect, ell, stroke, note];
  assert.equal(hitTest(all, 120, 120).id, 'r');
  assert.equal(hitTest(all, 350, 330).id, 'e');
  assert.equal(hitTest(all, 302, 301), null, 'esquina de la caja, fuera de la elipse');
  assert.equal(hitTest(all, 60, 12).id, 's');
  assert.equal(hitTest(all, 60, 60), null);
  assert.equal(hitTest(all, 600, 560).id, 'n');
  const encima = el('r2', { props: { x: 100, y: 100, w: 50, h: 50, color: '#111111' } });
  assert.equal(hitTest([rect, encima], 120, 120).id, 'r2');
  assert.deepEqual(boundsOf(note), { x: 500, y: 500, w: 180, h: 100 });
});

test('geometría: trazos relativos, decimación y rectángulo normalizado', () => {
  const rel = toRelativeStroke([[10.04, 20.06], [15, 25], [30, 40]]);
  assert.deepEqual([rel.x, rel.y], [10, 20.1]);
  assert.deepEqual(rel.points[0], [0, 0]);
  const many = Array.from({ length: 5000 }, (_, i) => [i, i]);
  const dec = decimate(many, 2000);
  assert.ok(dec.length <= 2000);
  assert.deepEqual(dec.at(-1), [4999, 4999], 'conserva el último punto');
  assert.ok(toRelativeStroke(many).points.length <= 2000);
  assert.deepEqual(normalizeRect(50, 80, 10, 20), { x: 10, y: 20, w: 40, h: 60 });
  assert.equal(normalizeRect(5, 5, 5, 5).w, 1);
  assert.equal(textColorFor('#ffffff'), '#1b1b1f');
  assert.equal(textColorFor('#000000'), '#ffffff');
});

// ---------- red del cliente contra el servidor real ----------
const servers = new Set();
after(async () => {
  for (const s of servers) await s.stop();
});
const boot = async (opts = {}) => {
  const server = createSyncServer({ port: 0, heartbeatMs: 60000, ...opts });
  servers.add(server);
  const { port } = await server.start();
  return { server, url: `ws://127.0.0.1:${port}/ws` };
};

const createRectOp = (id) => ({ opId: `op-${id}`, kind: 'create', elementId: id, payload: { type: 'rect', props: { x: 1, y: 2, w: 10, h: 10, color: '#112233' } } });

test('red: sendOp se confirma con el evento applied propio y rechazos llegan como OpRejectedError', async () => {
  const { url } = await boot();
  const events = [];
  const c = createConnection({ url, room: 'ROOM1', name: 'Ana', onEvent: (e) => events.push(e) });
  await until(() => c.status() === 'online');
  const ack = await c.sendOp(createRectOp('e1'));
  assert.equal(ack.seq, 1);
  assert.equal(ack.origin, c.userId());
  await assert.rejects(c.sendOp({ opId: 'bad', kind: 'move', elementId: 'zzz', payload: { x: 1, y: 1 } }), (e) => e instanceof OpRejectedError && e.code === 'element_not_found');
  assert.equal(c.pending(), 0);
  c.close();
});

test('red: ingreso rechazado (código inválido) no reintenta y avisa el estado', async () => {
  const { url } = await boot();
  const statuses = [];
  const c = createConnection({ url, room: '../x', name: 'Ana', onStatus: (s, d) => statuses.push([s, d?.code]) });
  await until(() => statuses.some(([s]) => s === 'rejected'));
  await sleep(150);
  assert.deepEqual(statuses.filter(([s]) => s === 'rejected'), [['rejected', 'invalid_room_code']]);
  assert.equal(statuses.some(([s]) => s === 'reconnecting'), false);
  c.close();
});

test('red: reconexión automática, nuevo snapshot con el estado vigente y operaciones pendientes fallan', async () => {
  const { server, url } = await boot({ roomIdleMs: 5000 });
  const statuses = [];
  let lastSnapshot = null;
  const a = createConnection({ url, room: 'ROOM1', name: 'Ana', backoffMs: [20], onStatus: (s) => statuses.push(s), onEvent: (e) => e.type === 'snapshot' && (lastSnapshot = e) });
  const b = createConnection({ url, room: 'ROOM1', name: 'Luis', backoffMs: [20] });
  await until(() => a.status() === 'online' && b.status() === 'online');
  await a.sendOp(createRectOp('e1'));
  const idBefore = a.userId();

  server.dropConnections();
  await until(() => statuses.includes('reconnecting'));
  await assert.rejects(a.sendOp(createRectOp('e2')), /Sin conexión/);
  await until(() => a.status() === 'online' && b.status() === 'online');

  assert.notEqual(a.userId(), idBefore, 'cada conexión recibe un id nuevo');
  assert.deepEqual(lastSnapshot.elements.map((e) => e.id), ['e1'], 'recupera el estado vigente');
  const ack = await a.sendOp(createRectOp('e3'));
  assert.equal(ack.seq, 2);
  a.close();
  b.close();
});

test('red: una operación que el servidor no confirma vence por tiempo (AckTimeoutError)', async () => {
  // Servidor "mudo": acepta el join pero nunca responde a las operaciones.
  const { WebSocketServer } = await import('ws');
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.on('listening', r));
  wss.on('connection', (ws) => {
    ws.on('message', (d) => {
      if (JSON.parse(d.toString()).type === 'join') {
        ws.send(JSON.stringify({ type: 'welcome', userId: 'u1', room: 'ROOM1', name: 'Ana' }));
        ws.send(JSON.stringify({ type: 'snapshot', seq: 0, elements: [], history: [], users: [] }));
      }
    });
  });
  const c = createConnection({ url: `ws://127.0.0.1:${wss.address().port}`, room: 'ROOM1', name: 'Ana', ackTimeoutMs: 80 });
  await until(() => c.status() === 'online');
  const t0 = Date.now();
  await assert.rejects(c.sendOp(createRectOp('e1')), AckTimeoutError);
  assert.ok(Date.now() - t0 >= 70 && Date.now() - t0 < 1000);
  c.close();
  for (const ws of wss.clients) ws.terminate();
  await new Promise((r) => wss.close(r));
});
