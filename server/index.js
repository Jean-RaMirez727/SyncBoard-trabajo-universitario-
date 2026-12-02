// Punto de entrada: npm start   (PORT=3000 HOST=127.0.0.1 por defecto)
import { createSyncServer } from './shell/server.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const server = createSyncServer({ port, host, logger: (m) => console.log(`[${new Date().toISOString()}] ${m}`) });

const { port: actual } = await server.start();
console.log(`SyncBoard escuchando en http://${host}:${actual}`);
console.log(`Para compartirlo: cloudflared tunnel --url http://localhost:${actual}`);

const shutdown = async () => {
  console.log('\nCerrando servidor...');
  await server.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
