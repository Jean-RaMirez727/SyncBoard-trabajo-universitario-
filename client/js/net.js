// Periferia de red del cliente: WebSocket con reconexión automática (backoff exponencial + jitter),
// reingreso a la sala y confirmación asíncrona con tiempo límite de cada operación.

import { createAckTracker, OpRejectedError } from './ack.js';

const FATAL_JOIN_ERRORS = new Set(['invalid_room_code', 'invalid_user_name', 'room_full', 'server_busy']);

export const createConnection = ({
  url,
  room,
  name,
  onEvent = () => {},
  onStatus = () => {},
  ackTimeoutMs = 5000,
  backoffMs = [500, 1000, 2000, 4000, 8000, 10000],
  WebSocketImpl = globalThis.WebSocket,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  random = Math.random,
} = {}) => {
  const tracker = createAckTracker({ setTimer, clearTimer });
  let ws = null;
  let myId = null;
  let joined = false;
  let attempt = 0;
  let retryTimer = null;
  let manualClose = false;
  let status = 'connecting';

  const setStatus = (next, detail) => {
    status = next;
    onStatus(next, detail);
  };

  const scheduleReconnect = () => {
    const base = backoffMs[Math.min(attempt, backoffMs.length - 1)];
    attempt += 1;
    setStatus('reconnecting', { attempt, inMs: base });
    retryTimer = setTimer(open, Math.min(10000, base + Math.floor(random() * 250)));
  };

  const handleMessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    switch (msg.type) {
      case 'welcome':
        myId = msg.userId;
        break;
      case 'snapshot':
        joined = true;
        attempt = 0;
        setStatus('online');
        break;
      case 'applied':
        if (msg.origin === myId) tracker.confirm(msg.opId, msg);
        break;
      case 'rejected':
        if (msg.to === myId) tracker.fail(msg.opId, new OpRejectedError(msg.error));
        break;
      case 'error':
        if (!joined && FATAL_JOIN_ERRORS.has(msg.error?.code)) {
          manualClose = true; // reintentar no ayudaría: el servidor rechazó nuestra identificación
          setStatus('rejected', msg.error);
          ws?.close();
        }
        break;
      default:
    }
    onEvent(msg);
  };

  function open() {
    retryTimer = null;
    joined = false;
    myId = null;
    ws = new WebSocketImpl(url);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'join', room, name }));
    ws.onmessage = handleMessage;
    ws.onclose = () => {
      joined = false;
      tracker.failAll(new Error('Conexión perdida'));
      if (manualClose) {
        if (status !== 'rejected') setStatus('closed');
        return;
      }
      scheduleReconnect();
    };
    ws.onerror = () => {}; // el cierre posterior dispara la reconexión
  }

  open();

  return {
    // Devuelve una Promise: confirmada (evento applied), rechazada o vencida por tiempo.
    sendOp: (op) => {
      if (!joined || ws?.readyState !== 1) return Promise.reject(new Error('Sin conexión'));
      const ack = tracker.track(op.opId, ackTimeoutMs); // se registra ANTES de enviar
      try { ws.send(JSON.stringify({ type: 'op', op })); } catch (error) { tracker.fail(op.opId, error); }
      return ack;
    },
    sendCursor: (x, y) => {
      if (joined && ws?.readyState === 1) ws.send(JSON.stringify({ type: 'cursor', x, y }));
    },
    resync: () => ws?.close(), // fuerza cierre -> reconexión -> snapshot nuevo
    pending: () => tracker.size(),
    status: () => status,
    userId: () => myId,
    close: () => {
      manualClose = true;
      clearTimer(retryTimer);
      ws?.close();
    },
  };
};
