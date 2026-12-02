// Demostración ejecutable: dos usuarios modifican el mismo elemento y el servidor converge.
// Uso: npm run demo:conflict
import { createRoomPipeline } from '../server/rx/room-pipeline.js';

const ana = { id: 'c1', name: 'Ana' };
const luis = { id: 'c2', name: 'Luis' };
const room = createRoomPipeline({ code: 'DEMO1' });

room.applied$.subscribe((e) => {
  const tag = e.conflict ? `  ⚠ CONFLICTO (pisó v${e.overwrote.version} de ${e.overwrote.by})` : '';
  console.log(`#${e.seq} ${e.by} ${e.kind} ${e.elementId} -> v${e.elementVersion}${tag}`);
});
room.rejected$.subscribe((e) => console.log(`✗ rechazada ${e.opId}: ${e.error.code}`));

const update = (user, opId, color) => ({
  type: 'op', user,
  op: { opId, kind: 'update', elementId: 'caja', baseVersion: 1, payload: { props: { color } } },
});

room.push({ type: 'op', user: ana, op: { opId: 'c1', kind: 'create', elementId: 'caja', payload: { type: 'rect', props: { x: 0, y: 0, w: 50, h: 50, color: '#000000' } } } });
room.push(update(ana, 'u1', '#ff0000'));   // Ana edita sobre v1
room.push(update(luis, 'u2', '#0000ff'));  // Luis también editó sobre v1 (obsoleto): conflicto
room.push({ type: 'op', user: luis, op: { opId: 'x1', kind: 'move', elementId: 'fantasma', payload: { x: 1, y: 1 } } });

console.log('\nEstado final:', room.getState().elements.caja.props.color, '| versión', room.getState().elements.caja.version);
console.log('Métricas:', JSON.stringify(room.getMetrics()));
room.dispose();
