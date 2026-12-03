const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.join(__dirname, '..');

function fixture() {
  const values = new Map(), cache = new Map();
  const properties = {
    getProperty: key => values.get(key) ?? null,
    setProperties: data => Object.entries(data).forEach(([key, value]) => values.set(key, value)),
    deleteProperty: key => values.delete(key)
  };
  const result = {
    ok: true, ventaTotal: 100000, costoCompraTotal: 40000, costoFleteAplicado: 38000,
    peajeAplicado: 1500, costoAyudanteAplicado: 500, rentabilidad: 60000,
    margenPorcentual: 60, detalleTarifas: { cliente: 250 }, hayCostoCompra: true,
    itinerario: [{ km: '12 km', kmValor: 12, tiempo: '20 min', esVuelta: false, importeSecreto: 5000 }],
    puntosRuta: [{ lat: -34, lng: -58, importeSecreto: 1000 }], ordenOptimo: [0],
    topRanking: [{ transporte: 'RAGO LOGISTICA SRL', equipo: '4TN', margen: 60, rentabilidad: 60000, costoTotal: 40000 }],
    logErrores: 'Dato interno con monto: 9999', rutaDesdeCache: true
  };
  let calls = 0, onCalculate;
  const context = vm.createContext({
    console: { error() {}, log() {} },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput(content) { return { setMimeType() { return this; }, getContent() { return content; } }; } },
    PropertiesService: { getScriptProperties: () => properties },
    CacheService: { getScriptCache: () => ({ get: key => cache.get(key) ?? null, put: (key, value) => cache.set(key, value), remove: key => cache.delete(key) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Utilities: { getUuid: () => crypto.randomUUID(), DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' }, computeDigest: (_algorithm, value) => Array.from(crypto.createHash('sha256').update(value).digest()) },
    coatingCalculoOriginal_() { calls++; if (onCalculate) onCalculate(); return { getContent: () => JSON.stringify(result) }; }
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'gas/AccesoCoating.gs'), 'utf8'), context);
  properties.setProperties({ COATING_ADMIN_CODE: 'admin-test-123456789', COATING_TRAFICO_CODE: 'trafico-test-123456789' });
  context.configurarAccesosCoating();
  const api = request => JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ apiVersion: 'coating-v1', ...request }) } }).getContent());
  const login = role => api({ action: 'login', clave: `${role}-test-123456789` });
  return { context, values, cache, result, api, login, get calls() { return calls; }, set onCalculate(fn) { onCalculate = fn; } };
}
const payload = { ciudades: ['Benavidez'], grupos: [], kilosTotales: 1000, transporte: 'RAGO LOGISTICA SRL' };

test('no ejecuta el motor sin sesion, con protocolo viejo o con clave incorrecta', () => {
  const f = fixture();
  assert.equal(f.api({ action: 'calcular', payload }).code, 'SESSION_EXPIRED');
  assert.equal(f.api({ action: 'login', clave: 'incorrecta' }).code, 'INVALID_CODE');
  assert.equal(f.api({ apiVersion: 'vieja', action: 'calcular', payload }).code, 'API_VERSION');
  assert.equal(f.calls, 0);
  assert(!f.values.has('COATING_ADMIN_CODE'));
  assert(!f.values.has('COATING_TRAFICO_CODE'));
});

test('permiso de trafico ignora rol enviado y excluye montos, tarifas y logs internos', () => {
  const f = fixture(); const session = f.login('trafico');
  const response = f.api({ action: 'calcular', token: session.token, role: 'administracion', payload });
  assert(response.ok);
  const data = response.data;
  for (const key of ['ventaTotal', 'costoCompraTotal', 'rentabilidad', 'detalleTarifas', 'logErrores']) assert(!(key in data), key);
  assert.deepEqual(data.puntosRuta, [{ lat: -34, lng: -58 }]);
  assert(!('importeSecreto' in data.itinerario[0]));
  assert(!('costoTotal' in data.topRanking[0]));
  assert.equal(data.margenPorcentual, 60);
  assert.equal(data.cubreCostos, true);
  assert.equal(data.rutaDesdeCache, true);
});

test('administracion conserva la respuesta completa del motor y logout revoca la sesion', () => {
  const f = fixture(); const session = f.login('admin');
  assert.deepEqual(f.api({ action: 'calcular', token: session.token, payload }).data, f.result);
  assert.equal(f.api({ action: 'logout', token: session.token }).ok, true);
  assert.equal(f.api({ action: 'calcular', token: session.token, payload }).code, 'SESSION_EXPIRED');
});

test('rotar codigos invalida sesiones anteriores', () => {
  const f = fixture(); const session = f.login('admin');
  f.values.set('COATING_ADMIN_CODE', 'nuevo-admin-123456789');
  f.values.set('COATING_TRAFICO_CODE', 'nuevo-trafico-123456789');
  f.context.configurarAccesosCoating();
  assert.equal(f.api({ action: 'session', token: session.token }).code, 'SESSION_EXPIRED');
});

test('consulta simultanea queda bloqueada y libera el bloqueo al terminar', () => {
  const f = fixture(); const session = f.login('admin'); let nested;
  f.onCalculate = () => { nested = f.api({ action: 'calcular', token: session.token, payload }); };
  assert.equal(f.api({ action: 'calcular', token: session.token, payload }).ok, true);
  assert.equal(nested.code, 'BUSY'); assert.equal(f.calls, 1);
  f.onCalculate = null;
  assert.equal(f.api({ action: 'calcular', token: session.token, payload }).ok, true);
});

test('datos invalidos no ejecutan Maps ni el calculo', () => {
  const f = fixture(); const session = f.login('trafico');
  assert.equal(f.api({ action: 'calcular', token: session.token, payload: { ...payload, ciudades: [] } }).code, 'INVALID_REQUEST');
  assert.equal(f.calls, 0);
});

test('motor aportado y scripts de interfaz tienen sintaxis valida', () => {
  for (const file of ['gas/AccesoCoating.gs', 'gas/MotorCoating.gs', 'public/gas-client.js', 'public/shared.js', 'public/config.js']) {
    new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file });
  }
  for (const file of ['index.html', 'administracion.html', 'Trafico4.html']) {
    const source = fs.readFileSync(path.join(root, 'public', file), 'utf8');
    for (const match of source.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(match[1], { filename: file });
    assert(!source.includes("fetch('/api/"));
    assert(!source.includes('src="/shared.js"'));
  }
});
