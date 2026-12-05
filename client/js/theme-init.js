// Se carga en <head> ANTES de pintar la página, para que no "parpadee" el tema claro al abrir en modo oscuro.
// Es un archivo aparte (no un <script> en línea) porque la Content-Security-Policy solo permite scripts propios.
(() => {
  let saved = null;
  try {
    saved = localStorage.getItem('syncboard:theme');
  } catch {
    /* almacenamiento no disponible */
  }
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = saved ?? (prefersDark ? 'dark' : 'light');
})();
