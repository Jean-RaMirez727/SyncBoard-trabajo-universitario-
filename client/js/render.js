// Dibujo del lienzo (Canvas 2D). Solo lectura del estado: no modifica nada ni se comunica con el servidor.

import { boundsOf, NOTE_W, NOTE_H, textColorFor, normalizeRect } from './geometry.js';
import { orderedElements } from './state.js';

// Color por posición en la lista ordenada de usuarios: tonos bien separados (ángulo áureo) e iguales en todos los clientes.
export const userColor = (id, users) => {
  const ids = users.map((u) => u.id).sort();
  const i = Math.max(0, ids.indexOf(id));
  return `hsl(${Math.round((i * 137.508 + 170) % 360)} 68% 42%)`;
};

const wrapLines = (ctx, text, maxWidth, maxLines) => {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth || !line) line = test;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  if (lines.length > maxLines) {
    const cut = lines.slice(0, maxLines);
    cut[maxLines - 1] = `${cut[maxLines - 1].slice(0, -1)}…`;
    return cut;
  }
  return lines;
};

const drawShape = (ctx, type, p, { alpha = 1 } = {}) => {
  ctx.save();
  ctx.globalAlpha = alpha;
  if (type === 'stroke') {
    ctx.strokeStyle = p.color;
    ctx.fillStyle = p.color;
    ctx.lineWidth = p.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (p.points.length === 1) {
      ctx.beginPath();
      ctx.arc(p.x + p.points[0][0], p.y + p.points[0][1], p.width / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      p.points.forEach(([dx, dy], i) => (i === 0 ? ctx.moveTo(p.x + dx, p.y + dy) : ctx.lineTo(p.x + dx, p.y + dy)));
      ctx.stroke();
    }
  } else if (type === 'rect' || type === 'ellipse') {
    ctx.beginPath();
    if (type === 'rect') ctx.rect(p.x, p.y, p.w, p.h);
    else ctx.ellipse(p.x + p.w / 2, p.y + p.h / 2, p.w / 2, p.h / 2, 0, 0, Math.PI * 2);
    ctx.globalAlpha = alpha * 0.22;
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 3;
    ctx.stroke();
  } else if (type === 'note') {
    ctx.fillStyle = p.color;
    ctx.shadowColor = 'rgba(0,0,0,.25)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.fillRect(p.x, p.y, NOTE_W, NOTE_H);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = textColorFor(p.color);
    ctx.font = '16px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    wrapLines(ctx, p.text, NOTE_W - 20, 4).forEach((l, i) => ctx.fillText(l, p.x + 10, p.y + 10 + i * 21));
  }
  ctx.restore();
};

const outline = (ctx, el, color, width, override) => {
  const b = boundsOf({ ...el, props: { ...el.props, ...override } });
  ctx.save();
  ctx.setLineDash([7, 5]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.strokeRect(b.x - 6, b.y - 6, b.w + 12, b.h + 12);
  ctx.restore();
};

const drawGrid = (ctx, w, h) => {
  ctx.fillStyle = '#fbfbf8';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#dcdcd4';
  for (let x = 25; x < w; x += 50) for (let y = 25; y < h; y += 50) ctx.fillRect(x - 1, y - 1, 2, 2);
};

const drawCursor = (ctx, c, label, color) => {
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.fillStyle = color;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 18);
  ctx.lineTo(5, 14);
  ctx.lineTo(10, 22);
  ctx.lineTo(13, 20);
  ctx.lineTo(8, 12);
  ctx.lineTo(14, 12);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(label).width + 12;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(14, 20, w, 20, 6);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(label, 20, 30.5);
  ctx.restore();
};

// view: { width, height, board, overrides: Map, preview, flashes: Map, hoverId, now }
export const drawBoard = (ctx, view) => {
  const { width, height, board, overrides, preview, flashes, hoverId, now } = view;
  drawGrid(ctx, width, height);
  const ordered = orderedElements(board);
  for (const el of ordered) drawShape(ctx, el.type, { ...el.props, ...overrides.get(el.id) });
  if (preview) {
    if (preview.kind === 'stroke') {
      const [x, y] = preview.points[0];
      drawShape(ctx, 'stroke', { x, y, points: preview.points.map(([px, py]) => [px - x, py - y]), color: preview.color, width: 3 }, { alpha: 0.8 });
    } else {
      const r = normalizeRect(preview.x0, preview.y0, preview.x1, preview.y1);
      drawShape(ctx, preview.kind, { ...r, color: preview.color }, { alpha: 0.8 });
    }
  }
  const hovered = hoverId && board.elements[hoverId];
  if (hovered) outline(ctx, hovered, '#2563eb', 2, overrides.get(hoverId));
  for (const el of ordered) {
    if ((flashes.get(el.id) ?? 0) > now) outline(ctx, el, '#dc2626', 3, overrides.get(el.id));
  }
  for (const [id, pos] of Object.entries(board.cursors)) {
    if (id === board.me?.id) continue;
    const user = board.users.find((u) => u.id === id);
    if (user) drawCursor(ctx, pos, user.name, userColor(id, board.users));
  }
};
