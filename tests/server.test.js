import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { createSyncServer } from '../server/shell/server.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Todo servidor creado se cierra al terminar, aunque una prueba falle (evita procesos colgados).
const openServers = new Set();
after(async () => {
  for (const s of openServers) await s.stop();
});

const startServer = async (opts = {}) => {
  const server = createSyncServer({ port: 0, heartbeatMs: 60000, ...opts });
  const { port } = await server.start();
  openServers.add(server);
  return { server, port };
};

// Cliente de prueba con bandeja de mensajes y espera con límite de tiempo.
const connect = (port, { origin, path = '/ws' } = {}) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: origin ? { Origin: origin } : {} });
    const inbox = [];
    const waiters = [];
    let closed = null;
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      const i = waiters.findIndex((w) => w.pred(m));
      if (i >= 0) {
        const [w] = waiters.splice(i, 1);
        clearTimeout(w.t);
        w.resolve(m);
      } else inbox.push(m);
    });
    ws.on('close', (code) => {
      closed = code;
    });
    const c = {
      ws,
      inbox,
      send: (obj) => ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)),
      next: (pred, ms = 1500) => {
        const i = inbox.findIndex(pred);
        if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
        return new Promise((res, rej) => {
          const w = { pred, resolve: res };
          w.t = setTimeout(() => {
            waiters.splice(waiters.indexOf(w), 1);
            rej(new Error('Tiempo agotado esperando un mensaje'));
          }, ms);
          waiters.push(w);
        });
      },
      has: (pred) => inbox.some(pred),
      closedCode: () => closed,
      waitClose: async (ms = 1500) => {
        const t0 = Date.now();
        while (closed === null && Date.now() - t0 < ms) await sleep(10);
        return closed;
      },
      close: () => ws.close(),
    };
    ws.on('open', () => resolve(c));
    ws.on('error', reject);
  });

const ofType = (type) => (m) => m.type === type;
const join = async (port, room, name) => {
  const c = await connect(port);
  c.send({ type: 'join', room, name });
  c.welcome = await c.next(ofType('welcome'));
  c.snapshot = await c.next(ofType('snapshot'));
  return c;
};
const rect = (id, extra = {}) => ({
  type: 'op',
  op: { opId: `o-${id}`, kind: 'create', elementId: id, payload: { type: 'rect', props: { x: 1, y: 2, w: 10, h: 10, color: '#aabbcc' } }, ...extra },
});

test('join: welcome con id de conexión y snapshot inicial con el propio usuario', async () => {
  const { server, port } = await startServer();
  const a = await join(port, 'sala1', 'Ana');
  assert.equal(a.welcome.room, 'SALA1');
  assert.equal(a.welcome.name, 'Ana');
  assert.equal(typeof a.welcome.userId, 'string');
  assert.equal(a.snapshot.seq, 0);
  assert.deepEqual(a.snapshot.elements, []);
  assert.deepEqual(a.snapshot.users.map((u) => u.name), ['Ana']);
  a.close();
  await server.stop();
});

test('sincronización: la operación llega a todos y origin identifica al emisor (ack)', async () => {
  const { server, port } = await startServer();
  const a = await join(port, 'ROOM1', 'Ana');
  const b = await join(port, 'ROOM1', 'Luis');
  a.send(rect('e1'));
  const [ea, eb] = await Promise.all([a.next(ofType('applied')), b.next(ofType('applied'))]);
  assert.equal(ea.seq, 1);
  assert.equal(eb.seq, 1);
  assert.equal(ea.origin, a.welcome.userId);
  assert.equal(eb.opId, 'o-e1');
  assert.equal(eb.by, 'Ana');
  a.close();
  b.close();
  await server.stop();
});

test('aislamiento: los eventos de una sala no llegan a otra', async () => {
  const { server, port } = await startServer();
  const a = await join(port, 'AAAA', 'Ana');
  const c = await join(port, 'BBBB', 'Carla');
  a.send(rect('solo-a'));
  await a.next(ofType('applied'));
  await sleep(80);
  assert.equal(c.has(ofType('applied')), false);
  a.close();
  c.close();
  await server.stop();
});

