/*******************************************************
 * GAS COMPLETO — Simulador de eficiencia + ruta real
 * Compatible con el HTML de este proyecto.
 *
 * Entradas esperadas desde el HTML:
 *  - transporte, tipoEquipo, ayudante, zona, vuelta
 *  - corredorPeaje, kilosTotales
 *  - ciudades: array de direcciones/destinos
 *  - restriccionesRuta: objeto con AUTO, PRIMERO, ULTIMO o POS_N
 *  - grupos: array para cálculo de tarifa venta
 *******************************************************/

const SHEET_ID = '1VqGk8du72zoB8qq7IAU2xF56jem4o_7MEG6XwDOf4Xs';

// Cachea rutas repetidas para que cambiar transporte/equipo/tarifa no vuelva a consultar Maps.
const ROUTE_CACHE_SECONDS = 600; // 10 minutos
const ROUTE_CACHE_MAX_CHARS = 95000; // margen de seguridad bajo el límite de CacheService

function coatingOptionsOriginal_() {
  return ContentService.createTextOutput('');
}

function coatingSaludOriginal_() {
  return jsonResponse({ ok: true, servicio: 'Simulador rutas activo' });
}

function coatingCalculoOriginal_(e) {
  try {
    const data = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    const ss = SpreadsheetApp.openById(SHEET_ID);
    const tablaVenta = getTabla_(ss, 'VENTA');
    const tablaCompra = getTabla_(ss, 'COMPRA');
    const tablaPeajes = getTabla_(ss, 'PEAJES');
    const tablaAyudante = getTabla_(ss, 'AYUDANTE');

    const transporte = cleanStr_(data.transporte || '');
    const tipoEquipo = cleanStr_(data.tipoEquipo || '4TN');
    const ayudante = cleanStr_(data.ayudante || 'No');
    const zona = cleanStr_(data.zona || '');
    const vuelta = cleanStr_(data.vuelta || 'Normal');
    const corredorPeaje = cleanStr_(data.corredorPeaje || 'NORTE');
    const kilosTotales = toNumber_(data.kilosTotales || 0);

    const ciudades = Array.isArray(data.ciudades) ? data.ciudades.filter(Boolean) : [];
    const grupos = Array.isArray(data.grupos) ? data.grupos : [];
    const restriccionesRuta = data.restriccionesRuta && typeof data.restriccionesRuta === 'object' ? data.restriccionesRuta : {};

    const rMaps = obtenerRutaMapsConCache_(ciudades, restriccionesRuta);

    const detalleTarifas = {};
    let ventaTotal = 0;

    grupos.forEach(function(g) {
      const tarifa = buscarTarifaVenta(g, tablaVenta);
      const key = [g.idGrupo || '', g.cliente || '', g.ruta || '', g.urgencia || ''].join('|');

      // El HTML busca por idGrupo. Dejamos ambos por compatibilidad.
      if (g.idGrupo) detalleTarifas[g.idGrupo] = tarifa;
      detalleTarifas[key] = tarifa;

      ventaTotal += toNumber_(g.peso) * tarifa;
    });

    const camionActual = {
      transporte: transporte,
      equipo: tipoEquipo,
      zona: zona,
      vuelta: vuelta,
      ayudante: ayudante
    };

    const costoFlete = buscarCostoCompra(camionActual, rMaps.km, tablaCompra);
    const peajeAplicado = buscarPeaje(camionActual, corredorPeaje, tablaPeajes);
    const costoAyudanteAplicado = buscarCostoAyudante(camionActual, tablaAyudante);
    const costoCompraTotal = costoFlete + peajeAplicado + costoAyudanteAplicado;
    const rentabilidad = ventaTotal - costoCompraTotal;
    const margenPorcentual = ventaTotal > 0 ? (rentabilidad / ventaTotal) * 100 : 0;

    const topRanking = calcularTopRanking_(tablaCompra, tablaPeajes, tablaAyudante, {
      zona: zona,
      vuelta: vuelta,
      ayudante: ayudante,
      corredorPeaje: corredorPeaje,
      km: rMaps.km,
      kilosTotales: kilosTotales,
      ventaTotal: ventaTotal
    });

    return jsonResponse({
      ok: true,
      kmTotal: rMaps.km,
      tiempoSinVuelta: rMaps.tiempoMinutos,
      itinerario: rMaps.itinerario,
      ordenOptimo: rMaps.orden,
      ciudadesOrdenadas: rMaps.ciudadesOrdenadas,
      puntosRuta: rMaps.puntosRuta,
      overviewPolyline: rMaps.overviewPolyline,
      corredor: corredorPeaje,
      detalleTarifas: detalleTarifas,
      ventaTotal: ventaTotal,
      costoCompraTotal: costoCompraTotal,
      costoFleteAplicado: costoFlete,
      peajeAplicado: peajeAplicado,
      costoAyudanteAplicado: costoAyudanteAplicado,
      rentabilidad: rentabilidad,
      margenPorcentual: margenPorcentual,
      hayCostoCompra: costoFlete > 0,
      topRanking: topRanking,
      modoOrden: rMaps.modoOrden || 'AUTO',
      rutaDesdeCache: !!rMaps.desdeCache,
      logErrores: rMaps.error || ''
    });

  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.stack ? err.stack : err) });
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getTabla_(ss, nombreHoja) {
  const sh = ss.getSheetByName(nombreHoja);
  if (!sh) return [];
  return sh.getDataRange().getValues();
}

