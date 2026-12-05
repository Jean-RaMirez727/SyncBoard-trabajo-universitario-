// Enlaces para compartir: túnel de Cloudflare (internet) y direcciones de la red local (LAN).
// Las funciones puras (extractTunnelUrl, lanUrlsFrom) están separadas de los efectos (startTunnel).

import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';

const TUNNEL_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

// Pura: busca la URL pública en una línea del log de cloudflared. Devuelve null si no hay.
export const extractTunnelUrl = (line) => line.match(TUNNEL_URL)?.[0] ?? null;

// Pura: IPv4 de red local (no internas) -> http://IP:puerto
export const lanUrlsFrom = (interfaces, port) =>
  Object.values(interfaces)
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i.address}:${port}`);

export const lanUrls = (port) => lanUrlsFrom(networkInterfaces(), port);

// Efecto: lanza `cloudflared tunnel --url ...`.
//   onUrl(url)      -> apareció el enlace público
//   onError(texto)  -> no se pudo abrir (no instalado, sin internet, tiempo agotado)
//   onExit()        -> el proceso terminó
export const startTunnel = ({ port, onUrl, onError = () => {}, onExit = () => {}, timeoutMs = 45000 }) => {
  const child = spawn('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${port}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let found = false;
  const timer = setTimeout(() => {
    if (!found) {
      onError('cloudflared no entregó un enlace a tiempo. Revisa tu conexión a internet e inténtalo de nuevo.');
      child.kill();
    }
  }, timeoutMs);
  const scan = (chunk) => {
    if (found) return;
    const url = extractTunnelUrl(chunk.toString());
    if (url) {
      found = true;
      clearTimeout(timer);
      onUrl(url);
    }
  };
  child.stdout.on('data', scan);
  child.stderr.on('data', scan); // cloudflared escribe su log en stderr
  child.on('error', (err) => {
    clearTimeout(timer);
    onError(
      err.code === 'ENOENT'
        ? 'cloudflared no está instalado. Cierra la ventana y abre INICIAR.bat para instalarlo (o: winget install --id Cloudflare.cloudflared).'
        : `Error del túnel: ${err.message}`,
    );
  });
  child.on('exit', () => {
    clearTimeout(timer);
    onExit();
  });
  return { stop: () => child.kill() };
};
