import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { createSyncServer } from '../server/shell/server.js';

// Prueba extremo a extremo en NAVEGADORES REALES (dos perfiles aislados). Uso: npm run e2e
// Requiere Chrome/Chromium: CHROME_PATH=/ruta/al/navegador npm run e2e
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';

const OUT = process.argv[2] ?? 'docs/evidencias';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, label, extra = '') => {
  console.log(`${ok ? '✔' : '✖'} ${label}${extra ? '  -> ' + extra : ''}`);
  if (!ok) failures++;
};
const until = async (fn, ms = 6000, label = 'condición') => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await sleep(50);
  }
  throw new Error(`Tiempo agotado: ${label}`);
};

const server = createSyncServer({ port: 0, roomIdleMs: 60000 });
const { port } = await server.start();
const base = `http://127.0.0.1:${port}`;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const errors = [];

const open = async (name, room, viewport = { width: 1400, height: 900 }) => {
  const ctx = await browser.createBrowserContext(); // perfil aislado = otro "dispositivo"
  const page = await ctx.newPage();
  await page.setViewport(viewport);
  page.on('pageerror', (e) => errors.push(`[${name}] pageerror: ${e.message}`));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(`[${name}] console.${m.type()}: ${m.text()}`));
  page.on('dialog', async (d) => d.accept(page.__promptAnswer ?? ''));
  await page.goto(`${base}/${room ? '?room=' + room : ''}`);
  await page.type('#name', name);
  if (!room) {
    await page.click('#new-room');
  }
  await page.click('button.primary');
  await until(() => page.$eval('#status', (e) => e.textContent === 'Conectado'), 6000, `${name} conectado`);
  return page;
};

const pt = async (page, wx, wy) =>
  page.$eval('#board', (c, wx, wy) => {
    const r = c.getBoundingClientRect();
    return { x: r.left + (wx * r.width) / 1600, y: r.top + (wy * r.height) / 900 };
  }, wx, wy);
const mouseTo = async (page, wx, wy, steps = 1) => {
  const p = await pt(page, wx, wy);
  await page.mouse.move(p.x, p.y, { steps });
};
const drag = async (page, from, to) => {
  await mouseTo(page, ...from);
  await page.mouse.down();
  await mouseTo(page, ...to, 8);
  await page.mouse.up();
};
const px = (page, wx, wy) => page.$eval('#board', (c, wx, wy) => Array.from(c.getContext('2d').getImageData(wx, wy, 1, 1).data), wx, wy);
const isReddish = ([r, g, b]) => r > 190 && g < 130 && b < 100;
const historyText = (page) => page.$eval('#history', (e) => e.textContent);
const usersText = (page) => page.$$eval('#users li', (els) => els.map((e) => e.textContent));
const tool = (page, t) => page.click(`[data-tool="${t}"]`);

