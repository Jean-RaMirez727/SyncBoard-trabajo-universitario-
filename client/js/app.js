// Periferia de la interfaz: eventos del usuario, DOM y Canvas. La lógica pura vive en state.js y geometry.js;
// la red y la confirmación asíncrona con tiempo límite, en net.js / ack.js.

import { createConnection } from './net.js';
import { emptyBoard, applyEvent, detectGap, orderedElements, collapseHistory } from './state.js';
import { hitTest, toRelativeStroke, normalizeRect } from './geometry.js';
import { drawBoard, userColor } from './render.js';
import { pickShareBase, roomLink, shareView } from './share.js';

const W = 1600;
const H = 900;
const $ = (id) => document.getElementById(id);
const canvas = $('board');
const ctx = canvas.getContext('2d');

const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* almacenamiento no disponible: se ignora */
    }
  },
};

// crypto.randomUUID solo existe en contextos seguros (https/localhost); se prevé un respaldo.
const newId = (prefix) => {
  const raw = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${raw}`.slice(0, 64);
};
const r1 = (n) => Math.round(Math.max(-10000, Math.min(10000, n)) * 10) / 10;
const wsUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

// ---------- estado de la interfaz ----------
let board = emptyBoard();
let conn = null;
let tool = 'select';
let drawing = null; // vista previa local mientras se dibuja
let drag = null; // elemento que se está moviendo
let hoverId = null;
let wasReconnecting = false;
const overrides = new Map(); // id -> {x, y}: posición local provisional durante un arrastre
const flashes = new Map(); // id -> instante hasta el cual se resalta un conflicto
let lastCursorSent = 0;

// ---------- utilidades de interfaz ----------
let toastTimer = null;
const toast = (text, kind = 'info') => {
  const el = $('toast');
  el.textContent = text;
  el.className = `toast ${kind === 'warn' ? 'warn' : ''}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 4000);
};

let queued = false;
const frame = () => {
  queued = false;
  const now = performance.now();
  for (const [id, until] of flashes) if (until <= now) flashes.delete(id);
  drawBoard(ctx, { width: W, height: H, board, overrides, preview: drawing, flashes, hoverId, now });
  if (flashes.size > 0) requestRedraw(); // animación mientras haya resaltados activos
};
const requestRedraw = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(frame);
};

const KIND_LABEL = { create: 'creó', move: 'movió', update: 'editó', delete: 'eliminó' };
const clock = (ms) => new Date(ms).toLocaleTimeString('es-EC', { hour12: false });

const renderUsers = () => {
  const ul = $('users');
  ul.replaceChildren(
    ...board.users.map((u) => {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = userColor(u.id, board.users);
      li.append(dot, document.createTextNode(u.id === board.me?.id ? `${u.name} (tú)` : u.name));
      return li;
    }),
  );
};

const renderHistory = () => {
  $('history').replaceChildren(
    ...collapseHistory(board.history)
      .slice(-60)
      .reverse()
      .map((h) => {
        const li = document.createElement('li');
        if (h.conflict) li.className = 'conflict';
        const t = document.createElement('time');
        t.textContent = clock(h.at);
        li.append(t, document.createTextNode(`${h.conflict ? '⚠ ' : ''}${h.by} ${KIND_LABEL[h.kind] ?? h.kind} ${h.elementId.slice(-4)}${h.count > 1 ? ` (×${h.count})` : ''}`));
        return li;
      }),
  );
};

const setStatus = (text, cls) => {
  const el = $('status');
  el.textContent = text;
  el.className = `pill ${cls}`;
};

// ---------- sesión ----------
const showLogin = (message) => {
  $('app').hidden = true;
  $('login').hidden = false;
  const err = $('login-error');
  err.hidden = !message;
  err.textContent = message ?? '';
};

