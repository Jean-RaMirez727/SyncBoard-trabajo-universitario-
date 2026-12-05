import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry } from '../server/shell/registry.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ana = { id: 'c1', name: 'Ana' };
const luis = { id: 'c2', name: 'Luis' };
const createRect = (id) => ({
  type: 'op', user: ana,
  op: { opId: `o-${id}`, kind: 'create', elementId: id, payload: { type: 'rect', props: { x: 1, y: 2, w: 10, h: 10, color: '#abcdef' } } },
});

test('un cliente con el socket roto no deja sin mensajes a los demás ni tumba el proceso', async () => {
  const uncaught = [];
  const onUncaught = (e) => uncaught.push(e);
  process.on('uncaughtException', onUncaught);
  try {
    const logs = [];
    const registry = createRegistry({ logger: (m) => logs.push(m) });
    const received = [];
    const broken = { id: 'c1', sendRaw: () => { throw new Error('socket roto'); } };
    const healthy = { id: 'c2', sendRaw: (text) => received.push(JSON.parse(text).type) };
    registry.join('ROOM1', broken, ana); // el cliente roto entra PRIMERO: el bucle de difusión pasa por él antes
    registry.join('ROOM1', healthy, luis);
    registry.push('ROOM1', createRect('e1'));
    await sleep(100);

    assert.deepEqual(uncaught, [], 'ninguna excepción debe escapar al proceso');
    assert.ok(received.includes('applied'), 'el cliente sano debe recibir la operación aplicada');
    assert.ok(logs.some((m) => m.includes('no se pudo enviar a c1')), 'el fallo se registra');
    assert.equal(registry.metricsOf('ROOM1').accepted, 1);
    registry.closeAll();
  } finally {
    process.off('uncaughtException', onUncaught);
  }
});

test('un rechazo dirigido a un cliente con el socket roto tampoco escapa al proceso', async () => {
  const uncaught = [];
  const onUncaught = (e) => uncaught.push(e);
  process.on('uncaughtException', onUncaught);
  try {
    const registry = createRegistry({ logger: () => {} });
    const broken = { id: 'c1', sendRaw: () => { throw new Error('socket roto'); } };
    registry.join('ROOM1', broken, ana);
    registry.push('ROOM1', { type: 'op', user: ana, op: { opId: 'malo', kind: 'inexistente' } }); // operación inválida => rejected
    await sleep(100);
    assert.deepEqual(uncaught, []);
    assert.equal(registry.metricsOf('ROOM1').rejected, 1);
    registry.closeAll();
  } finally {
    process.off('uncaughtException', onUncaught);
  }
});