test('rechazo: solo lo recibe el emisor, el estado de la sala no cambia', async () => {
  const { server, port } = await startServer();
  const a = await join(port, 'ROOM1', 'Ana');
  const b = await join(port, 'ROOM1', 'Luis');
  b.send({ type: 'op', op: { opId: 'malo', kind: 'move', elementId: 'nada', payload: { x: 1, y: 1 } } });
  const rej = await b.next(ofType('rejected'));
  assert.equal(rej.opId, 'malo');
  assert.equal(rej.error.code, 'element_not_found');
  await sleep(80);
  assert.equal(a.has(ofType('rejected')), false);
  assert.equal(a.has(ofType('applied')), false);
  a.close();
  b.close();
  await server.stop();
});

test('mensajes inválidos: error explícito y la conexión sigue viva', async () => {
  const { server, port } = await startServer();
  const a = await join(port, 'ROOM1', 'Ana');
  a.send('{esto no es json');
  assert.equal((await a.next(ofType('error'))).error.code, 'invalid_message');
  a.send({ type: 'hack' });
  assert.equal((await a.next(ofType('error'))).error.code, 'invalid_message');
  a.send(rect('sigue-vivo'));
  assert.equal((await a.next(ofType('applied'))).elementId, 'sigue-vivo');
  a.close();
  await server.stop();
});

test('estado de sesión: op antes de join -> not_joined; segundo join -> already_joined', async () => {
  const { server, port } = await startServer();
  const c = await connect(port);
  c.send(rect('x'));
  assert.equal((await c.next(ofType('error'))).error.code, 'not_joined');
  c.send({ type: 'join', room: 'ROOM1', name: 'Ana' });
  await c.next(ofType('snapshot'));
  c.send({ type: 'join', room: 'OTRA1', name: 'Ana' });
  assert.equal((await c.next(ofType('error'))).error.code, 'already_joined');
  c.close();
  await server.stop();
});

test('join inválido: error de validación y luego se puede unir correctamente', async () => {
  const { server, port } = await startServer();
  const c = await connect(port);
  c.send({ type: 'join', room: '../etc', name: 'Ana' });
  assert.equal((await c.next(ofType('error'))).error.code, 'invalid_room_code');
  c.send({ type: 'join', room: 'ROOM1', name: '<script>' });
  assert.equal((await c.next(ofType('error'))).error.code, 'invalid_user_name');
  c.send({ type: 'join', room: 'ROOM1', name: 'Ana' });
  assert.equal((await c.next(ofType('welcome'))).name, 'Ana');
  c.close();
  await server.stop();
});

test('recuperación: un nuevo socket recibe el estado vigente (con otro usuario conectado)', async () => {
  const { server, port } = await startServer();
  const a = await join(port, 'ROOM1', 'Ana');
  const b = await join(port, 'ROOM1', 'Luis');
  a.send(rect('e1'));
  await a.next(ofType('applied'));
  b.close();
  await sleep(50);
  const b2 = await join(port, 'ROOM1', 'Luis');
  assert.equal(b2.snapshot.seq, 1);
  assert.deepEqual(b2.snapshot.elements.map((e) => e.id), ['e1']);
  assert.equal(b2.snapshot.history[0].by, 'Ana');
  a.close();
  b2.close();
  await server.stop();
});

test('recuperación con sala vacía: el estado sobrevive durante el período de gracia', async () => {
  const { server, port } = await startServer({ roomIdleMs: 2000 });
  const a = await join(port, 'ROOM1', 'Ana');
  a.send(rect('e1'));
  await a.next(ofType('applied'));
  a.close();
  await sleep(80);
  const a2 = await join(port, 'ROOM1', 'Ana');
  assert.equal(a2.snapshot.elements.length, 1);
  a2.close();
  await server.stop();
});

