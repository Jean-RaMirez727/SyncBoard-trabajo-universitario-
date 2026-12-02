// Resultado explícito (ok/err) y composición. Sin efectos secundarios.

export const ok = (value) => ({ ok: true, value });
export const err = (code, message) => ({ ok: false, error: { code, message } });

// Encadena una función que devuelve Result; si ya hay error, lo propaga.
export const chain = (result, fn) => (result.ok ? fn(result.value) : result);

// Función de orden superior: compone pasos (valor -> Result) en uno solo.
export const pipeResult = (...steps) => (input) =>
  steps.reduce((acc, step) => chain(acc, step), ok(input));