/*******************************************************
 * CACHE DE RUTA
 *******************************************************/
function obtenerRutaMapsConCache_(ciudades, restriccionesRuta) {
  const cache = CacheService.getScriptCache();
  const key = crearClaveRutaCache_(ciudades, restriccionesRuta);

  try {
    const guardado = cache.get(key);
    if (guardado) {
      const obj = JSON.parse(guardado);
      obj.desdeCache = true;
      return obj;
    }
  } catch (e) {
    console.warn('No se pudo leer cache de ruta:', e);
  }

  const resultado = obtenerRutaMaps(ciudades, restriccionesRuta);
  resultado.desdeCache = false;

  // No cachear errores o respuestas vacías.
  if (!resultado.error && resultado.itinerario && resultado.itinerario.length) {
    try {
      const texto = JSON.stringify(resultado);

      // CacheService tiene límite por valor. Si una ruta trae demasiadas polilíneas,
      // simplemente no se cachea y el simulador sigue funcionando normalmente.
      if (texto.length <= ROUTE_CACHE_MAX_CHARS) {
        cache.put(key, texto, ROUTE_CACHE_SECONDS);
      }
    } catch (e) {
      console.warn('No se pudo guardar cache de ruta:', e);
    }
  }

  return resultado;
}

function crearClaveRutaCache_(ciudades, restriccionesRuta) {
  const ciudadesNorm = (Array.isArray(ciudades) ? ciudades : [])
    .map(function(x) { return cleanStr_(x).toUpperCase(); })
    .filter(Boolean);

  const restricciones = restriccionesRuta && typeof restriccionesRuta === 'object'
    ? restriccionesRuta
    : {};

  const restriccionesOrdenadas = {};
  Object.keys(restricciones).sort().forEach(function(k) {
    restriccionesOrdenadas[cleanStr_(k).toUpperCase()] = cleanStr_(restricciones[k]).toUpperCase();
  });

  const base = JSON.stringify({
    origen: 'BENAVIDEZ, BUENOS AIRES, ARGENTINA',
    ciudades: ciudadesNorm,
    restricciones: restriccionesOrdenadas
  });

  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    base,
    Utilities.Charset.UTF_8
  );

  return 'RUTA_' + Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '');
}

/*******************************************************
 * RUTA REAL GOOGLE MAPS
 *******************************************************/
