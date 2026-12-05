// Pipeline reactivo por sala (RxJS). Capa entre el shell WebSocket y el Functional Core.
// Una instancia por sala => aislamiento de eventos entre salas.
//
// Entrada : push({ type: 'op' | 'join' | 'leave' | 'cursor', ... })
// Salidas : applied$ (sincronización), rejected$, presence$, metrics$
// Asíncrono: la entrega de mensajes y el throttle de cursores. Síncrono: applyOperation (núcleo puro).

import { Subject, BehaviorSubject, Subscription, merge, asyncScheduler } from 'rxjs';
import { filter, map, scan, share, groupBy, mergeMap, throttleTime, takeUntil } from 'rxjs/operators';
import { applyOperation, createRoomState, snapshotOf } from '../core/operations.js';
import { emptyPresence, joinUser, leaveUser, moveCursor, listUsers } from '../core/presence.js';
import { validateRoomCode } from '../core/validation.js';
import { err } from '../core/result.js';
import { ERR, S2C } from '../../shared/protocol.js';

const isType = (type) => (msg) => msg.type === type;

// Un error inesperado nunca debe romper el flujo: se convierte en un error explícito.
const safeApply = (state, op, ctx) => {
  try {
    return applyOperation(state, op, ctx);
  } catch {
    return err(ERR.INTERNAL, 'Error interno al aplicar la operación');
  }
};

// Función de orden superior: protege un reductor de scan. Si lanza una excepción inesperada,
// devuelve el valor de respaldo en lugar de dejar que el error termine el flujo (en RxJS, un error
// dentro de scan cierra el observable para siempre y la sala dejaría de funcionar).
export const guard = (reducer, fallback) => (acc, msg) => {
  try {
    return reducer(acc, msg);
  } catch {
    return fallback(acc, msg);
  }
};

// Reductor del estado autoritativo de la sala (scan).
const stepRoom = (acc, msg) => {
  const result = safeApply(acc.state, msg.op, { user: msg.user, at: msg.at });
  return { state: result.ok ? result.value.state : acc.state, outcome: { msg, result } };
};

const bump = (counts, key) => ({ ...counts, [key]: (counts[key] ?? 0) + 1 });

export const emptyMetrics = () => ({ received: 0, accepted: 0, rejected: 0, conflicts: 0, byKind: {}, byError: {} });

// Reductor de métricas (scan) sobre los resultados del núcleo.
export const reduceMetrics = (m, { result }) =>
  result.ok
    ? {
        ...m,
        received: m.received + 1,
        accepted: m.accepted + 1,
        conflicts: m.conflicts + (result.value.applied.conflict ? 1 : 0),
        byKind: bump(m.byKind, result.value.applied.kind),
      }
    : { ...m, received: m.received + 1, rejected: m.rejected + 1, byError: bump(m.byError, result.error.code) };

// Reductor de presencia: devuelve el nuevo estado y el evento a difundir (o null si se ignora).
const stepPresence = ({ presence }, msg) => {
  switch (msg.type) {
    case 'join': {
      const next = joinUser(presence, msg.user, msg.at);
      return { presence: next, event: { type: S2C.PRESENCE, users: listUsers(next) } };
    }
    case 'leave': {
      const next = leaveUser(presence, msg.userId);
      return { presence: next, event: { type: S2C.PRESENCE, users: listUsers(next) } };
    }
    default: {
      const next = moveCursor(presence, msg.userId, msg.x, msg.y);
      return {
        presence: next,
        event: next === presence ? null : { type: S2C.CURSOR, userId: msg.userId, x: msg.x, y: msg.y },
      };
    }
  }
};

export const createRoomPipeline = ({
  code,
  clock = Date.now, // efecto inyectable: reloj
  cursorThrottleMs = 50,
  scheduler = asyncScheduler,
  onError = () => {}, // se invoca si un flujo interno falla; el shell lo conecta a su logger
} = {}) => {
  const codeResult = validateRoomCode(code);
  if (!codeResult.ok) throw new RangeError(codeResult.error.message);

  const input$ = new Subject();
  const destroy$ = new Subject();
  const source$ = input$.pipe(takeUntil(destroy$));

  const stateSubject = new BehaviorSubject(createRoomState(codeResult.value));
  const presenceSubject = new BehaviorSubject(emptyPresence());
  const metricsSubject = new BehaviorSubject(emptyMetrics());

  // 1) Operaciones de edición: NUNCA se descartan ni se limitan. scan = estado autoritativo versionado.
  const outcome$ = source$.pipe(
    filter(isType('op')),
    scan(stepRoom, { state: stateSubject.value, outcome: null }),
    share(),
  );
  const results$ = outcome$.pipe(map(({ outcome }) => outcome));

  // Consumidor 1: sincronización (difusión a los clientes).
  const applied$ = results$.pipe(
    filter(({ result }) => result.ok),
    map(({ result }) => ({ type: S2C.APPLIED, ...result.value.applied })),
  );
  const rejected$ = results$.pipe(
    filter(({ result }) => !result.ok),
    map(({ msg, result }) => ({
      type: S2C.REJECTED,
      to: msg.user?.id ?? null,
      opId: msg.op?.opId ?? null,
      error: result.error,
    })),
  );

  // 2) Presencia: join/leave inmediatos; cursores limitados por usuario con throttleTime.
  const leaves$ = source$.pipe(filter(isType('leave')));
  const cursors$ = source$.pipe(
    filter(isType('cursor')),
    groupBy((msg) => msg.userId, { duration: (group$) => leaves$.pipe(filter((l) => l.userId === group$.key)) }),
    mergeMap((group$) => group$.pipe(throttleTime(cursorThrottleMs, scheduler, { leading: true, trailing: true }))),
  );
  const presenceStep$ = merge(source$.pipe(filter((m) => m.type === 'join' || m.type === 'leave')), cursors$).pipe(
    scan(
      guard(stepPresence, ({ presence }) => ({ presence, event: null })), // ante un fallo: se ignora el mensaje
      { presence: presenceSubject.value, event: null },
    ),
    share(),
  );
  const presence$ = presenceStep$.pipe(
    map(({ event }) => event),
    filter((event) => event !== null),
  );

  // Suscripciones internas: mantienen vivo el estado aunque nadie más escuche. Se liberan en dispose().
  const subs = new Subscription();
  // Cada suscripción lleva su manejador de error: un fallo se informa, nunca se lanza al proceso.
  subs.add(outcome$.subscribe({ next: ({ state }) => stateSubject.next(state), error: onError }));
  subs.add(
    results$
      .pipe(scan(guard(reduceMetrics, (m) => m), emptyMetrics())) // Consumidor 2: métricas
      .subscribe({ next: (m) => metricsSubject.next(m), error: onError }),
  );
  subs.add(presenceStep$.subscribe({ next: ({ presence }) => presenceSubject.next(presence), error: onError }));

  let disposed = false;
  return {
    code: codeResult.value,
    push: (msg) => {
      if (disposed || msg === null || typeof msg !== 'object') return false;
      input$.next({ ...msg, at: clock() });
      return true;
    },
    applied$,
    rejected$,
    presence$,
    metrics$: metricsSubject.asObservable(),
    getState: () => stateSubject.value,
    getMetrics: () => metricsSubject.value,
    getSnapshot: () => ({
      type: S2C.SNAPSHOT,
      ...snapshotOf(stateSubject.value),
      users: listUsers(presenceSubject.value),
    }),
    isDisposed: () => disposed,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      destroy$.next();
      destroy$.complete();
      input$.complete();
      subs.unsubscribe();
    },
  };
};