const handleApplied = (ev) => {
  if (ev.origin !== board.me?.id) overrides.delete(ev.elementId); // la posición provisional solo es válida para quien arrastra
  if (ev.conflict) {
    flashes.set(ev.elementId, performance.now() + 2500);
    toast(
      ev.origin === board.me?.id
        ? `⚠ Conflicto: tu cambio sobrescribió el de ${ev.overwrote.by}`
        : `⚠ Conflicto: ${ev.by} sobrescribió el cambio de ${ev.overwrote.by}`,
      'warn',
    );
  }
};

const onEvent = (ev) => {
  if (detectGap(board, ev)) {
    toast('Se perdieron eventos: resincronizando…', 'warn');
    conn.resync();
    return;
  }
  board = applyEvent(board, ev);
  switch (ev.type) {
    case 'applied':
      handleApplied(ev);
      renderHistory();
      break;
    case 'snapshot':
      overrides.clear();
      flashes.clear();
      drawing = null;
      drag = null;
      hoverId = null;
      renderUsers();
      renderHistory();
      if (wasReconnecting) {
        toast('Reconectado: estado de la sala recuperado');
        wasReconnecting = false;
      }
      break;
    case 'presence':
      renderUsers();
      break;
    case 'error':
      toast(ev.error.message, 'warn');
      break;
    default:
  }
  requestRedraw();
};

const onStatus = (status, detail) => {
  if (status === 'online') setStatus('Conectado', 'ok');
  else if (status === 'reconnecting') {
    wasReconnecting = true;
    overrides.clear();
    flashes.clear();
    drawing = null;
    drag = null;
    hoverId = null;
    requestRedraw();
    setStatus(`Reconectando… (intento ${detail.attempt})`, 'warn');
  } else if (status === 'rejected') {
    showLogin(detail?.message ?? 'El servidor rechazó el ingreso');
  } else setStatus('Sin conexión', 'bad');
};

const startSession = (room, name) => {
  conn?.close();
  board = emptyBoard();
  overrides.clear();
  flashes.clear();
  drawing = null;
  drag = null;
  $('login').hidden = true;
  $('app').hidden = false;
  $('room-code').textContent = room;
  $('users').replaceChildren();
  $('history').replaceChildren();
  setStatus('Conectando…', 'warn');
  conn = createConnection({ url: wsUrl(), room, name, onEvent, onStatus });
  store.set('syncboard:name', name);
  history.replaceState(null, '', `?room=${encodeURIComponent(room)}`);
  refreshShareLink();
  requestRedraw();
};

// ---------- operaciones (todas pasan por el servidor) ----------
const submit = (op) =>
  conn.sendOp(op).catch((e) => {
    toast(e.name === 'AckTimeoutError' ? '⏱ El servidor no confirmó la operación a tiempo' : `✖ ${e.message}`, 'warn');
  });

const createOp = (type, props) => ({ opId: newId('o'), kind: 'create', elementId: newId('e'), payload: { type, props } });
const color = () => $('color').value;
const online = () => conn?.status() === 'online';

const sendMove = (d, pos) => {
  const op = { opId: newId('o'), kind: 'move', elementId: d.id, payload: { x: r1(pos.x), y: r1(pos.y) } };
  // Un movimiento confirmado por gesto, usando la versión observada al comenzar.
  op.baseVersion = d.baseVersion;
  d.firstSent = true;
  d.lastSent = performance.now();
  d.sentPos = pos;
  return submit(op);
};

// ---------- punteros ----------
const toWorld = (ev) => {
  const r = canvas.getBoundingClientRect();
  return { x: Math.max(0, Math.min(W, (ev.clientX - r.left) * (W / r.width))), y: Math.max(0, Math.min(H, (ev.clientY - r.top) * (H / r.height))) };
};
const pick = (p) => hitTest(orderedElements(board), p.x, p.y);

const createNote = (p) => {
  const raw = prompt('Texto de la nota (máx. 500 caracteres):');
  const text = raw?.trim().slice(0, 500);
  if (text) submit(createOp('note', { x: r1(p.x), y: r1(p.y), text, color: color() }));
};