function obtenerRutaMaps(ciudades, restriccionesRuta) {
  const origin = 'Benavidez, Buenos Aires, Argentina';
  const empty = {
    km: 0,
    tiempoMinutos: 0,
    itinerario: [],
    orden: [],
    ciudadesOrdenadas: [],
    puntosRuta: [],
    overviewPolyline: '',
    corredor: 'NORTE',
    modoOrden: 'AUTO',
    error: ''
  };

  const destinosOriginales = Array.isArray(ciudades) ? ciudades.filter(Boolean) : [];
  const destinos = [];
  const indiceOriginalPorDestino = [];
  const vistos = new Set();

  destinosOriginales.forEach(function(c, idx) {
    const normalizado = normalizarDestinoMaps_(c);
    if (!normalizado || vistos.has(normalizado)) return;
    vistos.add(normalizado);
    destinos.push(normalizado);
    indiceOriginalPorDestino.push(idx);
  });

  if (!destinos.length) return empty;

  const restricciones = restriccionesRuta || {};
  const tieneRestricciones = Object.keys(restricciones).some(function(k) {
    const v = cleanStr_(restricciones[k]).toUpperCase();
    return v === 'PRIMERO' || v === 'ULTIMO' || /^POS_\d+$/.test(v) || /^\d+$/.test(v);
  });
  const tienePosicionesManuales = Object.keys(restricciones).some(function(k) {
    const v = cleanStr_(restricciones[k]).toUpperCase();
    return /^POS_\d+$/.test(v) || /^\d+$/.test(v);
  });

  try {
    let destinosParaMaps = destinos.slice();
    let ordenOriginal = [];
    let modoOrden = 'AUTO';

    if (tieneRestricciones) {
      modoOrden = tienePosicionesManuales ? 'MANUAL' : 'OPERATIVO';

      const items = destinos.map(function(destinoNorm, posUnica) {
        const idxOriginal = indiceOriginalPorDestino[posUnica];
        const raw = destinosOriginales[idxOriginal];
        const restriccion = obtenerRestriccionDestino_(raw, destinoNorm, restricciones);
        const item = { destino: destinoNorm, idxOriginal: idxOriginal, restriccion: restriccion };

        if (/^POS_\d+$/.test(restriccion)) {
          item.posicionManual = Math.max(1, parseInt(restriccion.replace('POS_', ''), 10) || 1);
        }

        return item;
      });

      let finalItems;

      if (tienePosicionesManuales) {
        // NUEVO: cuando hay posiciones exactas, no conservamos el orden viejo.
        // Armamos "anclas" manuales y recalculamos los demás tramos en función
        // de esas anclas. Ejemplo: si la parada 6 pasa a posición 1, el resto
        // se reoptimiza saliendo desde esa parada, no queda 1,2,3,4,5 corrido.
        finalItems = construirOrdenConPosicionesManuales_(items, origin);
      } else {
        const primeros = [];
        const automaticos = [];
        const ultimos = [];

        items.forEach(function(item) {
          if (item.restriccion === 'PRIMERO') primeros.push(item);
          else if (item.restriccion === 'ULTIMO') ultimos.push(item);
          else automaticos.push(item);
        });

        let automaticosOrdenados = automaticos;
        if (automaticos.length > 1) {
          const ordenAuto = obtenerOrdenOptimizadoEntre_(
            automaticos.map(function(x) { return x.destino; }),
            primeros.length ? primeros[primeros.length - 1].destino : origin,
            ultimos.length ? ultimos[0].destino : origin
          );
          automaticosOrdenados = ordenAuto.map(function(i) { return automaticos[i]; });
        }

        finalItems = primeros.concat(automaticosOrdenados).concat(ultimos);
      }

      destinosParaMaps = finalItems.map(function(x) { return x.destino; });
      ordenOriginal = finalItems.map(function(x) { return x.idxOriginal; });
    }

    const df = Maps.newDirectionFinder()
      .setOrigin(origin)
      .setDestination(origin)
      .setMode(Maps.DirectionFinder.Mode.DRIVING)
      .setOptimizeWaypoints(!tieneRestricciones);

    destinosParaMaps.forEach(function(c) {
      df.addWaypoint(c);
    });

    const res = df.getDirections();

    if (res.status !== 'OK' || !res.routes || !res.routes.length) {
      empty.error = 'Maps no pudo calcular la ruta. Status: ' + cleanStr_(res.status || 'SIN STATUS');
      return empty;
    }

    const route = res.routes[0];
    const legs = route.legs || [];

    let orden;
    if (tieneRestricciones) {
      // Como setOptimizeWaypoints(false), el orden ya es el orden operativo que armamos.
      orden = ordenOriginal;
    } else {
      const ordenLocal = route.waypoint_order || destinosParaMaps.map(function(_, i) { return i; });
      orden = ordenLocal.map(function(i) { return indiceOriginalPorDestino[i]; });
      destinosParaMaps = ordenLocal.map(function(i) { return destinosParaMaps[i]; });
    }

    const ciudadesOrdenadas = tieneRestricciones
      ? destinosParaMaps.slice()
      : destinosParaMaps.slice();

    let metros = 0;
    let segundos = 0;
    let segundosVuelta = 0;
    const itinerario = [];
    const puntosRuta = [];

    legs.forEach(function(leg, i) {
      const metrosLeg = leg.distance && leg.distance.value ? leg.distance.value : 0;
      const segundosLeg = leg.duration && leg.duration.value ? leg.duration.value : 0;
      const esVuelta = i === legs.length - 1;

      metros += metrosLeg;
      segundos += segundosLeg;
      if (esVuelta) segundosVuelta = segundosLeg;

      const startLat = leg.start_location ? leg.start_location.lat : null;
      const startLng = leg.start_location ? leg.start_location.lng : null;
      const endLat = leg.end_location ? leg.end_location.lat : null;
      const endLng = leg.end_location ? leg.end_location.lng : null;

      const stepPolylines = [];
      (leg.steps || []).forEach(function(step) {
        if (step.polyline && step.polyline.points) {
          stepPolylines.push(step.polyline.points);
        }
      });

      if (i === 0 && startLat !== null && startLng !== null) {
        puntosRuta.push({
          lat: startLat,
          lng: startLng,
          label: 'Base Benavidez'
        });
      }

      if (endLat !== null && endLng !== null) {
        puntosRuta.push({
          lat: endLat,
          lng: endLng,
          label: esVuelta ? 'Regreso a Base' : cleanStr_(leg.end_address || '')
        });
      }

      itinerario.push({
        desde: cleanStr_(leg.start_address || ''),
        hasta: cleanStr_(leg.end_address || ''),
        km: leg.distance && leg.distance.text ? leg.distance.text : (Math.round(metrosLeg / 100) / 10) + ' km',
        kmValor: metrosLeg / 1000,
        tiempo: leg.duration && leg.duration.text ? leg.duration.text : Math.round(segundosLeg / 60) + ' min',
        tiempoMinutos: segundosLeg / 60,
        esVuelta: esVuelta,
        start_location: leg.start_location || null,
        end_location: leg.end_location || null,
        stepPolylines: stepPolylines
      });
    });

    return {
      km: metros / 1000,
      tiempoMinutos: (segundos - segundosVuelta) / 60,
      itinerario: itinerario,
      orden: orden,
      ciudadesOrdenadas: ciudadesOrdenadas,
      puntosRuta: puntosRuta,
      overviewPolyline: route.overview_polyline && route.overview_polyline.points ? route.overview_polyline.points : '',
      corredor: 'NORTE',
      modoOrden: modoOrden,
      error: ''
    };

  } catch (err) {
    empty.error = 'Error calculando ruta Maps: ' + String(err);
    return empty;
  }
}

