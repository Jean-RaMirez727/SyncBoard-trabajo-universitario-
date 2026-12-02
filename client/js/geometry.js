// Geometría pura: tamaños, cajas y detección de clic sobre elementos.

export const NOTE_W = 180;
export const NOTE_H = 100;

export const boundsOf = (el) => {
  const { x, y } = el.props;
  switch (el.type) {
    case 'rect':
    case 'ellipse':
      return { x, y, w: el.props.w, h: el.props.h };
    case 'note':
      return { x, y, w: NOTE_W, h: NOTE_H };
    default: {
      // stroke: caja que contiene todos sus puntos (relativos a x,y)
      const xs = el.props.points.map((p) => x + p[0]);
      const ys = el.props.points.map((p) => y + p[1]);
      const pad = el.props.width / 2;
      return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + pad * 2, h: Math.max(...ys) - Math.min(...ys) + pad * 2 };
    }
  }
};

const distToSegment = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

const inBox = (b, px, py) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h;

export const hits = (el, px, py, tolerance = 6) => {
  const b = boundsOf(el);
  switch (el.type) {
    case 'ellipse': {
      const rx = b.w / 2 + tolerance;
      const ry = b.h / 2 + tolerance;
      return ((px - (b.x + b.w / 2)) / rx) ** 2 + ((py - (b.y + b.h / 2)) / ry) ** 2 <= 1;
    }
    case 'stroke': {
      const pts = el.props.points.map((p) => [el.props.x + p[0], el.props.y + p[1]]);
      const reach = el.props.width / 2 + tolerance;
      if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]) <= reach;
      return pts.some((p, i) => i > 0 && distToSegment(px, py, pts[i - 1][0], pts[i - 1][1], p[0], p[1]) <= reach);
    }
    default:
      return inBox({ x: b.x - tolerance, y: b.y - tolerance, w: b.w + tolerance * 2, h: b.h + tolerance * 2 }, px, py);
  }
};

// Elemento visible más arriba bajo el punto (el último dibujado gana). `ordered` ya viene en orden de dibujo.
export const hitTest = (ordered, px, py) => {
  for (let i = ordered.length - 1; i >= 0; i--) if (hits(ordered[i], px, py)) return ordered[i];
  return null;
};

// Reduce una lista de puntos a un máximo, conservando el último.
export const decimate = (points, max) => {
  if (points.length <= max) return points;
  const step = Math.ceil(points.length / max);
  const out = points.filter((_, i) => i % step === 0);
  const last = points[points.length - 1];
  return out[out.length - 1] === last ? out : [...out.slice(0, max - 1), last];
};

// Puntos absolutos -> {x, y, points relativos} con un decimal.
export const toRelativeStroke = (absolutePoints, maxPoints = 2000) => {
  const pts = decimate(absolutePoints, maxPoints);
  const [x0, y0] = pts[0];
  const r1 = (n) => Math.round(n * 10) / 10;
  return { x: r1(x0), y: r1(y0), points: pts.map(([x, y]) => [r1(x - x0), r1(y - y0)]) };
};

export const normalizeRect = (x0, y0, x1, y1) => ({
  x: Math.min(x0, x1),
  y: Math.min(y0, y1),
  w: Math.max(1, Math.abs(x1 - x0)),
  h: Math.max(1, Math.abs(y1 - y0)),
});

export const textColorFor = (hex) => {
  const n = Number.parseInt(hex.slice(1), 16);
  const lum = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 150 ? '#1b1b1f' : '#ffffff';
};
