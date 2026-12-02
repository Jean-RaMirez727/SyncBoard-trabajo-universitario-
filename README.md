# SyncBoard (bloque A: núcleo funcional y pipeline reactivo)

```
npm install
npm test               # 34 pruebas del núcleo y del pipeline
npm run demo:conflict  # demostración de conflicto entre dos usuarios
```

- `shared/protocol.js`: contrato compartido.
- `server/core/`: Functional Core (puro, inmutable, errores explícitos).
- `server/rx/room-pipeline.js`: pipeline RxJS por sala.
- `PROTOCOL.md`: protocolo de eventos y guía de integración para el shell WebSocket.
