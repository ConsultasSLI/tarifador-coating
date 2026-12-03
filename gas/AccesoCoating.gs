/*
 * Entrada segura para el motor original de Coating.
 * Instalar junto al motor renombrado: coatingCalculoOriginal_(e).
 * Las claves se configuran en Propiedades de la secuencia de comandos;
 * nunca se incluyen en el HTML ni en el repositorio.
 */
const COATING_API_VERSION_ = 'coating-v1';
const COATING_SESSION_SECONDS_ = 21600;

function doGet() {
  return coatingJson_({ ok: true, apiVersion: COATING_API_VERSION_, servicio: 'Tarifador Coating' });
}

function doPost(e) {
  try {
    const text = e && e.postData && e.postData.contents;
    if (!text || text.length > 524288) return coatingError_('INVALID_REQUEST', 'Solicitud vacia o demasiado grande.');
    const request = JSON.parse(text);
    if (!request || request.apiVersion !== COATING_API_VERSION_) return coatingError_('API_VERSION', 'Usa la nueva interfaz de Coating.');
    if (request.action === 'login') return coatingLogin_(request.clave);
    const session = coatingSession_(request.token);
    if (!session) return coatingError_('SESSION_EXPIRED', 'La sesion termino. Volve a ingresar tu codigo.');
    if (request.action === 'session') return coatingJson_({ ok: true, role: session.role });
    if (request.action === 'logout') {
      CacheService.getScriptCache().remove(coatingSessionKey_(request.token));
      return coatingJson_({ ok: true });
    }
    if (request.action !== 'calcular') return coatingError_('INVALID_ACTION', 'Accion no permitida.');
    coatingValidarPayload_(request.payload);
    const cache = CacheService.getScriptCache();
    const busyKey = 'coating:busy:' + coatingHash_(request.token);
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(3000)) return coatingError_('BUSY', 'El servicio esta ocupado. Espera antes de recalcular.');
    let acquired = false;
    try {
      if (cache.get(busyKey)) return coatingError_('BUSY', 'Tu calculo anterior sigue en curso. Espera a que termine.');
      cache.put(busyKey, '1', 360);
      acquired = true;
    } finally { lock.releaseLock(); }
    try {
      const raw = coatingCalculoOriginal_({ postData: { contents: JSON.stringify(request.payload) } });
      const result = JSON.parse(raw.getContent());
      if (!result || !result.ok) {
        console.error('Coating: fallo del motor', result && result.error);
        return coatingError_('CALCULATION_ERROR', 'No se pudo calcular el viaje. Revisa las tablas de tarifas y el registro de ejecuciones de GAS.');
      }
      // El permiso se obtiene de la sesion del servidor, nunca de la solicitud.
      const data = session.role === 'administracion' ? result : coatingSinImportes_(result);
      return coatingJson_({ ok: true, data: data });
    } finally { if (acquired) cache.remove(busyKey); }
  } catch (error) {
    console.error('Coating: error de solicitud', String(error));
    return coatingError_('INVALID_REQUEST', 'No se pudo procesar la solicitud. Revisa los datos del viaje.');
  }
}

// Ejecutar una vez desde el editor. Primero configurar COATING_ADMIN_CODE y
// COATING_TRAFICO_CODE en las propiedades del proyecto. Se borran al finalizar.
function configurarAccesosCoating() {
  const properties = PropertiesService.getScriptProperties();
  const admin = properties.getProperty('COATING_ADMIN_CODE');
  const traffic = properties.getProperty('COATING_TRAFICO_CODE');
  if (!admin || !traffic || admin.length < 12 || traffic.length < 12 || admin === traffic) {
    throw new Error('Configura dos codigos distintos de al menos 12 caracteres en las propiedades COATING_ADMIN_CODE y COATING_TRAFICO_CODE.');
  }
  const salt = Utilities.getUuid() + Utilities.getUuid();
  properties.setProperties({
    COATING_CODE_SALT: salt,
    COATING_ADMIN_HASH: coatingHash_(salt + ':administracion:' + admin),
    COATING_TRAFICO_HASH: coatingHash_(salt + ':trafico:' + traffic)
  });
  properties.deleteProperty('COATING_ADMIN_CODE');
  properties.deleteProperty('COATING_TRAFICO_CODE');
  console.log('Accesos Coating configurados. Las sesiones anteriores quedaron invalidadas.');
}