test('sala vacía se libera pasado el período de gracia', async () => {
  const { server, port } = await startServer({ roomIdleMs: 60 });
  const a = await join(port, 'ROOM1', 'Ana');
  a.send(rect('e1'));
  await a.next(ofType('applied'));
  a.close();
  await sleep(40);
  assert.equal(server.stats().rooms, 1);
  await sleep(150);
  assert.equal(server.stats().rooms, 0);
  const a2 = await join(port, 'ROOM1', 'Ana');
  assert.equal(a2.snapshot.elements.length, 0);
  a2.close();
  await server.stop();
});

test('presencia: se actualiza al entrar y al salir un usuario', async () => {
  const { server, port } = await startServer();
  const a = await join(port, 'ROOM1', 'Ana');
  const b = await join(port, 'ROOM1', 'Luis');
  const p1 = await a.next((m) => m.type === 'presence' && m.users.length === 2);
  assert.deepEqual(p1.users.map((u) => u.name).sort(), ['Ana', 'Luis']);
  b.close();
  const p2 = await a.next((m) => m.type === 'presence' && m.users.length === 1);
  assert.equal(p2.users[0].name, 'Ana');
  a.close();
  await server.stop();
});

test('cursores: llegan a los demás pero no se devuelven al emisor', async () => {
  const { server, port } = await startServer();
  const a = await join(port, 'ROOM1', 'Ana');
  const b = await join(port, 'ROOM1', 'Luis');
  a.send({ type: 'cursor', x: 100, y: 200 });
  const cur = await b.next(ofType('cursor'));
  assert.deepEqual([cur.userId, cur.x, cur.y], [a.welcome.userId, 100, 200]);
  await sleep(80);
  assert.equal(a.has(ofType('cursor')), false);
  a.close();
  b.close();
  await server.stop();
});

test('conflicto de extremo a extremo: gana la última aceptada y se marca', async () => {
  const { server, port } = await startServer();
  const a = await join(port, 'ROOM1', 'Ana');
  const b = await join(port, 'ROOM1', 'Luis');
  a.send(rect('e1'));
  await a.next(ofType('applied'));
  await b.next(ofType('applied'));
  const upd = (id, color) => ({ type: 'op', op: { opId: id, kind: 'update', elementId: 'e1', baseVersion: 1, payload: { props: { color } } } });
  a.send(upd('ua', '#111111'));
  b.send(upd('ub', '#222222'));
  const events = [await a.next((m) => m.opId === 'ua' || m.opId === 'ub'), await a.next((m) => m.opId === 'ua' || m.opId === 'ub')];
  const [first, second] = events.sort((x, y) => x.seq - y.seq);
  assert.equal(first.conflict, false);
  assert.equal(second.conflict, true);
  assert.equal(second.overwrote.by, first.by);
  assert.equal(second.elementVersion, 3);
  a.close();
  b.close();
  await server.stop();
});

test('timeout de join: un socket que no se identifica es cerrado', async () => {
  const { server, port } = await startServer({ joinTimeoutMs: 80 });
  const c = await connect(port);
  const err = await c.next(ofType('error'));
  assert.equal(err.error.code, 'join_timeout');
  assert.equal(await c.waitClose(), 4001);
  await server.stop();
});

test('límite de usuarios por sala', async () => {
  const { server, port } = await startServer({ maxUsersPerRoom: 2 });
  const a = await join(port, 'ROOM1', 'Ana');
  const b = await join(port, 'ROOM1', 'Luis');
  const c = await connect(port);
  c.send({ type: 'join', room: 'ROOM1', name: 'Eva' });
  assert.equal((await c.next(ofType('error'))).error.code, 'room_full');
  a.close();
  b.close();
  c.close();
  await server.stop();
});

test('límite de salas', async () => {
  const { server, port } = await startServer({ maxRooms: 1 });
  const a = await join(port, 'ROOM1', 'Ana');
  const c = await connect(port);
  c.send({ type: 'join', room: 'ROOM2', name: 'Eva' });
  assert.equal((await c.next(ofType('error'))).error.code, 'server_busy');
  a.close();
  c.close();
  await server.stop();
});

