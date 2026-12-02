// Estado local del lienzo: funciones PURAS e inmutables (mismo estilo que el núcleo del servidor).
// El cliente nunca "inventa" estado: aplica los eventos que el servidor (autoritativo) confirma.

export const MAX_HISTORY = 200;

export const emptyBoard = () => ({ me: null, room: null, seq: 0, elements: {}, history: [], users: [], cursors: {} });

const omit = (obj, key) => {
  const { [key]: _gone, ...rest } = obj;
  return rest;
};

const historyEntry = (e) => ({
  seq: e.seq,
  opId: e.opId,
  kind: e.kind,
  elementId: e.elementId,
  by: e.by,
  at: e.at,
  elementVersion: e.elementVersion,
  conflict: e.conflict,
});

// ¿Faltó algún evento? (seq no consecutivo) -> el cliente debe resincronizarse.
export const detectGap = (board, ev) => ev.type === 'applied' && board.seq > 0 && ev.seq > board.seq + 1;

const HANDLERS = {
  welcome: (b, ev) => ({ ...b, me: { id: ev.userId, name: ev.name }, room: ev.room }),
  snapshot: (b, ev) => ({
    ...b,
    seq: ev.seq,
    elements: Object.fromEntries(ev.elements.map((el) => [el.id, el])),
    history: ev.history.slice(-MAX_HISTORY),
    users: ev.users,
    cursors: {},
  }),
  applied: (b, ev) =>
    ev.seq <= b.seq
      ? b // duplicado o evento viejo
      : {
          ...b,
          seq: ev.seq,
          elements: ev.element ? { ...b.elements, [ev.elementId]: ev.element } : omit(b.elements, ev.elementId),
          history: [...b.history, historyEntry(ev)].slice(-MAX_HISTORY),
        },
  presence: (b, ev) => ({
    ...b,
    users: ev.users,
    cursors: Object.fromEntries(Object.entries(b.cursors).filter(([id]) => ev.users.some((u) => u.id === id))),
  }),
  cursor: (b, ev) => ({ ...b, cursors: { ...b.cursors, [ev.userId]: { x: ev.x, y: ev.y } } }),
};

export const applyEvent = (board, ev) => (Object.hasOwn(HANDLERS, ev?.type) ? HANDLERS[ev.type](board, ev) : board);

// Orden de dibujo estable e igual en todos los clientes.
export const orderedElements = (board) =>
  Object.values(board.elements).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));

// Agrupa movimientos consecutivos del mismo usuario sobre el mismo elemento (un arrastre = una línea).
export const collapseHistory = (entries) =>
  entries.reduce((acc, h) => {
    const last = acc[acc.length - 1];
    const mergeable = last && h.kind === 'move' && last.kind === 'move' && last.by === h.by && last.elementId === h.elementId;
    return mergeable
      ? [...acc.slice(0, -1), { ...last, at: h.at, count: last.count + 1, conflict: last.conflict || h.conflict }]
      : [...acc, { ...h, count: 1 }];
  }, []);
