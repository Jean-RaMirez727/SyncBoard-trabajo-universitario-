// Imperative Shell: HTTP estático + WebSocket (mismo origen, una sola URL pública para el túnel).
// Aquí viven los efectos: sockets, timers, archivos. Las reglas están en server/core y server/rx.

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createRegistry } from './registry.js';
import { parseClientMessage } from '../core/messages.js';
import { createBucket, takeToken } from '../core/rate-limit.js';
import { C2S, ERR, S2C, LIMITS } from '../../shared/protocol.js';

const DEFAULT_STATIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self'; frame-ancestors 'none'",
};

const errorEvent = (code, message) => ({ type: S2C.ERROR, error: { code, message } });

// Solo se aceptan handshakes del mismo origen (o sin encabezado Origin, p. ej. clientes no web).
// "Mismo origen" = el host de Origin coincide con el encabezado Host de la petición o, como seguro
// ante un túnel que reescriba Host, con el host de NUESTRA URL pública (publicHost). Un sitio ajeno
// no puede falsificar el encabezado Origin desde un navegador, así que la protección se mantiene.
const isSameOrigin = (req, publicHost = null) => {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    return originHost === req.headers.host || (publicHost !== null && originHost === publicHost);
  } catch {
    return false;
  }
};

export const createSyncServer = ({
  port = 3000,
  host = '127.0.0.1',
  staticDir = DEFAULT_STATIC,
  clock = Date.now,
  joinTimeoutMs = 5000, // espera asíncrona con límite: un socket debe identificarse a tiempo
  heartbeatMs = 30000,
  roomIdleMs = 10 * 60 * 1000,
  maxRooms = 100,
  maxUsersPerRoom = 20,
  maxPayloadBytes = LIMITS.MESSAGE_MAX_BYTES,
  rate = { capacity: 150, perSec: 100 },
  cursorThrottleMs = 50,
  logger = () => {},
  shareInfo = () => ({ publicUrl: null, lanUrls: [], tunnel: { state: 'off', error: null } }), // enlaces para invitar
  requestShare = null, // función que abre el túnel bajo demanda (la entrega index.js); null = no disponible
} = {}) => {
  const staticRoot = path.resolve(staticDir);
  const registry = createRegistry({ clock, maxRooms, maxUsersPerRoom, roomIdleMs, cursorThrottleMs, logger });

  // ---------- HTTP estático ----------
  const reply = (res, status, body, type = 'text/plain; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': type, ...SECURITY_HEADERS });
    res.end(body);
  };

  const serveStatic = async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    // Botón "Permitir compartir": abre el túnel. Es idempotente (pulsarlo varias veces no abre varios túneles).
    if (pathname === '/share/start' && req.method === 'POST') {
      if (!requestShare) return reply(res, 501, JSON.stringify({ error: 'No disponible' }), MIME['.json']);
      requestShare();
      return reply(res, 202, JSON.stringify(shareInfo()), MIME['.json']);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, 'Método no permitido');
    if (pathname === '/healthz') return reply(res, 200, JSON.stringify({ ok: true, ...registry.stats() }), MIME['.json']);
    if (pathname === '/share-info') return reply(res, 200, JSON.stringify(shareInfo()), MIME['.json']);
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      return reply(res, 400, 'Ruta inválida');
    }
    if (rel.includes('\0')) return reply(res, 400, 'Ruta inválida');
    if (rel.endsWith('/')) rel += 'index.html';
    const full = path.resolve(staticRoot, `.${rel}`);
    if (full !== staticRoot && !full.startsWith(staticRoot + path.sep)) return reply(res, 403, 'Prohibido');
    try {
      const info = await stat(full);
      if (!info.isFile()) return reply(res, 404, 'No encontrado');
      const body = await readFile(full);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(full)] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
        ...SECURITY_HEADERS,
      });
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      return reply(res, 404, 'No encontrado');
    }
  };

  const server = http.createServer((req, res) => {
    serveStatic(req, res).catch(() => reply(res, 500, 'Error interno'));
  });

  // ---------- WebSocket ----------
  const wss = new WebSocketServer({ noServer: true, maxPayload: maxPayloadBytes });

  // Host de la URL pública vigente (túnel), si existe.
  const publicHost = () => {
    try {
      const url = shareInfo().publicUrl;
      return url ? new URL(url).host : null;
    } catch {
      return null;
    }
  };

  server.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname !== '/ws' || !isSameOrigin(req, publicHost())) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws) => {
    const id = randomUUID();
    let session = null; // { room, name }
    let bucket = createBucket(rate.capacity, rate.perSec, clock());
    const client = { id, sendRaw: (text) => ws.readyState === ws.OPEN && ws.send(text) };
    const send = (event) => client.sendRaw(JSON.stringify(event));

    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    const joinTimer = setTimeout(() => {
      send(errorEvent(ERR.JOIN_TIMEOUT, 'No te identificaste a tiempo'));
      ws.close(4001, 'join timeout');
    }, joinTimeoutMs);

    // Despacho por tabla: el shell solo coordina; decide el núcleo.
    const handlers = {
      [C2S.JOIN]: (msg) => {
        if (session) return send(errorEvent(ERR.ALREADY_JOINED, 'Ya estás en una sala'));
        const user = { id, name: msg.name };
        const joined = registry.join(msg.room, client, user);
        if (!joined.ok) return send({ type: S2C.ERROR, error: joined.error });
        clearTimeout(joinTimer);
        session = { room: msg.room, name: msg.name };
        send({ type: S2C.WELCOME, userId: id, room: msg.room, name: msg.name });
        send(joined.value.snapshot);
        logger(`${msg.name} entró a ${msg.room}`);
      },
      [C2S.OP]: (msg) =>
        session
          ? registry.push(session.room, { type: 'op', user: { id, name: session.name }, op: msg.op })
          : send(errorEvent(ERR.NOT_JOINED, 'Primero debes unirte a una sala')),
      [C2S.CURSOR]: (msg) =>
        session
          ? registry.push(session.room, { type: 'cursor', userId: id, x: msg.x, y: msg.y })
          : send(errorEvent(ERR.NOT_JOINED, 'Primero debes unirte a una sala')),
    };

    ws.on('message', (data, isBinary) => {
      const taken = takeToken(bucket, clock());
      bucket = taken.bucket;
      if (!taken.allowed) return send(errorEvent(ERR.RATE_LIMITED, 'Demasiados mensajes por segundo'));
      if (isBinary) return send(errorEvent(ERR.INVALID_MESSAGE, 'Solo se admiten mensajes de texto'));
      const parsed = parseClientMessage(data.toString('utf8'));
      return parsed.ok ? handlers[parsed.value.type](parsed.value) : send({ type: S2C.ERROR, error: parsed.error });
    });

    ws.on('close', () => {
      clearTimeout(joinTimer);
      if (session) {
        registry.leave(session.room, id);
        logger(`${session.name} salió de ${session.room}`);
      }
    });
    ws.on('error', () => ws.terminate());
  });

  // Heartbeat: detecta sockets muertos (por ejemplo, un celular que perdió la red).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref();

  return {
    start: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve({ port: server.address().port, host }));
      }),
    stop: () =>
      new Promise((resolve) => {
        clearInterval(heartbeat);
        for (const ws of wss.clients) ws.terminate();
        registry.closeAll();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
    stats: registry.stats,
    metricsOf: registry.metricsOf,
    dropConnections: () => wss.clients.forEach((ws) => ws.terminate()), // para pruebas de reconexión
  };
};