function construirOrdenConPosicionesManuales_(items, origin) {
  const total = items.length;
  const slots = new Array(total).fill(null);
  const usados = new Set();

  // 1) Colocar posiciones exactas. Si dos caen en la misma posición, la última
  // desplaza a la anterior hacia el primer lugar libre cercano.
  items.forEach(function(item, idx) {
    if (!/^POS_\d+$/.test(item.restriccion || '')) return;

    let pos = Math.min(Math.max((item.posicionManual || 1) - 1, 0), total - 1);

    if (slots[pos] !== null) {
      pos = buscarSlotLibreCercano_(slots, pos);
    }

    if (pos >= 0) {
      slots[pos] = item;
      usados.add(idx);
    }
  });

  // Compatibilidad con PRIMERO/ULTIMO si también existen junto con POS_N.
  items.forEach(function(item, idx) {
    if (usados.has(idx)) return;

    if (item.restriccion === 'PRIMERO') {
      let pos = buscarSlotLibreDesde_(slots, 0, 1);
      if (pos >= 0) {
        slots[pos] = item;
        usados.add(idx);
      }
    }
  });

  items.forEach(function(item, idx) {
    if (usados.has(idx)) return;

    if (item.restriccion === 'ULTIMO') {
      let pos = buscarSlotLibreDesde_(slots, total - 1, -1);
      if (pos >= 0) {
        slots[pos] = item;
        usados.add(idx);
      }
    }
  });

  let restantes = items.filter(function(_, idx) { return !usados.has(idx); });
  let finalItems = [];
  let cursor = 0;
  let origenSegmento = origin;

  while (cursor < total) {
    if (slots[cursor]) {
      finalItems.push(slots[cursor]);
      origenSegmento = slots[cursor].destino;
      cursor++;
      continue;
    }

    // Detectar hueco continuo hasta la próxima ancla manual.
    let inicioHueco = cursor;
    while (cursor < total && !slots[cursor]) cursor++;
    let cantidadHueco = cursor - inicioHueco;
    let proximaAncla = cursor < total && slots[cursor] ? slots[cursor].destino : origin;

    if (cantidadHueco > 0 && restantes.length) {
      // Reoptimizar todos los restantes entre origenSegmento y próxima ancla,
      // y tomar solo los que entran en este hueco. Así el resto se recalcula
      // según la posición manual elegida.
      const orden = obtenerOrdenOptimizadoEntre_(
        restantes.map(function(x) { return x.destino; }),
        origenSegmento,
        proximaAncla
      );

      const ordenados = orden.map(function(i) { return restantes[i]; });
      const elegidos = ordenados.slice(0, cantidadHueco);
      const elegidosSet = new Set(elegidos.map(function(x) { return x.idxOriginal + '|' + x.destino; }));

      elegidos.forEach(function(x) {
        finalItems.push(x);
        origenSegmento = x.destino;
      });

      restantes = restantes.filter(function(x) {
        return !elegidosSet.has(x.idxOriginal + '|' + x.destino);
      });
    }
  }

  // Seguridad: si por cualquier motivo quedó algo afuera, lo optimizamos al final.
  if (restantes.length) {
    const ordenFinal = obtenerOrdenOptimizadoEntre_(
      restantes.map(function(x) { return x.destino; }),
      origenSegmento,
      origin
    );
    ordenFinal.forEach(function(i) { finalItems.push(restantes[i]); });
  }

  return finalItems;
}