test('límite de tasa: el exceso se descarta con rate_limited', async () => {
  const { server, port } = await startServer({ rate: { capacity: 5, perSec: 1 } });
  const a = await join(port, 'ROOM1', 'Ana');
  for (let i = 0; i < 30; i++) a.send({ type: 'cursor', x: i, y: i });
  const err = await a.next(ofType('error'));
  assert.equal(err.error.code, 'rate_limited');
  a.close();
  await server.stop();
});

test('mensaje demasiado grande: el servidor cierra la conexión (1009)', async () => {
  const { server, port } = await startServer({ maxPayloadBytes: 1024 });
  const a = await join(port, 'ROOM1', 'Ana');
  a.send(JSON.stringify({ type: 'op', op: { pad: 'x'.repeat(5000) } }));
  assert.equal(await a.waitClose(), 1009);
  await server.stop();
});

test('origen: se rechaza un handshake de otro origen y se acepta el mismo origen', async () => {
  const { server, port } = await startServer();
  await assert.rejects(connect(port, { origin: 'https://sitio-malicioso.example' }), /403/);
  const ok = await connect(port, { origin: `http://127.0.0.1:${port}` });
  ok.close();
  await assert.rejects(connect(port, { path: '/otra-ruta' }), /403/);
  await server.stop();
});

test('origen: con túnel activo se acepta el origen de la URL pública y se sigue rechazando el ajeno', async () => {
  const publicUrl = 'https://demo-abc.trycloudflare.com';
  const { server, port } = await startServer({
    shareInfo: () => ({ publicUrl, lanUrls: [], tunnel: { state: 'on', error: null } }),
  });
  // El túnel pudo reescribir el encabezado Host, pero el Origin del navegador es la URL pública.
  const viaTunnel = await connect(port, { origin: publicUrl });
  viaTunnel.close();
  await assert.rejects(connect(port, { origin: 'https://otro-sitio.trycloudflare.com' }), /403/);
  await assert.rejects(connect(port, { origin: 'https://sitio-malicioso.example' }), /403/);
  await server.stop();
});

test('reconexión de red: tras caerse el socket, un nuevo join recupera el estado', async () => {
  const { server, port } = await startServer({ roomIdleMs: 2000 });
  const a = await join(port, 'ROOM1', 'Ana');
  a.send(rect('e1'));
  await a.next(ofType('applied'));
  server.dropConnections();
  assert.ok((await a.waitClose()) !== null);
  await sleep(50);
  assert.equal(server.stats().users, 0);
  const a2 = await join(port, 'ROOM1', 'Ana');
  assert.equal(a2.snapshot.elements[0].id, 'e1');
  a2.close();
  await server.stop();
});

const get = (port, path) =>
  new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    }).on('error', reject);
  });

test('estáticos: sirve index, bloquea path traversal y devuelve 404', async () => {
  const { server, port } = await startServer();
  const index = await get(port, '/');
  assert.equal(index.status, 200);
  assert.match(index.headers['content-type'], /text\/html/);
  assert.equal(index.headers['x-content-type-options'], 'nosniff');
  // Nunca se debe servir un archivo fuera de /client, sin importar cómo se codifique la ruta.
  for (const evil of ['/%2e%2e/package.json', '/..%2fpackage.json', '/%2e%2e%2f%2e%2e%2fetc/passwd', '/..%5cpackage.json']) {
    const r = await get(port, evil);
    assert.ok([403, 404].includes(r.status), `${evil} -> ${r.status}`);
    assert.ok(!r.body.includes('"name": "syncboard"'), `${evil} filtró un archivo externo`);
  }
  assert.equal((await get(port, '/..%2fpackage.json')).status, 403);
  assert.equal((await get(port, '/no-existe.js')).status, 404);
  assert.equal((await get(port, '/%00')).status, 400);
  await server.stop();
});

test('métricas por sala visibles en /healthz', async () => {
  const { server, port } = await startServer();
  const a = await join(port, 'ROOM1', 'Ana');
  a.send(rect('e1'));
  await a.next(ofType('applied'));
  const health = JSON.parse((await get(port, '/healthz')).body);
  assert.equal(health.rooms, 1);
  assert.equal(health.byRoom.ROOM1.accepted, 1);
  a.close();
  await server.stop();
});