try {
  // 1) Ingreso a la misma sala desde dos "dispositivos"
  const A = await open('Ana', null);
  const room = await A.$eval('#room-code', (e) => e.textContent);
  const B = await open('Luis', room);
  check(/^[A-Z0-9]{6}$/.test(room), 'sala generada desde la interfaz', room);
  await until(async () => (await usersText(A)).length === 2 && (await usersText(B)).length === 2, 4000, 'presencia 2 usuarios');
  check(true, 'presencia: ambos ven a los 2 usuarios', JSON.stringify(await usersText(B)));

  // 2) A dibuja un rectángulo -> B lo ve sin recargar
  await tool(A, 'rect');
  await drag(A, [200, 200], [500, 340]);
  await until(async () => (await historyText(B)).includes('Ana creó'), 4000, 'B ve el historial');
  await sleep(150);
  check(isReddish(await px(B, 350, 200)), 'B ve el rectángulo de A en el lienzo (píxel del borde)', JSON.stringify(await px(B, 350, 200)));
  check((await historyText(B)).includes('Ana creó'), 'historial en B identifica al autor');

  // 3) B crea una nota (prompt) -> A la ve
  B.__promptAnswer = 'Hola desde Luis';
  await tool(B, 'note');
  await mouseTo(B, 900, 500);
  await B.mouse.click((await pt(B, 900, 500)).x, (await pt(B, 900, 500)).y);
  await until(async () => (await historyText(A)).includes('Luis creó'), 4000, 'A ve la nota de B');
  await sleep(150);
  check(isReddish(await px(A, 1050, 585)), 'A ve la nota de B en el lienzo', JSON.stringify(await px(A, 1050, 585)));

  // 4) Cursor remoto de B visible en A
  await tool(B, 'select');
  await mouseTo(B, 1200, 700, 6);
  await sleep(250);
  await A.screenshot({ path: `${OUT}/a-cursor-remoto.png` });

  // 5) Trazo libre de A
  await tool(A, 'stroke');
  await drag(A, [200, 600], [700, 750]);
  await until(async () => (await historyText(B)).split('creó').length >= 4, 4000, 'B ve el trazo');
  check(true, 'trazo libre sincronizado hacia B');

  // 6) Mover: A arrastra el rectángulo
  await tool(A, 'select');
  await drag(A, [350, 200], [350, 260]);
  await until(async () => (await historyText(B)).includes('movió'), 4000, 'B ve el movimiento');
  await sleep(200);
  check(!isReddish(await px(B, 350, 200)) || isReddish(await px(B, 350, 260)), 'el rectángulo se movió también en B');

  // 7) CONFLICTO: B toma el rectángulo con la versión vigente, A lo mueve, y luego B lo mueve con versión vieja
  await tool(B, 'select');
  await mouseTo(B, 350, 260);
  await B.mouse.down(); // B captura baseVersion (la actual)
  await sleep(100);
  const antes = await historyText(B);
  await drag(A, [350, 260], [420, 300]); // A lo mueve: sube la versión
  await until(async () => (await historyText(B)) !== antes, 4000, 'B recibe el movimiento de A');
  await mouseTo(B, 380, 280, 3); // el primer movimiento de B lleva la versión vieja -> conflicto
  await B.mouse.up();
  await until(async () => (await historyText(A)).includes('⚠'), 4000, 'conflicto marcado en el historial');
  const toast = await A.$eval('#toast', (e) => ({ hidden: e.hidden, text: e.textContent }));
  check(/Conflicto/.test(toast.text) && !toast.hidden, 'aviso visible de conflicto en A', toast.text);
  await A.screenshot({ path: `${OUT}/a-conflicto.png` });

  const lineas = await B.$$eval('#history li', (els) => els.map((e) => e.textContent));
  check(lineas.some((l) => /\(×\d+\)/.test(l)) && lineas.length <= 8, 'el historial agrupa los movimientos de un arrastre', `${lineas.length} líneas`);

  // 8) Estado final coherente en ambos
  await sleep(300);
  const hA = await historyText(A);
  const hB = await historyText(B);
  check(hA.replace(/\d\d:\d\d:\d\d/g, '') === hB.replace(/\d\d:\d\d:\d\d/g, ''), 'historiales idénticos en A y B (estado coherente)');

  // 9) Reconexión: se cae la red de todos, vuelven y recuperan el estado
  server.dropConnections();
  await until(async () => /Reconectando/.test(await B.$eval('#status', (e) => e.textContent)), 4000, 'B muestra reconectando');
  check(true, 'la interfaz muestra "Reconectando…" al caer la conexión');
  await until(async () => (await A.$eval('#status', (e) => e.textContent)) === 'Conectado' && (await B.$eval('#status', (e) => e.textContent)) === 'Conectado', 8000, 'ambos reconectan');
  await sleep(300);
  check((await historyText(B)).includes('Ana creó'), 'tras reconectar, B recupera el historial y el estado');
  check(isReddish(await px(B, 1050, 585)), 'tras reconectar, la nota sigue en el lienzo de B');
  check((await usersText(A)).length === 2, 'presencia restablecida tras reconectar', JSON.stringify(await usersText(A)));

  // 10) Eliminar: A borra la nota -> B deja de verla
  await tool(A, 'delete');
  await mouseTo(A, 905, 505);
  await A.mouse.click((await pt(A, 905, 505)).x, (await pt(A, 905, 505)).y);
  await until(async () => (await historyText(B)).includes('eliminó'), 4000, 'B ve la eliminación');
  await sleep(150);
  check(!isReddish(await px(B, 1050, 585)), 'la nota eliminada desaparece en B');

  // 11) Aislamiento entre salas
  const C = await open('Carla', null);
  await sleep(300);
  check((await usersText(C)).length === 1 && (await historyText(C)) === '', 'una sala distinta no ve el contenido de la primera', JSON.stringify(await usersText(C)));

  // 12) Vista móvil
  const M = await open('Movil', room, { width: 390, height: 844 });
  await sleep(300);
  await M.screenshot({ path: `${OUT}/movil.png`, fullPage: true });
  await B.screenshot({ path: `${OUT}/b-final.png` });
  const overflow = await M.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  check(!overflow, 'vista móvil sin desbordamiento horizontal');
  check(server.stats().rooms === 2, 'servidor con 2 salas activas', JSON.stringify(Object.keys(server.stats().byRoom)));
} catch (e) {
  failures++;
  console.log('✖ EXCEPCIÓN:', e.message);
} finally {
  console.log(errors.length ? `\nErrores de consola/CSP (${errors.length}):\n${errors.join('\n')}` : '\nSin errores de consola ni violaciones de CSP');
  await browser.close();
  await server.stop();
}
process.exit(failures ? 1 : 0);
