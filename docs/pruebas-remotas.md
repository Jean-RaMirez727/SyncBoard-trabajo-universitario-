# Pruebas colaborativas remotas

Plantilla a completar durante la prueba con dispositivos distintos (no basta con pestañas de un mismo equipo).

- **Fecha y hora:** 6 de Diciembre 13:10 PM
- **Quién ejecutó el servidor:** Jean
- **Dispositivos y redes:** (p. ej. laptop A — Wi-Fi casa; celular B — datos móviles)
- **URL temporal usada:** https://alabama-threatening-variations-specialists.trycloudflare.com/?room=2HTBYC

| # | Escenario | Pasos | Resultado esperado | Resultado real | Evidencia |
|---|---|---|---|---|---|
| 1 | Acceso a la misma sala | Ambos abren la URL pública e ingresan el mismo código | Ven a los 2 usuarios en "Conectados" | | |
| 2 | Edición simultánea | Cada uno dibuja a la vez | Cada trazo aparece en el otro sin recargar | | |
| 3 | Aislamiento entre salas | Un tercer cliente entra a otro código | No ve nada de la primera sala | | |
| 4 | Conflicto | Ambos mueven el mismo elemento casi a la vez | Estado idéntico en ambos; aviso ⚠ y marca en el historial | | |
| 5 | Desconexión y reconexión | B apaga el Wi-Fi/datos 10 s y los reactiva | "Reconectando…" y luego "Conectado"; recupera el estado vigente | | |
| 6 | Operación sin confirmar | (opcional) cortar la red justo al dibujar | Aviso de operación no confirmada; sin estado inconsistente | | |
| 7 | Historial | Revisar el panel | Cada operación muestra autor y hora | | |

Conclusiones y problemas encontrados:

## Conclusiones y problemas encontrados

### Problemas detectados y corregidos durante la sesión
1. **Sincronización de trazos entre clientes:** En una primera ejecución remota, aunque ambos integrantes ingresaron a la misma sala mediante el enlace del túnel de Cloudflare (`2HTBYC`), los trazos dibujados por un participante no se reflejaban en el lienzo del otro. Tras una revisión cruzada del código entre los bloques A y B, se ajustó la emisión y recepción de eventos `applied` en el flujo WebSocket para garantizar la difusión en tiempo real a todos los miembros conectados.
2. **Concurrencia al mover un mismo elemento:** Al desplazar simultáneamente una misma figura desde ambos equipos, se observaron desajustes visuales y superposiciones temporales. Se refinó la gestión de versiones (`baseVersion`) y la actualización del estado en el cliente para que la política *Last-Write-Wins* mantuviera el lienzo idéntico en ambas pantallas y notificara el conflicto (`⚠`) correctamente.
3. **Consistencia visual de la interfaz:** Se depuraron detalles de renderizado y actualización del panel de estado/historial para asegurar que ambos clientes visualizaran exactamente los mismos elementos y autores sin necesidad de recargar la página.

### Conclusiones generales
- **Validez de la arquitectura FCIS + RxJS:** Separar el núcleo funcional puro del shell imperativo permitió depurar los fallos de red y concurrencia en la capa de transporte y cliente sin comprometer la integridad ni el determinismo de las reglas del lienzo.
- **Colaboración efectiva en redes distintas:** El túnel de Cloudflare permitió validar el sistema en condiciones reales fuera de `localhost`, comprobando el aislamiento entre salas, la reconexión automática con recuperación de estado (*snapshot*) y la trazabilidad completa en el historial.