canvas.addEventListener('pointerdown', (ev) => {
  if (!online()) return toast('Sin conexión: espera a que se restablezca', 'warn');
  const p = toWorld(ev);
  canvas.setPointerCapture(ev.pointerId);
  if (tool === 'select') {
    const el = pick(p);
    if (el) drag = { id: el.id, dx: p.x - el.props.x, dy: p.y - el.props.y, baseVersion: el.version, firstSent: false, lastSent: 0, sentPos: null, pos: null };
  } else if (tool === 'stroke') drawing = { kind: 'stroke', points: [[p.x, p.y]], color: color() };
  else if (tool === 'rect' || tool === 'ellipse') drawing = { kind: tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y, color: color() };
  else if (tool === 'note') createNote(p);
  else if (tool === 'delete') {
    const el = pick(p);
    if (el) submit({ opId: newId('o'), kind: 'delete', elementId: el.id, baseVersion: el.version });
  }
  requestRedraw();
});

canvas.addEventListener('pointermove', (ev) => {
  const p = toWorld(ev);
  const now = performance.now();
  if (online() && now - lastCursorSent > 40) {
    lastCursorSent = now;
    conn.sendCursor(r1(p.x), r1(p.y));
  }
  if (drawing?.kind === 'stroke') {
    const last = drawing.points[drawing.points.length - 1];
    if (Math.hypot(p.x - last[0], p.y - last[1]) >= 2) drawing.points.push([p.x, p.y]);
  } else if (drawing) {
    drawing.x1 = p.x;
    drawing.y1 = p.y;
  } else if (drag) {
    drag.pos = { x: p.x - drag.dx, y: p.y - drag.dy };
    overrides.set(drag.id, drag.pos);
    // La vista provisional es local; se confirma una sola operación al soltar.
  } else if (tool === 'select') {
    const el = pick(p);
    hoverId = el?.id ?? null;
    canvas.classList.toggle('over', Boolean(el));
  }
  requestRedraw();
});

const finishGesture = () => {
  if (drawing) {
    const d = drawing;
    drawing = null;
    if (d.kind === 'stroke') {
      const rel = toRelativeStroke(d.points);
      submit(createOp('stroke', { ...rel, color: d.color, width: 3 }));
    } else {
      const r = normalizeRect(d.x0, d.y0, d.x1, d.y1);
      if (r.w >= 4 || r.h >= 4) submit(createOp(d.kind, { x: r1(r.x), y: r1(r.y), w: r1(r.w), h: r1(r.h), color: d.color }));
    }
  } else if (drag) {
    const d = drag;
    drag = null;
    const moved = d.pos && (!d.sentPos || d.sentPos.x !== d.pos.x || d.sentPos.y !== d.pos.y);
    if (moved && online()) sendMove(d, d.pos).finally(() => { overrides.delete(d.id); requestRedraw(); });
    else overrides.delete(d.id);
  }
  requestRedraw();
};
canvas.addEventListener('pointerup', finishGesture);
canvas.addEventListener('pointercancel', () => { drawing = null; if (drag) overrides.delete(drag.id); drag = null; requestRedraw(); });
canvas.addEventListener('pointerleave', () => {
  hoverId = null;
  requestRedraw();
});

canvas.addEventListener('dblclick', (ev) => {
  if (tool !== 'select' || !online()) return;
  const el = pick(toWorld(ev));
  if (el?.type !== 'note') return;
  const raw = prompt('Editar nota:', el.props.text);
  const text = raw?.trim().slice(0, 500);
  if (text && text !== el.props.text) {
    submit({ opId: newId('o'), kind: 'update', elementId: el.id, baseVersion: el.version, payload: { props: { text } } });
  }
});

// ---------- herramientas y controles ----------
const setTool = (next) => {
  tool = next;
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === next));
  canvas.className = `tool-${next}`;
  hoverId = null;
  requestRedraw();
};
for (const b of document.querySelectorAll('[data-tool]')) b.addEventListener('click', () => setTool(b.dataset.tool));

