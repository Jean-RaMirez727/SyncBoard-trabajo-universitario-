import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { isLocalHost, pickShareBase, roomLink, shareView } from '../client/js/share.js';
import { extractTunnelUrl, lanUrlsFrom } from '../server/shell/tunnel.js';
import { createSyncServer } from '../server/shell/server.js';

const local = { origin: 'http://localhost:3000', hostname: 'localhost' };

test('isLocalHost reconoce direcciones que solo sirven en la propia PC', () => {
  for (const h of ['localhost', '127.0.0.1', '127.0.1.1', '::1', '[::1]']) assert.equal(isLocalHost(h), true, h);
  for (const h of ['192.168.1.25', 'abc.trycloudflare.com']) assert.equal(isLocalHost(h), false, h);
});

test('pickShareBase: si ya se entró por un enlace compartible, se usa ese', () => {
  const loc = { origin: 'https://abc.trycloudflare.com', hostname: 'abc.trycloudflare.com' };
  assert.deepEqual(pickShareBase(loc, { publicUrl: 'https://otro.trycloudflare.com', lanUrls: [] }), {
    base: 'https://abc.trycloudflare.com',
    kind: 'current',
  });
});

test('pickShareBase: desde localhost prioriza túnel, luego LAN, luego localhost', () => {
  const pub = 'https://xyz.trycloudflare.com';
  const lan = 'http://192.168.1.25:3000';
  assert.equal(pickShareBase(local, { publicUrl: pub, lanUrls: [lan] }).kind, 'public');
  assert.deepEqual(pickShareBase(local, { publicUrl: null, lanUrls: [lan] }), { base: lan, kind: 'lan' });
  assert.deepEqual(pickShareBase(local, { publicUrl: null, lanUrls: [] }), { base: local.origin, kind: 'local' });
  assert.equal(pickShareBase(local, null).kind, 'local'); // servidor sin respuesta
});

test('roomLink arma el enlace con el código de sala codificado', () => {
  assert.equal(roomLink('https://a.trycloudflare.com/', 'AB 12'), 'https://a.trycloudflare.com/?room=AB%2012');
});

test('extractTunnelUrl encuentra la URL en el log de cloudflared', () => {
  const line = '2026-12-04T20:00:00Z INF |  https://palabras-al-azar.trycloudflare.com                    |';
  assert.equal(extractTunnelUrl(line), 'https://palabras-al-azar.trycloudflare.com');
  // La línea con ip= y location= es el servidor de Cloudflare, no un enlace para compartir.
  assert.equal(extractTunnelUrl('INF Registered tunnel connection ip=198.41.192.7 location=mia01'), null);
});

test('lanUrlsFrom ignora interfaces internas e IPv6', () => {
  const ifaces = {
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    wifi: [
      { family: 'IPv4', address: '192.168.1.25', internal: false },
      { family: 'IPv6', address: 'fe80::1', internal: false },
    ],
  };
  assert.deepEqual(lanUrlsFrom(ifaces, 3000), ['http://192.168.1.25:3000']);
});

test('/share-info devuelve lo que entrega shareInfo', async () => {
  const server = createSyncServer({ port: 0, shareInfo: () => ({ publicUrl: 'https://t.trycloudflare.com', lanUrls: [] }) });
  const { port } = await server.start();
  const body = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/share-info' }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
  assert.deepEqual(JSON.parse(body), { publicUrl: 'https://t.trycloudflare.com', lanUrls: [] });
  await server.stop();
});

test('shareView: el botón solo aparece cuando hace falta un enlace público', () => {
  assert.equal(shareView('public', { state: 'on' }).button, null);
  assert.equal(shareView('current', null).button, null);
  assert.deepEqual(shareView('local', { state: 'off' }).button, { label: '🌐 Permitir compartir', disabled: false });
  assert.equal(shareView('local', { state: 'off' }).warn, true);
  assert.equal(shareView('lan', { state: 'starting' }).button.disabled, true);
  const err = shareView('local', { state: 'error', error: 'cloudflared no está instalado.' });
  assert.equal(err.button.label, 'Reintentar');
  assert.match(err.hint, /no está instalado/);
});

const post = (port, path) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'POST' }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.end();
  });

test('POST /share/start llama a requestShare y responde el estado', async () => {
  let calls = 0;
  const state = { state: 'off', error: null };
  const server = createSyncServer({
    port: 0,
    shareInfo: () => ({ publicUrl: null, lanUrls: [], tunnel: { ...state } }),
    requestShare: () => {
      calls++;
      state.state = 'starting';
    },
  });
  const { port } = await server.start();
  const res = await post(port, '/share/start');
  assert.equal(res.status, 202);
  assert.equal(calls, 1);
  assert.equal(JSON.parse(res.body).tunnel.state, 'starting');
  await server.stop();
});

test('POST /share/start sin requestShare responde 501', async () => {
  const server = createSyncServer({ port: 0 });
  const { port } = await server.start();
  assert.equal((await post(port, '/share/start')).status, 501);
  await server.stop();
});
