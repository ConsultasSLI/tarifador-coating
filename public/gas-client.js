(function () {
  'use strict';
  const STORAGE_KEY = 'coating.session.v1';
  let activeCalculation = false;
  function readSession() {
    try { return JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null'); }
    catch { return null; }
  }
  function clearSession() { sessionStorage.removeItem(STORAGE_KEY); }
  async function request(action, values = {}) {
    const config = window.COATING_CONFIG;
    if (!config?.gasUrl) throw new Error('Falta conectar el nuevo GAS. Todavia no se habilito el servicio para esta version.');
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(config.gasUrl)) {
      throw new Error('La URL configurada debe ser un despliegue /exec de Google Apps Script.');
    }
    const saved = readSession();
    let response;
    try {
      // text/plain evita el preflight de CORS. El token viaja en el cuerpo, nunca en la URL.
      response = await fetch(config.gasUrl, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({ ...values, action, apiVersion: config.apiVersion, token: saved?.token || '' }),
        redirect: 'follow', credentials: 'omit', signal: AbortSignal.timeout(action === 'calcular' ? 90000 : 30000)
      });
    } catch (error) {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') {
        throw new Error('Google Script esta tardando demasiado. La consulta puede seguir procesandose: espera antes de volver a calcular.');
      }
      throw new Error('No se pudo conectar con GAS. Revisa Internet, el acceso del despliegue y posibles bloqueos de Google en la red.');
    }
    if (!response.ok) throw new Error(`GAS respondio HTTP ${response.status}. Revisa los permisos del despliegue.`);
    let result;
    try { result = JSON.parse(await response.text()); }
    catch { throw new Error('Google devolvio una pagina en lugar del resultado. Verifica que el despliegue permita el acceso y termine en /exec.'); }
    if (result?.apiVersion !== config.apiVersion) throw new Error('El GAS conectado no tiene instalada la version segura de Coating.');
    if (!result.ok) {
      if (result.code === 'SESSION_EXPIRED') { clearSession(); window.dispatchEvent(new Event('coating-session-expired')); }
      throw new Error(result.error || 'No se pudo completar la solicitud.');
    }
    return result;
  }
  window.CoatingAPI = Object.freeze({
    async login(clave) {
      clearSession();
      const result = await request('login', { clave });
      if (!['administracion', 'trafico'].includes(result.role) || !result.token) throw new Error('Respuesta de acceso inesperada.');
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ token: result.token, role: result.role }));
      return result;
    },
    async session() {
      if (!readSession()?.token) return null;
      return request('session');
    },
    async logout() {
      try { if (readSession()?.token) await request('logout'); }
      finally { clearSession(); }
    },
    async calcular(payload) {
      if (activeCalculation) throw new Error('Ya hay un calculo en curso. Espera a que termine.');
      activeCalculation = true;
      try {
        const result = await request('calcular', { payload });
        return result.data;
      } finally { activeCalculation = false; }
    },
    pageFor(role) { return role === 'administracion' ? 'administracion.html' : 'Trafico4.html'; }
  });
})();