function buscarSlotLibreCercano_(slots, pos) {
  if (slots[pos] === null) return pos;

  for (let d = 1; d < slots.length; d++) {
    const der = pos + d;
    const izq = pos - d;
    if (der < slots.length && slots[der] === null) return der;
    if (izq >= 0 && slots[izq] === null) return izq;
  }

  return -1;
}

function buscarSlotLibreDesde_(slots, start, paso) {
  for (let i = start; i >= 0 && i < slots.length; i += paso) {
    if (slots[i] === null) return i;
  }
  return -1;
}


function obtenerRestriccionDestino_(raw, normalizado, restricciones) {
  const candidatos = [
    cleanStr_(raw),
    cleanStr_(normalizado),
    cleanStr_(raw).toUpperCase(),
    cleanStr_(normalizado).toUpperCase()
  ];

  for (let i = 0; i < candidatos.length; i++) {
    let v = cleanStr_(restricciones[candidatos[i]] || '').toUpperCase();
    if (/^\d+$/.test(v)) v = 'POS_' + v;
    if (v === 'PRIMERO' || v === 'ULTIMO' || /^POS_\d+$/.test(v)) return v;
  }

  return 'AUTO';
}

function obtenerOrdenOptimizadoSimple_(destinos) {
  return obtenerOrdenOptimizadoEntre_(destinos, 'Benavidez, Buenos Aires, Argentina', 'Benavidez, Buenos Aires, Argentina');
}