function coatingLogin_(code) {
  const properties = PropertiesService.getScriptProperties();
  const salt = properties.getProperty('COATING_CODE_SALT');
  const adminHash = properties.getProperty('COATING_ADMIN_HASH');
  const trafficHash = properties.getProperty('COATING_TRAFICO_HASH');
  if (!salt || !adminHash || !trafficHash) return coatingError_('NOT_CONFIGURED', 'El administrador debe configurar los accesos en GAS.');
  if (typeof code !== 'string' || code.length > 256) return coatingError_('INVALID_CODE', 'Codigo incorrecto.');
  const cache = CacheService.getScriptCache();
  const bucket = 'coating:login:' + Math.floor(Date.now() / 60000);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return coatingError_('BUSY', 'Servicio ocupado. Intenta en unos segundos.');
  let role;
  try {
    const attempts = Number(cache.get(bucket) || 0);
    if (attempts >= 60) return coatingError_('RATE_LIMIT', 'Hay demasiados intentos. Espera un minuto.');
    const isAdmin = coatingEqual_(coatingHash_(salt + ':administracion:' + code), adminHash);
    const isTraffic = coatingEqual_(coatingHash_(salt + ':trafico:' + code), trafficHash);
    role = isAdmin ? 'administracion' : (isTraffic ? 'trafico' : null);
    cache.put(bucket, String(attempts + 1), 120);
  } finally { lock.releaseLock(); }
  if (!role) return coatingError_('INVALID_CODE', 'Codigo incorrecto.');
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  cache.put(coatingSessionKey_(token), JSON.stringify({
    role: role, expires: Date.now() + COATING_SESSION_SECONDS_ * 1000,
    stamp: coatingHash_(adminHash + trafficHash)
  }), COATING_SESSION_SECONDS_);
  return coatingJson_({ ok: true, token: token, role: role });
}

function coatingSession_(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) return null;
  const raw = CacheService.getScriptCache().get(coatingSessionKey_(token));
  if (!raw) return null;
  const session = JSON.parse(raw);
  if (session.expires < Date.now() || ['administracion', 'trafico'].indexOf(session.role) < 0) return null;
  const properties = PropertiesService.getScriptProperties();
  const stamp = coatingHash_(properties.getProperty('COATING_ADMIN_HASH') + properties.getProperty('COATING_TRAFICO_HASH'));
  return coatingEqual_(stamp, session.stamp) ? session : null;
}

function coatingSinImportes_(data) {
  const safe = {};
  ['ok', 'modoOrden', 'ordenOptimo', 'overviewPolyline', 'tiempoSinVuelta', 'kmTotal', 'hayCostoCompra', 'margenPorcentual', 'rutaDesdeCache'].forEach(function (key) {
    if (data[key] !== undefined) safe[key] = data[key];
  });
  safe.itinerario = (data.itinerario || []).map(function (item) {
    const leg = {};
    ['km', 'tiempo', 'tiempoMinutos', 'kmValor', 'desde', 'hasta', 'esVuelta', 'tienePeaje', 'start_location', 'end_location', 'stepPolylines'].forEach(function (key) {
      if (item[key] !== undefined) leg[key] = item[key];
    });
    return leg;
  });
  safe.puntosRuta = (data.puntosRuta || []).map(function (p) { return { lat: p.lat, lng: p.lng }; });
  safe.ingresosRegistrados = data.ventaTotal > 0;
  safe.fleteCalculado = (data.costoCompraTotal - data.peajeAplicado - data.costoAyudanteAplicado) > 0;
  safe.tienePeajes = data.peajeAplicado > 0;
  safe.tieneAyudante = data.costoAyudanteAplicado > 0;
  safe.cubreCostos = data.rentabilidad > 0;
  safe.topRanking = (data.topRanking || []).map(function (item) {
    return { transporte: item.transporte, equipo: item.equipo, margen: item.margen, cubreCostos: item.rentabilidad > 0 };
  });
  // No reenviar detalleTarifas, montos ni logs que puedan incluir informacion financiera.
  return safe;
}

function coatingValidarPayload_(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Payload invalido');
  if (!Array.isArray(payload.ciudades) || !payload.ciudades.length || payload.ciudades.length > 100 ||
      payload.ciudades.some(function (city) { return typeof city !== 'string' || city.length > 500; })) throw new Error('Ciudades invalidas');
  if (!Array.isArray(payload.grupos) || payload.grupos.length > 3000 ||
      payload.grupos.some(function (group) { return !group || typeof group !== 'object' || Array.isArray(group); })) throw new Error('Grupos invalidos');
  if (!Number.isFinite(Number(payload.kilosTotales)) || Number(payload.kilosTotales) < 0) throw new Error('Peso invalido');
}

function coatingSessionKey_(token) { return 'coating:session:' + coatingHash_(token); }
function coatingHash_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8)
    .map(function (byte) { return ('0' + ((byte + 256) % 256).toString(16)).slice(-2); }).join('');
}
function coatingEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
function coatingJson_(value) {
  value.apiVersion = COATING_API_VERSION_;
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
function coatingError_(code, message) { return coatingJson_({ ok: false, code: code, error: message }); }
