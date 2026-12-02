# Tareas de la Persona B (SyncBoard)

Hola. Avancé más de lo previsto: ya están el núcleo, el pipeline RxJS, el servidor WebSocket y un cliente base que sincroniza de verdad (dibujo, presencia, cursores, historial, conflicto y reconexión). El esqueleto andante (hito H1) ya existe. Tu parte ahora es verificar, mejorar el cliente, hacer la prueba remota real y documentar. Léelo completo.

## 0. Primero (30 minutos)
1. Clona el repositorio: <URL>. Trabaja siempre en una rama propia (por ejemplo `feat/cliente-b`) y fusiona con pull request. Haz commits pequeños con tu usuario: el docente evalúa las contribuciones.
2. `npm install` · `npm test` (debe terminar con todas las pruebas en verde) · `npm start`.
3. Abre http://localhost:3000 en dos pestañas, usa "Nueva sala", copia el código a la otra y dibuja. Si algo no te funciona, dímelo con el mensaje de error.
4. Opcional: `npm run e2e` (prueba en navegadores reales; requiere Chrome, con `CHROME_PATH=/ruta` si no está en /usr/bin/google-chrome).

## 1. Entender el código (1 a 2 horas, obligatorio)
El enunciado exige que cada integrante pueda explicar CUALQUIER parte. Lee, en este orden: `README.md`, `PROTOCOL.md`, `server/shell/server.js`, `client/js/net.js`, `client/js/ack.js`, `client/js/state.js`. Anota tus dudas y las resolvemos en la primera reunión. Yo haré lo mismo con tu parte.

## 2. Prueba remota real (la más importante: pesa en dos criterios)
1. Instala `cloudflared`.
2. Uno ejecuta `npm start` y `cloudflared tunnel --url http://localhost:3000`; el otro entra desde OTRO dispositivo y otra red (por ejemplo el celular con datos móviles).
3. Completa `docs/pruebas-remotas.md` con los 7 escenarios (edición simultánea, aislamiento de salas, conflicto, reconexión apagando la red del celular 10 segundos, etc.), fecha, dispositivos y capturas en `docs/evidencias/`. Cierra el túnel al terminar y usa solo datos ficticios.
4. Si algo falla, anota exactamente qué pasó: es material para el README y para el video.

## 3. Mejoras del cliente (tu zona: `client/css`, `client/index.html`, `client/js/app.js`, `client/js/render.js`)
Por orden de prioridad:
1. **Identidad visual propia** (nombre, logotipo, paleta, tipografía). Hoy es funcional pero genérico; el enunciado pide definir identidad propia.
2. **Cambiar el color de un elemento existente** (operación `update` con `baseVersion`; el servidor ya la soporta).
3. **Deshacer (Ctrl+Z) de mis propias operaciones**: crear → eliminar; mover → mover a la posición anterior; eliminar → volver a crear con otro id.
4. **Exportar el lienzo a PNG** (`canvas.toBlob`).
5. **Editar notas con un cuadro propio** en lugar de `prompt()`.
Regla: si un cambio requiere un tipo de mensaje o campo nuevo en el protocolo, avísame antes: se cambia `shared/protocol.js`, `PROTOCOL.md` y se añade su prueba.
Cada mejora debe incluir pruebas cuando sea lógica pura (`client/js/state.js` y `geometry.js` son fáciles de probar con `node:test`), y puedes ampliar `scripts/e2e-browser.mjs`.

## 4. Documentación
Completa en `README.md` lo marcado como [COMPLETAR]: integrantes, enlace al video y tu parte de la declaración de IA (verídica: qué entendiste, modificaste o descartaste, y cómo lo comprobaste). Yo completo la parte de arquitectura y RxJS.

## 5. Video (3 a 5 minutos, participamos los dos)
Guion: (1) problema y arquitectura FCIS, (2) demostración con dispositivos distintos, (3) conflicto, (4) reconexión apagando la red, (5) decisiones técnicas: RxJS, ack con tiempo límite, política de conflictos. Tú te encargas de grabarlo y editarlo; el enlace debe abrir sin pedir permisos.

## 6. Revisión cruzada
Tú revisas `server/core`, `server/rx` y sus pruebas; yo reviso tus cambios. Antes del video cada uno debe poder defender lo del otro.

## Reglas
- No modifiques `server/core`, `server/rx` ni `server/shell` sin avisarme (abre un issue o escríbeme): si necesitas un cambio, lo coordinamos.
- No subas `node_modules`, credenciales ni archivos generados.
- Avísame cuando termines cada punto; no esperes al final.

## Calendario propuesto (día 1 = hoy)
| Hito | Cuándo | Criterio de salida |
|---|---|---|
| H1 Esqueleto andante | HECHO | Dos clientes sincronizados |
| H2 Comprensión | Día 2 | Ejecutaste todo y leíste el código; dudas resueltas |
| H3 Prueba remota | Día 3 o 4 | `docs/pruebas-remotas.md` completo con evidencias |
| H4 Congelamiento | Día 5 | Mejoras terminadas; solo se corrigen fallos |
| H5 Entrega | Día 6 | Video, README y repositorio verificados desde una máquina limpia; entrega con 12 horas de margen |
