# SyncBoard · Lienzo colaborativo en tiempo real

Programación Funcional · Unidad 4 · Reto integrador.

## Inicio rápido en Windows (sin escribir comandos)

Doble clic en **INICIAR.bat**. El script `iniciar.ps1`:

1. Verifica Node.js 20+ y, si falta, lo instala con `winget`.
2. Ejecuta `npm install` si faltan dependencias.
3. Verifica `cloudflared` y, si falta, lo instala con `winget`.
4. Pregunta el modo: Internet (túnel), Red Wi-Fi o Solo esta PC.
5. Inicia el servidor y abre el navegador. El enlace para invitar aparece en la página.

Si arrancaste sin túnel, el botón **«Permitir compartir»** de la página lo abre en cualquier momento.

Para detenerlo: cerrar la ventana o pulsar Ctrl + C.

## Instalación

Requiere Node.js 20 o superior y npm.

```sh
npm install
npm test
npm start
```

Abrir http://localhost:3000. Crear o ingresar a una sala con un nombre ficticio. Para acceso LAN, configurar HOST=0.0.0.0 antes de iniciar (PowerShell: $env:HOST='0.0.0.0').

## Arquitectura

Cliente Canvas → HTTP/WebSocket (ws) → shell → pipeline RxJS por sala → núcleo funcional. El núcleo valida y transforma estados inmutables; el shell administra conexiones, temporizadores y suscripciones. El pipeline distribuye operaciones confirmadas, rechazos, presencia y métricas. No se usa polling para sincronizar el lienzo.

- server/core: reglas puras y resultados explícitos.
- server/rx: flujo reactivo por sala.
- server/shell: HTTP, WebSocket, ciclo de vida de salas.
- client: herramientas, estado confirmado, presencia, historial y reconexión.
- shared/protocol.js: contrato de mensajes; ver [PROTOCOL.md](PROTOCOL.md).

## Colaboración y conflictos

El servidor ordena las operaciones con seq y asigna versiones. La última modificación aceptada gana; una baseVersion desactualizada genera un aviso de conflicto. Los arrastres se previsualizan localmente y se confirman al soltar. sendOp registra una Promise antes de enviar y espera applied o rejected durante cinco segundos. Si se pierde la conexión, el cliente reintenta con backoff y recibe un snapshot completo. Las salas vacías se mantienen diez minutos; no existe persistencia tras reiniciar el servidor.

## Pruebas remotas

Forma rápida (un solo comando; requiere tener `cloudflared` instalado):

```sh
npm run share
```

El servidor abre el túnel por su cuenta y, en unos segundos, el enlace público aparece en la barra **"Invita a otros a esta sala"** de la página, listo para copiar. Si prefieres hacerlo a mano, con el servidor en marcha abre otra terminal:

```sh
cloudflared tunnel --url http://localhost:3000
```

La interfaz también incluye un interruptor de tema claro/oscuro (se recuerda en cada navegador).

Compartir la URL temporal con los integrantes; probar desde dispositivos y redes distintos. Usar datos ficticios. Cerrar el túnel al finalizar. Registrar resultados reales y capturas en [docs/pruebas-remotas.md](docs/pruebas-remotas.md). Las capturas existentes requieren confirmación de sus circunstancias. No publicar el enlace del túnel activo ni códigos privados.

## Entrega pendiente de verificar

- Integrantes: completar nombres reales del equipo.
- Pruebas automatizadas: ejecutar npm test y registrar la cantidad y resultado reales.
- Video de 3 a 5 minutos: añadir enlace accesible al docente.
- Uso de IA: se utilizó ChatGPT para revisar el contrato y proponer correcciones; el equipo debe ejecutar las pruebas, revisar los cambios y documentar su validación efectiva antes de entregar.
