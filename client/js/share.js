// Lógica pura para elegir el enlace que se comparte. No toca el DOM ni la red: recibe datos y devuelve datos.

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

// ¿La página se abrió con una dirección que solo sirve en esta misma PC?
export const isLocalHost = (hostname) => LOCAL_HOSTS.has(hostname) || hostname.startsWith('127.');

// Decide qué base usar. Prioridad: la dirección actual si ya es compartible > túnel público > red local > localhost.
// location: { origin, hostname }   info: { publicUrl, lanUrls } (respuesta de /share-info, o null)
export const pickShareBase = (location, info) => {
  if (!isLocalHost(location.hostname)) return { base: location.origin, kind: 'current' };
  if (info?.publicUrl) return { base: info.publicUrl, kind: 'public' };
  if (info?.lanUrls?.length) return { base: info.lanUrls[0], kind: 'lan' };
  return { base: location.origin, kind: 'local' };
};

export const roomLink = (base, room) => `${base.replace(/\/+$/, '')}/?room=${encodeURIComponent(room)}`;

export const SHARE_HINTS = {
  current: 'Es el mismo enlace con el que entraste: compártelo tal cual.',
  public: 'Enlace público (túnel): funciona desde cualquier red, incluso con datos móviles.',
  lan: 'Solo sirve para quien esté en tu misma red Wi-Fi. Para invitar por internet pulsa «Permitir compartir».',
  local: '⚠ Este enlace solo funciona en tu PC. Pulsa «Permitir compartir» para crear un enlace público.',
};

// Pura: qué mostrar en la barra según el tipo de enlace y el estado del túnel.
// Devuelve { hint, warn, button } donde button = null (oculto) o { label, disabled }.
export const shareView = (kind, tunnel) => {
  if (kind === 'current' || kind === 'public') return { hint: SHARE_HINTS[kind], warn: false, button: null };
  const state = tunnel?.state ?? 'off';
  if (state === 'starting')
    return { hint: '⏳ Abriendo el enlace público… tarda unos segundos.', warn: false, button: { label: 'Abriendo…', disabled: true } };
  if (state === 'error')
    return { hint: `✖ ${tunnel.error ?? 'No se pudo abrir el túnel.'}`, warn: true, button: { label: 'Reintentar', disabled: false } };
  return { hint: SHARE_HINTS[kind], warn: kind === 'local', button: { label: '🌐 Permitir compartir', disabled: false } };
};
