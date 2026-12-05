// Functional Core: reglas del dominio. Funciones puras, estado inmutable, errores explícitos.
// Sin red, sin reloj, sin almacenamiento: el reloj entra por ctx.at.

import { ok, err, chain, pipeResult } from './result.js';
import { isPlainObject, isElementType, validateProps, validatePosition, validateUserName } from './validation.js';
import { ERR, OP_KINDS, ID_RE, LIMITS } from '../../shared/protocol.js';

export const createRoomState = (code) => ({ code, seq: 0, elements: {}, history: [] });

const findElement = (state, id) => (Object.hasOwn(state.elements, id) ? state.elements[id] : null);
const omit = (obj, key) => {
  const { [key]: _removed, ...rest } = obj;
  return rest;
};
const freezeElement = (el) => Object.freeze({ ...el, props: Object.freeze({ ...el.props }) });

// ---- Paso 1: sobre de la operación y contexto ----
const checkEnvelope = ({ state, op, ctx }) => {
  if (!isPlainObject(op)) return err(ERR.INVALID_OPERATION, 'La operación debe ser un objeto');
  if (typeof op.opId !== 'string' || !ID_RE.test(op.opId)) return err(ERR.INVALID_OPERATION, 'opId inválido');
  if (!Object.values(OP_KINDS).includes(op.kind)) return err(ERR.UNKNOWN_KIND, `Operación desconocida: ${String(op.kind)}`);
  if (typeof op.elementId !== 'string' || !ID_RE.test(op.elementId)) return err(ERR.INVALID_OPERATION, 'elementId inválido');
  if (op.baseVersion !== undefined && !(Number.isInteger(op.baseVersion) && op.baseVersion >= 0)) {
    return err(ERR.INVALID_OPERATION, 'baseVersion debe ser un entero >= 0');
  }
  const validUser =
    isPlainObject(ctx) && isPlainObject(ctx.user) && typeof ctx.user.id === 'string' && validateUserName(ctx.user.name).ok;
  if (!validUser || !Number.isFinite(ctx.at)) return err(ERR.INVALID_CONTEXT, 'Contexto de usuario o tiempo inválido');
  return ok({ state, op, ctx });
};

// ---- Paso 2: carga útil según el tipo de operación (despacho por tabla) ----
const PAYLOAD_CHECKS = {
  [OP_KINDS.CREATE]: ({ op }) => {
    const p = op.payload;
    if (!isPlainObject(p) || !isElementType(p.type)) return err(ERR.INVALID_PAYLOAD, 'create requiere {type, props}');
    return chain(validateProps(p.type, p.props), () => ok(null));
  },
  [OP_KINDS.MOVE]: ({ op }) => chain(validatePosition(op.payload), () => ok(null)),
  [OP_KINDS.UPDATE]: ({ op }) =>
    isPlainObject(op.payload) && isPlainObject(op.payload.props) ? ok(null) : err(ERR.INVALID_PAYLOAD, 'update requiere {props}'),
  [OP_KINDS.DELETE]: () => ok(null),
};
const checkPayload = (input) => chain(PAYLOAD_CHECKS[input.op.kind](input), () => ok(input));

// ---- Paso 3: planificar el nuevo elemento y detectar conflicto ----
// Política: última modificación aceptada gana. Si baseVersion no coincide, se acepta y se marca conflicto.
const detectConflict = (el, baseVersion) =>
  baseVersion !== undefined && el.version !== baseVersion ? { version: el.version, by: el.updatedBy } : null;

const touch = (el, ctx, props) =>
  freezeElement({ ...el, props, version: el.version + 1, updatedBy: ctx.user.name, updatedAt: ctx.at });

const missing = () => err(ERR.ELEMENT_NOT_FOUND, 'El elemento no existe');

const PLANNERS = {
  [OP_KINDS.CREATE]: ({ state, op, ctx }) => {
    if (findElement(state, op.elementId)) return err(ERR.ELEMENT_EXISTS, 'El elemento ya existe');
    const { type, props } = op.payload;
    const element = freezeElement({
      id: op.elementId, type, props, version: 1,
      createdBy: ctx.user.name, createdAt: ctx.at, updatedBy: ctx.user.name, updatedAt: ctx.at,
    });
    return ok({ element, conflict: null });
  },
  [OP_KINDS.MOVE]: ({ state, op, ctx }) => {
    const el = findElement(state, op.elementId);
    if (!el) return missing();
    const { x, y } = op.payload;
    return ok({ element: touch(el, ctx, { ...el.props, x, y }), conflict: detectConflict(el, op.baseVersion) });
  },
  [OP_KINDS.UPDATE]: ({ state, op, ctx }) => {
    const el = findElement(state, op.elementId);
    if (!el) return missing();
    return chain(validateProps(el.type, op.payload.props, { partial: true }), (props) =>
      ok({ element: touch(el, ctx, { ...el.props, ...props }), conflict: detectConflict(el, op.baseVersion) }),
    );
  },
  [OP_KINDS.DELETE]: ({ state, op }) => {
    const el = findElement(state, op.elementId);
    return el ? ok({ element: null, conflict: detectConflict(el, op.baseVersion) }) : missing();
  },
};
const plan = (input) => chain(PLANNERS[input.op.kind](input), (p) => ok({ ...input, plan: p }));

// ---- Paso 4: confirmar -> nuevo estado versionado + registro de historial ----
const commit = ({ state, op, ctx, plan: p }) => {
  const seq = state.seq + 1;
  const elements =
    p.element === null ? omit(state.elements, op.elementId) : { ...state.elements, [op.elementId]: p.element };
  const record = Object.freeze({
    seq, opId: op.opId, kind: op.kind, elementId: op.elementId,
    by: ctx.user.name, at: ctx.at,
    elementVersion: p.element ? p.element.version : null,
    conflict: p.conflict !== null,
  });
  const history = [...state.history, record].slice(-LIMITS.HISTORY_MAX);
  return ok({
    state: { ...state, seq, elements, history },
    applied: { ...record, element: p.element, origin: ctx.user.id, overwrote: p.conflict },
  });
};

// API pública del núcleo: (estado, operación, contexto) -> Result<{state, applied}>
export const applyOperation = (state, op, ctx) =>
  pipeResult(checkEnvelope, checkPayload, plan, commit)({ state, op, ctx });

export const snapshotOf = (state) => ({
  seq: state.seq,
  elements: Object.values(state.elements),
  history: state.history.slice(-LIMITS.SNAPSHOT_HISTORY),
});