const SHORTCUTS = { v: 'select', p: 'stroke', r: 'rect', e: 'ellipse', n: 'note', x: 'delete' };
document.addEventListener('keydown', (ev) => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.target instanceof HTMLInputElement) return;
  const next = SHORTCUTS[ev.key.toLowerCase()];
  if (next && !$('app').hidden) setTool(next);
});

// ---------- enlace para invitar ----------
// Si la página se abrió por localhost, el navegador no conoce el enlace público: se lo pregunta al servidor.
let shareKind = null;
let tunnelState = 'off';
const fetchShareInfo = async () => {
  try {
    const res = await fetch('/share-info', { cache: 'no-store' });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
};

const refreshShareLink = async () => {
  const info = await fetchShareInfo();
  const { base, kind } = pickShareBase(location, info);
  shareKind = kind;
  tunnelState = info?.tunnel?.state ?? 'off';
  $('share-link').value = roomLink(base, $('room-code').textContent);
  const view = shareView(kind, info?.tunnel);
  $('share-hint').textContent = view.hint;
  $('share-hint').classList.toggle('warn', view.warn);
  const btn = $('share-start');
  btn.hidden = !view.button || !info; // sin respuesta del servidor no se ofrece el botón
  if (view.button) {
    btn.textContent = view.button.label;
    btn.disabled = view.button.disabled;
  }
};

// Botón "Permitir compartir": pide al servidor que abra el túnel y luego se consulta el resultado.
$('share-start').addEventListener('click', async () => {
  $('share-start').disabled = true;
  try {
    await fetch('/share/start', { method: 'POST' });
  } catch {
    toast('No se pudo contactar al servidor', 'warn');
  }
  refreshShareLink();
});

// El túnel tarda unos segundos en abrirse: mientras no haya enlace público, se vuelve a preguntar
// (más seguido si se está abriendo, para que el enlace aparezca en cuanto exista).
let lastPoll = 0;
setInterval(() => {
  if ($('app').hidden || !(shareKind === 'local' || shareKind === 'lan')) return;
  const every = tunnelState === 'starting' ? 1000 : 3000;
  if (Date.now() - lastPoll < every) return;
  lastPoll = Date.now();
  refreshShareLink();
}, 500);

const copyShareLink = async () => {
  const link = $('share-link').value;
  try {
    await navigator.clipboard.writeText(link);
    toast(shareKind === 'local' ? 'Copiado, pero ese enlace solo funciona en tu PC' : 'Enlace copiado ✔', shareKind === 'local' ? 'warn' : 'info');
  } catch {
    // El portapapeles solo funciona en https/localhost: en LAN (http://192.168...) se selecciona el texto.
    $('share-link').select();
    toast('Selecciona y copia el enlace con Ctrl+C');
  }
};
$('share-copy').addEventListener('click', copyShareLink);
$('share-link').addEventListener('focus', (ev) => ev.target.select());

// ---------- tema claro / oscuro ----------
const themeSwitches = document.querySelectorAll('.theme-switch');
const applyTheme = (theme) => {
  document.documentElement.dataset.theme = theme;
  for (const sw of themeSwitches) sw.checked = theme === 'dark';
  store.set('syncboard:theme', theme);
};
for (const sw of themeSwitches) sw.addEventListener('change', () => applyTheme(sw.checked ? 'dark' : 'light'));
applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

$('leave').addEventListener('click', () => {
  conn?.close();
  conn = null;
  history.replaceState(null, '', '/');
  showLogin();
});

setInterval(() => {
  const n = conn?.pending() ?? 0;
  $('pending').hidden = n === 0;
  $('pending').textContent = `${n} operación(es) sin confirmar…`;
}, 250);

// ---------- ingreso ----------
const randomCode = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
};
$('new-room').addEventListener('click', () => {
  $('room').value = randomCode();
});
$('login-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  startSession($('room').value.trim().toUpperCase(), $('name').value.trim());
});

$('name').value = store.get('syncboard:name') ?? '';
$('room').value = (new URLSearchParams(location.search).get('room') ?? '').toUpperCase();
