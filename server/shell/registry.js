// Imperative Shell: registro de salas. Administra el ciclo de vida de cada pipeline RxJS
// y reparte sus eventos a los clientes conectados. NO contiene reglas de dominio.

import { Subscription } from 'rxjs';
import { createRoomPipeline } from '../rx/room-pipeline.js';
import { ok, err } from '../core/result.js';
import { ERR, S2C } from '../../shared/protocol.js';

export const createRegistry = ({
  clock = Date.now,
  maxRooms = 100,
  maxUsersPerRoom = 20,
  roomIdleMs = 10 * 60 * 1000, // una sala vacía conserva su estado este tiempo (reconexión de un único usuario)
  cursorThrottleMs = 50,
  logger = () => {},
} = {}) => {
  const rooms = new Map(); // code -> { pipeline, clients: Map<id, client>, subs, idleTimer }

  const removeRoom = (code) => {
    const entry = rooms.get(code);
    if (!entry) return;
    clearTimeout(entry.idleTimer);
    entry.subs.unsubscribe(); // libera suscripciones
    entry.pipeline.dispose();
    rooms.delete(code);
    logger(`sala ${code} liberada`);
  };

  const createEntry = (code) => {
    const pipeline = createRoomPipeline({ code, clock, cursorThrottleMs });
    const entry = { pipeline, clients: new Map(), subs: new Subscription(), idleTimer: null };
    const toAll = (event, skipId = null) => {
      const text = JSON.stringify(event); // se serializa una sola vez
      for (const c of entry.clients.values()) if (c.id !== skipId) c.sendRaw(text);
    };
    // Sincronización: cada operación aceptada se difunde a toda la sala.
    entry.subs.add(pipeline.applied$.subscribe(toAll));
    // Los rechazos solo le interesan al emisor.
    entry.subs.add(
      pipeline.rejected$.subscribe((e) => entry.clients.get(e.to)?.sendRaw(JSON.stringify(e))),
    );
    // Presencia; el cursor de un usuario no se le devuelve a sí mismo.
    entry.subs.add(
      pipeline.presence$.subscribe((e) => toAll(e, e.type === S2C.CURSOR ? e.userId : null)),
    );
    rooms.set(code, entry);
    logger(`sala ${code} creada`);
    return entry;
  };

  return {
    // client = { id, sendRaw(text) }
    join: (code, client, user) => {
      let entry = rooms.get(code);
      if (!entry) {
        if (rooms.size >= maxRooms) return err(ERR.SERVER_BUSY, 'El servidor alcanzó el máximo de salas');
        entry = createEntry(code);
      }
      if (entry.clients.size >= maxUsersPerRoom) return err(ERR.ROOM_FULL, 'La sala está llena');
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
      entry.clients.set(client.id, client);
      entry.pipeline.push({ type: 'join', user });
      return ok({ snapshot: entry.pipeline.getSnapshot() });
    },
    push: (code, msg) => rooms.get(code)?.pipeline.push(msg) ?? false,
    leave: (code, clientId) => {
      const entry = rooms.get(code);
      if (!entry || !entry.clients.delete(clientId)) return;
      entry.pipeline.push({ type: 'leave', userId: clientId });
      if (entry.clients.size === 0) {
        entry.idleTimer = setTimeout(() => removeRoom(code), roomIdleMs);
        entry.idleTimer.unref?.();
      }
    },
    stats: () => ({
      rooms: rooms.size,
      users: [...rooms.values()].reduce((n, e) => n + e.clients.size, 0),
      byRoom: Object.fromEntries([...rooms].map(([code, e]) => [code, { users: e.clients.size, ...e.pipeline.getMetrics() }])),
    }),
    metricsOf: (code) => rooms.get(code)?.pipeline.getMetrics() ?? null,
    closeAll: () => [...rooms.keys()].forEach(removeRoom),
  };
};