function obtenerOrdenOptimizadoEntre_(destinos, origen, destinoFinal) {
  if (!destinos || destinos.length <= 1) return destinos.map(function(_, i) { return i; });

  try {
    const df = Maps.newDirectionFinder()
      .setOrigin(origen || 'Benavidez, Buenos Aires, Argentina')
      .setDestination(destinoFinal || 'Benavidez, Buenos Aires, Argentina')
      .setMode(Maps.DirectionFinder.Mode.DRIVING)
      .setOptimizeWaypoints(true);

    destinos.forEach(function(c) { df.addWaypoint(c); });
    const res = df.getDirections();

    if (res.status === 'OK' && res.routes && res.routes.length && res.routes[0].waypoint_order) {
      return res.routes[0].waypoint_order;
    }
  } catch (e) {}

  return destinos.map(function(_, i) { return i; });
}

function normalizarDestinoMaps_(txt) {
  let s = cleanStr_(txt);
  if (!s) return '';

  // Si ya viene completo con Argentina, no tocar.
  if (/ARGENTINA/i.test(s)) return s;

  // Si viene CABA, Capital o GBA, agregamos Argentina sin forzar provincia dos veces.
  if (/CABA|CAPITAL FEDERAL|BUENOS AIRES/i.test(s)) return s + ', Argentina';

  // Para direcciones tipo "CALLE 123, SAN MARTIN".
  return s + ', Buenos Aires, Argentina';
}

/*******************************************************
 * TARIFAS Y COSTOS
 *******************************************************/
function buscarTarifaVenta(p, tabla) {
  const ruta = cleanStr_(p.ruta || '').toUpperCase();
  const urgencia = cleanStr_(p.urgencia || '').toUpperCase();
  const peso = toNumber_(p.peso);

  for (let i = 1; i < tabla.length; i++) {
    const r = tabla[i];
    const codRuta = cleanStr_(r[0]).toUpperCase();
    const urgTabla = cleanStr_(r[1]).toUpperCase();
    const minKg = toNumber_(r[2]) || 0;
    const maxKg = toNumber_(r[3]) || 999999999;
    const importe = toNumber_(r[4]);

    if (!codRuta) continue;

    const coincideRuta = ruta.indexOf(codRuta) >= 0 || codRuta.indexOf(ruta) >= 0;
    const coincideUrg = !urgTabla || urgencia.indexOf(urgTabla) >= 0 || urgTabla.indexOf(urgencia) >= 0;

    if (coincideRuta && coincideUrg && peso >= minKg && peso <= maxKg) {
      return importe;
    }
  }

  return 0;
}

function buscarCostoCompra(c, km, tabla) {
  const transporte = cleanStr_(c.transporte || '');
  const equipo = cleanStr_(c.equipo || '');
  const zona = cleanStr_(c.zona || '');
  const vueltaSel = cleanStr_(c.vuelta || '').toLowerCase().indexOf('segunda') >= 0 ? 'segunda' : 'primera';
  const esSLI = transporte.toUpperCase().indexOf('SLI') >= 0;

  for (let i = 1; i < tabla.length; i++) {
    const r = tabla[i];
    const t = cleanStr_(r[0]);
    const eq = cleanStr_(r[1]);
    const valor = toNumber_(r[2]);
    const z = cleanStr_(r[3]);
    const vueltaTablaRaw = cleanStr_(r[4]);
    const vueltaTabla = vueltaTablaRaw.toLowerCase().indexOf('segunda') >= 0 ? 'segunda' : 'primera';

    if (t === transporte && eq === equipo && z === zona && (vueltaTabla === vueltaSel || vueltaTablaRaw === '')) {
      return esSLI ? valor * toNumber_(km) : valor;
    }
  }

  return 0;
}

function buscarPeaje(c, corredor, tabla) {
  if (cleanStr_(c.transporte).toUpperCase().indexOf('SLI') < 0) return 0;

  const corr = cleanStr_(corredor || '').toUpperCase();
  const equipo = cleanStr_(c.equipo || '').toUpperCase();

  for (let i = 1; i < tabla.length; i++) {
    const r = tabla[i];
    if (cleanStr_(r[0]).toUpperCase() === corr && cleanStr_(r[1]).toUpperCase() === equipo) {
      return toNumber_(r[2]);
    }
  }

  return 0;
}

