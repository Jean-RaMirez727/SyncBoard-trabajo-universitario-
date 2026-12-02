// Espera asíncrona CON LÍMITE DE TIEMPO: cada operación enviada devuelve una Promise que se
// resuelve cuando el servidor la confirma (evento "applied" con origin propio), se rechaza si el
// servidor la rechaza ("rejected") o si vence el tiempo. Sin dependencias del navegador (testeable en Node).

export class AckTimeoutError extends Error {
  constructor(opId, ms) {
    super(`Sin confirmación del servidor en ${ms} ms`);
    this.name = 'AckTimeoutError';
    this.opId = opId;
  }
}

export class OpRejectedError extends Error {
  constructor(error) {
    super(error?.message ?? 'Operación rechazada');
    this.name = 'OpRejectedError';
    this.code = error?.code;
  }
}

export const createAckTracker = ({ setTimer = setTimeout, clearTimer = clearTimeout } = {}) => {
  const pending = new Map();

  const settle = (opId, action) => {
    const entry = pending.get(opId);
    if (!entry) return false;
    pending.delete(opId);
    clearTimer(entry.timer);
    action(entry);
    return true;
  };

  return {
    track: (opId, ms) =>
      new Promise((resolve, reject) => {
        settle(opId, (old) => old.reject(new Error('Operación reemplazada')));
        const timer = setTimer(() => settle(opId, (e) => e.reject(new AckTimeoutError(opId, ms))), ms);
        pending.set(opId, { resolve, reject, timer });
      }),
    confirm: (opId, value) => settle(opId, (e) => e.resolve(value)),
    fail: (opId, error) => settle(opId, (e) => e.reject(error)),
    failAll: (error) => [...pending.keys()].forEach((id) => settle(id, (e) => e.reject(error))),
    size: () => pending.size,
  };
};
