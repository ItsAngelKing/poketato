/* ==========================================================================
   POKETATO · Llamadas al servidor
   ========================================================================== */

/* ==========================================================================
   POKETATO · Conexión con el servidor y progreso guardado
   Las cuentas y partidas viven en el servidor (server/PoketatoServer.java).
   La sesión es una cookie HttpOnly: este archivo nunca ve contraseñas guardadas
   ni tokens. Solo el modo invitado guarda en este dispositivo.
   ========================================================================== */

export const Api = (() => {
  async function request(method, path, body, options = {}) {
    let response;
    try {
      response = await fetch(`/api${path}`, {
        method,
        credentials: 'same-origin',
        keepalive: Boolean(options.keepalive),
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'poketato' },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (e) {
      const error = new Error('No se puede conectar con el servidor. Comprueba que está en marcha.');
      error.offline = true;
      throw error;
    }
    let data = null;
    try { data = await response.json(); } catch (e) { data = null; }
    if (!response.ok) {
      const error = new Error((data && data.error) || `Error del servidor (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return data;
  }
  return {
    get: (path) => request('GET', path),
    post: (path, body = {}) => request('POST', path, body),
    put: (path, body, options) => request('PUT', path, body, options),
    del: (path) => request('DELETE', path)
  };
})();
