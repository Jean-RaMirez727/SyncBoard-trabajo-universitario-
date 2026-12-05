# Pruebas colaborativas remotas

Plantilla a completar durante la prueba con dispositivos distintos (no basta con pestañas de un mismo equipo).

- **Fecha y hora:**
- **Quién ejecutó el servidor / túnel:** (`npm start` + `cloudflared tunnel --url http://localhost:3000`)
- **Dispositivos y redes:** (p. ej. laptop A — Wi-Fi casa; celular B — datos móviles)
- **URL temporal usada:** (se cerró al terminar: sí / no)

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