function buscarCostoAyudante(c, tabla) {
  if (cleanStr_(c.ayudante) !== 'Si') return 0;

  const transporte = cleanStr_(c.transporte || '');
  const equipo = cleanStr_(c.equipo || '');
  const zona = cleanStr_(c.zona || '');

  for (let i = 1; i < tabla.length; i++) {
    const r = tabla[i];
    if (cleanStr_(r[0]) === transporte && cleanStr_(r[1]) === equipo && cleanStr_(r[2]) === zona) {
      return toNumber_(r[3]);
    }
  }

  return 0;
}

function calcularTopRanking_(tablaCompra, tablaPeajes, tablaAyudante, ctx) {
  const vistos = {};
  const opciones = [];
  const vueltaSel = cleanStr_(ctx.vuelta || '').toLowerCase().indexOf('segunda') >= 0 ? 'segunda' : 'primera';

  for (let i = 1; i < tablaCompra.length; i++) {
    const r = tablaCompra[i];
    const transporte = cleanStr_(r[0]);
    const equipo = cleanStr_(r[1]);
    const zona = cleanStr_(r[3]);
    const vueltaRaw = cleanStr_(r[4]);
    const vueltaTabla = vueltaRaw.toLowerCase().indexOf('segunda') >= 0 ? 'segunda' : 'primera';

    if (!transporte || !equipo) continue;
    if (zona !== ctx.zona) continue;
    if (!(vueltaTabla === vueltaSel || vueltaRaw === '')) continue;
    if (getCapacidad(equipo) < toNumber_(ctx.kilosTotales)) continue;

    const clave = transporte + '|' + equipo;
    if (vistos[clave]) continue;
    vistos[clave] = true;

    const cam = {
      transporte: transporte,
      equipo: equipo,
      zona: ctx.zona,
      vuelta: ctx.vuelta,
      ayudante: ctx.ayudante
    };

    const costoFlete = buscarCostoCompra(cam, ctx.km, tablaCompra);
    const peaje = buscarPeaje(cam, ctx.corredorPeaje, tablaPeajes);
    const ayudante = buscarCostoAyudante(cam, tablaAyudante);
    const costoTotal = costoFlete + peaje + ayudante;
    const rentabilidad = toNumber_(ctx.ventaTotal) - costoTotal;
    const margen = toNumber_(ctx.ventaTotal) > 0 ? (rentabilidad / toNumber_(ctx.ventaTotal)) * 100 : 0;

    opciones.push({
      transporte: transporte,
      equipo: equipo,
      costoTotal: costoTotal,
      rentabilidad: rentabilidad,
      margen: margen
    });
  }

  opciones.sort(function(a, b) {
    return b.margen - a.margen;
  });

  return opciones.slice(0, 3);
}

/*******************************************************
 * UTILIDADES
 *******************************************************/
function getCapacidad(e) {
  const eq = cleanStr_(e).toUpperCase().replace(/\s+/g, '');
  if (eq === '0.5TN' || eq.indexOf('0.5') >= 0 || eq.indexOf('500KG') >= 0) return 500;
  if (eq === '2TN') return 2000;
  if (eq === '4TN') return 4000;
  if (eq === '8TN') return 8000;
  if (eq === '14TN') return 14000;
  if (eq.indexOf('SEMI') >= 0) return 28000;
  return 4000;
}

function cleanStr_(v) {
  return String(v === null || v === undefined ? '' : v).trim();
}

function toNumber_(v) {
  if (typeof v === 'number') return isNaN(v) ? 0 : v;
  let s = cleanStr_(v);
  if (!s) return 0;

  // Soporta formatos es-AR: 1.234,56 y también 1234.56
  if (s.indexOf(',') >= 0) {
    s = s.replace(/\./g, '').replace(',', '.');
  }

  s = s.replace(/[^0-9.\-]/g, '');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}
