// Punto de entrada.
//   npm start        -> solo en tu PC (PORT=3000 HOST=127.0.0.1 por defecto)
//   npm run share    -> además abre el túnel de Cloudflare al arrancar
//   HOST=0.0.0.0     -> acepta conexiones de tu red local (Wi-Fi)
// En cualquier modo, el botón "Permitir compartir" de la página puede abrir el túnel después.
import { createSyncServer } from './shell/server.js';
import { startTunnel, lanUrls } from './shell/tunnel.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const tunnelAtStart = process.argv.includes('--tunnel');
const log = (m) => console.log(`[${new Date().toISOString()}] ${m}`);
const listensOnLan = host === '0.0.0.0' || host === '::';

// Estado del túnel: 'off' (apagado) | 'starting' (abriendo) | 'on' (con enlace) | 'error'
const tunnelState = { state: process.env.PUBLIC_URL ? 'on' : 'off', error: null };
let publicUrl = process.env.PUBLIC_URL ?? null;
let tunnel = null;
let actualPort = port;

// Abre el túnel si no está abierto ya (idempotente: llamarla varias veces no abre varios).
const ensureTunnel = () => {
  if (tunnelState.state === 'starting' || tunnelState.state === 'on') return;
  tunnelState.state = 'starting';
  tunnelState.error = null;
  log('Abriendo túnel de Cloudflare… (tarda unos segundos)');
  tunnel = startTunnel({
    port: actualPort,
    onUrl: (url) => {
      publicUrl = url;
      tunnelState.state = 'on';
      console.log(`\n  ENLACE PÚBLICO PARA COMPARTIR: ${url}\n`);
    },
    onError: (message) => {
      tunnelState.state = 'error';
      tunnelState.error = message;
      log(message);
    },
    onExit: () => {
      tunnel = null;
      publicUrl = null;
      if (tunnelState.state !== 'error') tunnelState.state = 'off';
    },
  });
};

const server = createSyncServer({
  port,
  host,
  logger: log,
  shareInfo: () => ({ publicUrl, lanUrls: listensOnLan ? lanUrls(actualPort) : [], tunnel: { ...tunnelState } }),
  requestShare: ensureTunnel,
});

const { port: actual } = await server.start();
actualPort = actual;
console.log(`SyncBoard escuchando en http://localhost:${actual}`);
if (listensOnLan) for (const url of lanUrls(actual)) console.log(`Red local (misma Wi-Fi): ${url}`);

if (tunnelAtStart) ensureTunnel();
else if (!publicUrl) console.log('Para compartir por internet pulsa «Permitir compartir» en la página.');

const shutdown = async () => {
  console.log('\nCerrando servidor...');
  tunnel?.stop();
  await server.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
