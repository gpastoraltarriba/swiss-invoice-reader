'use strict';

// Gmail, Drive, la hoja y la llamada a Gemini.
// La decisión de «Revisar» no está aquí: está en Logica.gs, que es lo que cubren los tests.

function procesarBandeja() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    Logger.log('Otra pasada está en curso. Esta se salta.');
    return resumenVacio({ ocupado: true });
  }
  try {
    return procesarBandejaConLock();
  } finally {
    lock.releaseLock();
  }
}

function resumenVacio(extra) {
  var base = {
    ocupado: false,
    sinClave: false,
    nuevas: 0,
    paraRevisar: 0,
    errores: 0,
    ignoradas: 0,
    pendientes: 0,
    llamadas: 0
  };
  if (!extra) return base;
  var claves = Object.keys(extra);
  for (var i = 0; i < claves.length; i++) base[claves[i]] = extra[claves[i]];
  return base;
}

function procesarBandejaConLock() {
  var resumen = resumenVacio();
  var props = PropertiesService.getScriptProperties();
  var clave = props.getProperty('GEMINI_API_KEY');
  if (!clave || !String(clave).trim()) {
    resumen.sinClave = true;
    registrar('ERROR', 'Falta GEMINI_API_KEY en las propiedades del script. Sin esa clave no puedo leer facturas.');
    return resumen;
  }
  clave = String(clave).trim();

  try {
    if (!props.getProperty('ACTIVADOR_RESUMEN')) asegurarActivadorResumen();
  } catch (eActivador) {
    Logger.log('No pude instalar el activador del resumen: ' + eActivador);
  }
  try {
    if (!props.getProperty('ACTIVADOR_VENCIMIENTOS')) asegurarActivadorVencimientos();
  } catch (eActivadorPagos) {
    Logger.log('No pude instalar el activador de vencimientos: ' + eActivadorPagos);
  }

  try {
    asegurarZonaHoraria(obtenerLibro());
    compactarFacturas(asegurarHojaFacturas(obtenerLibro()));
  } catch (eCompactar) {
    registrar('ERROR', 'No pude ordenar las filas de Facturas: ' + eCompactar.message);
  }

  if (pausaCupoActiva(props.getProperty('PAUSA_GEMINI'), fechaPacificoHoy())) {
    Logger.log('Cupo diario de Gemini agotado. Espero a que se renueve.');
    resumen.pendientes = 1;
    resumen.cupoGemini = true;
    return resumen;
  }

  var config = leerConfig();
  if (!consultaIncluyeEtiqueta(config.consultaGmail, config.etiquetaProcesadas)) {
    registrar('AVISO', 'La búsqueda de Gmail no excluye la etiqueta «' + config.etiquetaProcesadas + '». Así puedes volver a procesar los mismos correos.');
  }

  var libro = obtenerLibro();
  var hoja = asegurarHojaFacturas(libro);
  var ids = idsInternos(hoja);
  var existentes = filasParaDuplicados(hoja);
  var etiquetaOk = asegurarEtiqueta(config.etiquetaProcesadas);
  var etiquetaErr = asegurarEtiqueta(config.etiquetaError);
  var carpeta;
  try {
    carpeta = asegurarCarpetaRaiz(config, { forzarNueva: false });
  } catch (eCarpeta) {
    registrar('ERROR', 'No pude abrir la carpeta de Drive: ' + eCarpeta.message);
    return resumen;
  }

  var hoy = Utilities.formatDate(new Date(), zonaHoraria(), 'yyyy-MM-dd');
  var cupo = leerCupo(hoy);
  var margen = cupoTrasConsumo(cupo, config.maxPorEjecucion, config.maxPorDia, hoy);
  if (margen.consumir <= 0) {
    var yaAvisado = props.getProperty('CUPOS_AVISADO');
    if (yaAvisado !== hoy) {
      registrar('AVISO', 'Cupo diario agotado (' + config.maxPorDia + '). El resto de facturas espera a mañana. Puedes subir «Máximo por día» en Config si tu cuenta de Gemini lo permite.');
      props.setProperty('CUPOS_AVISADO', hoy);
    }
    resumen.pendientes = 1;
    return resumen;
  }

  var hilos;
  try {
    hilos = GmailApp.search(config.consultaGmail, 0, Math.min(50, Math.max(margen.consumir * 3, 10)));
  } catch (eBusqueda) {
    registrar('ERROR', 'No pude buscar en Gmail: ' + eBusqueda.message);
    return resumen;
  }

  var avisos = [];
  var llamadas = 0;
  var ctx = {
    config: config,
    clave: clave,
    carpeta: carpeta,
    hoja: hoja,
    ids: ids,
    existentes: existentes,
    etiquetaOk: etiquetaOk,
    etiquetaErr: etiquetaErr,
    tope: margen.consumir,
    avisos: avisos,
    resumen: resumen
  };

  // Repaso: respuestas nuevas dentro de hilos que ya tienen la etiqueta de hechas.
  var deRepaso = {};
  hilos = Array.prototype.slice.call(hilos);
  if (consultaIncluyeEtiqueta(config.consultaGmail, config.etiquetaProcesadas)) {
    try {
      var vistos = {};
      for (var v = 0; v < hilos.length; v++) vistos[hilos[v].getId()] = true;
      var repaso = GmailApp.search('label:' + etiquetaParaBusqueda(config.etiquetaProcesadas) + ' has:attachment newer_than:7d', 0, 30);
      for (var r = 0; r < repaso.length; r++) {
        var idHilo = repaso[r].getId();
        if (vistos[idHilo]) continue;
        vistos[idHilo] = true;
        deRepaso[idHilo] = true;
        hilos.push(repaso[r]);
      }
    } catch (eRepaso) {
      Logger.log('No pude hacer la búsqueda de repaso: ' + eRepaso);
    }
  }
  ctx.mensajesConFila = mensajesConFila(ids);

  for (var i = 0; i < hilos.length && llamadas < margen.consumir; i++) {
    ctx.llamadas = llamadas;
    ctx.repaso = !!deRepaso[hilos[i].getId()];
    var resultado = procesarHilo(hilos[i], ctx);
    llamadas = resultado.llamadas;
    if (resultado.parar) break;
  }

  if (llamadas > 0) guardarCupo(cupoTrasConsumo(cupo, llamadas, config.maxPorDia, hoy));
  resumen.llamadas = llamadas;

  if (config.avisarPorEmail && correoValido(config.emailAvisos) && avisos.length) {
    try {
      MailApp.sendEmail(config.emailAvisos, asuntoAviso(avisos.length), textoAviso(avisos));
    } catch (eCorreo) {
      registrar('ERROR', 'No pude enviar el aviso: ' + eCorreo.message);
    }
  } else if (config.avisarPorEmail && config.emailAvisos && avisos.length && !correoValido(config.emailAvisos)) {
    registrar('AVISO', 'Hay facturas para revisar, pero «Correo de avisos» no parece un correo. No he enviado nada.');
  }

  if (resumen.nuevas || resumen.errores || resumen.paraRevisar) {
    registrar('INFO', 'Pasada terminada. Nuevas: ' + resumen.nuevas + '. Para revisar: ' + resumen.paraRevisar + '. Errores: ' + resumen.errores + '.');
  } else {
    Logger.log('Pasada sin facturas nuevas.');
  }
  return resumen;
}

function mensajesConFila(ids) {
  var set = {};
  var claves = Object.keys(ids);
  for (var i = 0; i < claves.length; i++) set[claves[i].split('|')[0]] = true;
  return set;
}

function asegurarZonaHoraria(libro) {
  if (libro.getSpreadsheetTimeZone() !== 'Europe/Zurich') libro.setSpreadsheetTimeZone('Europe/Zurich');
}

function fechaPacificoHoy() {
  return Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');
}

function procesarHilo(hilo, ctx) {
  var mensajes = hilo.getMessages();
  var huboErrorPermanente = false;
  var quedoPendiente = false;
  var vioFactura = false;
  var ignoradasHilo = 0;
  var llamadas = ctx.llamadas;
  var parar = false;
  var inicio = 0;

  if (ctx.repaso) {
    var idsMsg = [];
    for (var k = 0; k < mensajes.length; k++) idsMsg.push(mensajes[k].getId());
    inicio = primerMensajeNuevoEnHilo(idsMsg, ctx.mensajesConFila);
    if (inicio === -1) return { llamadas: llamadas, parar: false };
  }

  for (var m = inicio; m < mensajes.length && !parar; m++) {
    var mensaje = mensajes[m];
    var adjuntos = adjuntosDe(mensaje);
    for (var a = 0; a < adjuntos.length; a++) {
      var adj = adjuntos[a];
      var decision = decidirSiIgnorarAdjunto({
        fileName: adj.getName(),
        mimeType: adj.getContentType(),
        size: adj.getSize()
      }, ctx.config);
      if (decision.ignorar) {
        ignoradasHilo++;
        ctx.resumen.ignoradas++;
        Logger.log('Ignoro «' + adj.getName() + '» (' + decision.motivo + ', ' + adj.getSize() + ' bytes).');
        continue;
      }
      var idInterno = mensaje.getId() + '|' + adj.getName() + '|' + adj.getSize();
      if (ctx.ids[idInterno]) {
        vioFactura = true;
        continue;
      }
      if (!decision.demasiadoGrande && llamadas >= ctx.tope) {
        quedoPendiente = true;
        ctx.resumen.pendientes++;
        continue;
      }

      var resultado = procesarUnAdjunto(adj, mensaje, decision, idInterno, ctx, llamadas);
      if (resultado.transitorio) {
        llamadas += 1;
        quedoPendiente = true;
        ctx.resumen.pendientes++;
        parar = true;
        break;
      }
      ctx.ids[idInterno] = true;
      ctx.mensajesConFila[mensaje.getId()] = true;
      vioFactura = true;
      if (resultado.llamoGemini) llamadas += 1;
      ctx.existentes.push({
        proveedor: resultado.proveedor,
        numero: resultado.numero,
        total: resultado.total
      });
      ctx.resumen.nuevas++;
      if (resultado.revisar) {
        ctx.resumen.paraRevisar++;
        ctx.avisos.push(resultado.aviso);
      }
      if (resultado.error) {
        huboErrorPermanente = true;
        ctx.resumen.errores++;
      }
    }
  }

  if (!quedoPendiente) {
    hilo.addLabel(ctx.etiquetaOk);
    if (huboErrorPermanente) hilo.addLabel(ctx.etiquetaErr);
    if (!vioFactura && ignoradasHilo > 0) {
      registrar('INFO', 'Un correo solo tenía logos, firmas o archivos que no son facturas. Lo he marcado como procesado.');
    }
  }
  return { llamadas: llamadas, parar: parar };
}

function procesarUnAdjunto(adj, mensaje, decision, idInterno, ctx, llamadasYaHechas) {
  var fechaRecepcion = mensaje.getDate();
  var remitente = String(mensaje.getFrom() || '').slice(0, 300);
  var extraccion;
  var llamo = false;
  var bytes = null;
  try {
    bytes = adj.getBytes();
  } catch (eBytes) {
    extraccion = extraccionVacia('No pude leer el adjunto «' + adj.getName() + '»: ' + eBytes.message);
  }

  if (!extraccion && decision.demasiadoGrande) {
    extraccion = extraccionVacia(
      'El archivo pesa más de ' + ctx.config.maxMb + ' MB, así que no lo he enviado a Gemini. Reenvíalo más pequeño (una foto comprimida o un PDF).'
    );
  } else if (!extraccion) {
    try {
      if (llamadasYaHechas > 0 && ctx.config.pausaEntreLlamadasMs > 0) {
        Utilities.sleep(ctx.config.pausaEntreLlamadasMs);
      }
      var base64 = Utilities.base64Encode(bytes);
      var texto = llamarGemini(base64, decision.mime, ctx.clave, ctx.config);
      llamo = true;
      extraccion = interpretarRespuestaGemini(texto);
    } catch (e) {
      if (e.configuracion) {
        ctx.resumen.errorConfig = true;
        var props = PropertiesService.getScriptProperties();
        var marca = (e.codigo || '') + '|' + Utilities.formatDate(new Date(), zonaHoraria(), 'yyyy-MM-dd HH');
        if (props.getProperty('AVISO_CONFIG') !== marca) {
          props.setProperty('AVISO_CONFIG', marca);
          registrar('ERROR', 'Gemini no acepta la configuración (' + e.codigo + '). No es culpa de la factura: revisa «Modelo de Gemini» en Config o la clave GEMINI_API_KEY. No marco el correo ni añado fila; se leerá en cuanto lo arregles. ' + ocultarSecreto(e.message, ctx.clave));
        }
        return { transitorio: true, llamoGemini: true };
      }
      if (e.cupoAgotado) {
        PropertiesService.getScriptProperties().setProperty('PAUSA_GEMINI', fechaPacificoHoy());
        registrar('AVISO', 'Se ha acabado el cupo diario de Gemini de tu clave. Paro hasta que se renueve (hacia las 09:00 de aquí) para no gastar intentos. Los correos esperan sin etiqueta. Si activas la facturación de Gemini, usa Facturas en orden → Reanudar Gemini ahora.');
        return { transitorio: true, llamoGemini: true };
      }
      if (e.transitorio) {
        registrar('AVISO', 'Gemini no está disponible ahora (' + (e.codigo || 'red') + '). Dejo el correo sin la etiqueta de procesadas para reintentarlo. ' + ocultarSecreto(e.message, ctx.clave));
        return { transitorio: true, llamoGemini: true };
      }
      llamo = true;
      extraccion = extraccionVacia(ocultarSecreto(e.message, ctx.clave));
    }
  }

  var preparada = prepararFila(extraccion, {
    fechaRecepcion: fechaRecepcion,
    extension: decision.extension
  }, ctx.config, ctx.existentes);

  var url = '';
  var guardado = false;
  try {
    var carpetaMes = obtenerSubcarpeta(ctx.carpeta, preparada.subcarpeta);
    var nombre = nombreDisponible(carpetaMes, preparada.nombreArchivo);
    var blob = Utilities.newBlob(bytes || adj.getBytes(), decision.mime || adj.getContentType(), nombre);
    var archivo = carpetaMes.createFile(blob);
    url = archivo.getUrl();
    guardado = true;
  } catch (eDrive) {
    preparada.revisar = true;
    preparada.motivos = preparada.motivos.concat(['No pude guardar el archivo en Drive: ' + eDrive.message]);
    registrar('ERROR', 'No pude guardar el archivo en Drive: ' + eDrive.message);
  }

  anadirFilaFactura(ctx.hoja, {
    fechaRecepcion: fechaRecepcion,
    remitente: remitente,
    proveedor: preparada.proveedor,
    fecha: preparada.fecha,
    numero: preparada.numero,
    neto: preparada.neto,
    textoTipoMwst: preparada.textoTipoMwst,
    mwst: preparada.mwst,
    total: preparada.total,
    moneda: preparada.moneda,
    confianza: preparada.confianza,
    urlArchivo: url,
    revisar: preparada.revisar,
    motivos: preparada.motivos,
    idioma: preparada.idioma,
    idInterno: idInterno,
    vencimiento: preparada.vencimiento,
    pagada: preparada.pagada
  });

  var detalle = (preparada.proveedor || adj.getName()) + (preparada.numero ? ' nº ' + preparada.numero : '');
  if (preparada.idioma) detalle += ' (' + preparada.idioma + ')';
  registrar(preparada.error || !guardado ? 'ERROR' : 'OK', detalle + ' — ' + (preparada.revisar ? unirMotivos(preparada.motivos) : 'leída'));
  if (guardado) enviarFacturaABexioSiToca(archivo, ctx.config, detalle);

  return {
    transitorio: false,
    llamoGemini: llamo,
    revisar: preparada.revisar,
    error: !!(preparada.error || !guardado),
    proveedor: preparada.proveedor,
    numero: preparada.numero,
    total: preparada.total,
    aviso: {
      proveedor: preparada.proveedor,
      numero: preparada.numero,
      total: preparada.total,
      moneda: preparada.moneda,
      motivos: preparada.motivos,
      url: url
    }
  };
}

function adjuntosDe(mensaje) {
  try {
    return mensaje.getAttachments({ includeInlineImages: true, includeAttachments: true });
  } catch (e) {
    return mensaje.getAttachments();
  }
}

function llamarGemini(base64, mime, clave, config) {
  try {
    return pedirAGemini(base64, mime, clave, config, config.pensamiento);
  } catch (e) {
    // Algunos modelos rechazan el presupuesto 0. Una segunda llamada, sin ese campo, evita dejar todas las filas en error.
    if (e.codigo === 400 && config.pensamiento === 0 && /think/i.test(e.message || '')) {
      registrar('AVISO', 'Este modelo no acepta «Pensamiento de Gemini» en 0. Lo reintento sin ese ajuste. Si vuelve a pasar, pon 128 en Config.');
      return pedirAGemini(base64, mime, clave, config, null);
    }
    throw e;
  }
}

function pedirAGemini(base64, mime, clave, config, pensamiento) {
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/'
    + encodeURIComponent(config.modeloGemini)
    + ':generateContent';
  var ajustes = pensamiento == null ? {} : { pensamiento: pensamiento };
  var cuerpo = construirCuerpoGemini(base64, mime, ajustes);
  var opciones = {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': clave },
    payload: JSON.stringify(cuerpo),
    muteHttpExceptions: true
  };
  var max = config.intentosGemini || 3;
  var ultimoTexto = '';
  var ultimoCodigo = 0;

  for (var i = 1; i <= max; i++) {
    var res;
    try {
      res = UrlFetchApp.fetch(url, opciones);
    } catch (eRed) {
      if (i < max) {
        Utilities.sleep(esperaReintentoMs(i, 2000));
        continue;
      }
      var errorRed = new Error('No pude conectar con Gemini: ' + eRed.message);
      errorRed.transitorio = true;
      errorRed.codigo = 0;
      throw errorRed;
    }
    ultimoCodigo = res.getResponseCode();
    ultimoTexto = ocultarSecreto(res.getContentText() || '', clave);
    if (ultimoCodigo === 200) return ultimoTexto;
    if (esCupoDiarioAgotado(ultimoCodigo, ultimoTexto)) break;
    if (decidirReintento(ultimoCodigo) && i < max) {
      Utilities.sleep(esperaReintentoMs(i, 2000));
      continue;
    }
    break;
  }

  var detalle = '';
  try {
    var json = JSON.parse(ultimoTexto);
    if (json.error && json.error.message) detalle = json.error.message;
  } catch (eJson) {
    detalle = ultimoTexto.slice(0, 300);
  }
  var error = new Error(recortar('Gemini respondió ' + ultimoCodigo + (detalle ? '. ' + detalle : '.'), 400));
  error.transitorio = decidirReintento(ultimoCodigo);
  error.cupoAgotado = esCupoDiarioAgotado(ultimoCodigo, ultimoTexto);
  error.configuracion = esErrorDeConfiguracion(ultimoCodigo, ultimoTexto);
  error.codigo = ultimoCodigo;
  throw error;
}

function obtenerLibro() {
  var activo = null;
  try {
    activo = SpreadsheetApp.getActiveSpreadsheet();
  } catch (e) {
    activo = null;
  }
  if (activo) return activo;
  var prop = PropertiesService.getScriptProperties().getProperty('ID_HOJA');
  if (prop) return SpreadsheetApp.openById(prop);
  throw new Error('No encuentro la hoja. Ábrela y ejecuta setup desde el menú Facturas en orden.');
}

function leerConfig() {
  var libro = obtenerLibro();
  var hoja = libro.getSheetByName('Config');
  if (!hoja || hoja.getLastRow() < 1) return configDefecto();
  return parsearConfigPlana(hoja.getRange(1, 1, hoja.getLastRow(), 2).getValues());
}

function leerValorConfig(libro, clave) {
  var hoja = libro.getSheetByName('Config');
  if (!hoja || hoja.getLastRow() < 1) return '';
  var datos = hoja.getRange(1, 1, hoja.getLastRow(), 2).getValues();
  var buscada = String(clave).trim().toUpperCase();
  for (var i = 0; i < datos.length; i++) {
    if (String(datos[i][0]).trim().toUpperCase() === buscada) return datos[i][1] == null ? '' : String(datos[i][1]).trim();
  }
  return '';
}

function ponerValorConfig(libro, clave, valor, soloSiVacio) {
  var hoja = libro.getSheetByName('Config');
  if (!hoja || hoja.getLastRow() < 1) return;
  var datos = hoja.getRange(1, 1, hoja.getLastRow(), 2).getValues();
  var buscada = String(clave).trim().toUpperCase();
  for (var i = 0; i < datos.length; i++) {
    if (String(datos[i][0]).trim().toUpperCase() === buscada) {
      if (!soloSiVacio || datos[i][1] === '' || datos[i][1] === null) {
        hoja.getRange(i + 1, 2).setValue(valor);
      }
      return;
    }
  }
}

function asegurarHojaFacturas(libro) {
  var hoja = libro.getSheetByName('Facturas');
  if (!hoja) {
    var hojas = libro.getSheets();
    if (hojas.length === 1 && hojas[0].getLastRow() === 0) {
      hojas[0].setName('Facturas');
      hoja = hojas[0];
    } else {
      hoja = libro.insertSheet('Facturas', 0);
    }
  }
  var columnas = columnasFacturas();
  var actuales = hoja.getRange(1, 1, 1, columnas.length).getValues()[0];
  var vacia = true;
  for (var i = 0; i < actuales.length; i++) {
    if (actuales[i] !== '' && actuales[i] != null) vacia = false;
  }
  if (vacia) {
    hoja.getRange(1, 1, 1, columnas.length).setValues([columnas]);
  } else {
    for (var c = 0; c < columnas.length; c++) {
      if (!actuales[c]) hoja.getRange(1, c + 1).setValue(columnas[c]);
    }
  }
  aplicarFormatoFacturas(hoja);
  return hoja;
}

function aplicarFormatoFacturas(hoja) {
  hoja.setFrozenRows(1);
  hoja.setTabColor('#1B3A4B');
  hoja.getRange('A:A').setNumberFormat('dd/mm/yyyy hh:mm');
  hoja.getRange('D:D').setNumberFormat('dd/mm/yyyy');
  // Nº de factura como texto: si no, «0042» pierde el cero y 4711 se trata como número.
  hoja.getRange('E:E').setNumberFormat('@');
  hoja.getRange('F:F').setNumberFormat('#,##0.00');
  hoja.getRange('H:I').setNumberFormat('#,##0.00');
  hoja.getRange('K:K').setNumberFormat('0.00');
  hoja.getRange('Q:Q').setNumberFormat('dd/mm/yyyy');
  hoja.getRange('G:G').setWrap(true);
  hoja.getRange('N:N').setWrap(true);
  hoja.setColumnWidth(1, 150);
  hoja.setColumnWidth(2, 220);
  hoja.setColumnWidth(3, 200);
  hoja.setColumnWidth(4, 110);
  hoja.setColumnWidth(5, 130);
  hoja.setColumnWidth(6, 100);
  hoja.setColumnWidth(7, 240);
  hoja.setColumnWidth(8, 100);
  hoja.setColumnWidth(9, 100);
  hoja.setColumnWidth(10, 80);
  hoja.setColumnWidth(11, 100);
  hoja.setColumnWidth(12, 120);
  hoja.setColumnWidth(13, 90);
  hoja.setColumnWidth(14, 360);
  hoja.setColumnWidth(15, 80);
  hoja.setColumnWidth(17, 110);
  hoja.setColumnWidth(18, 80);
  hoja.getRange(1, 1, 1, COLUMNAS_FACTURAS).setFontWeight('bold').setBackground('#1B3A4B').setFontColor('#ffffff');
  hoja.getRange(1, 16).setNote('Lo usa el script para no cargar dos veces el mismo adjunto. No lo borres ni lo enseñes: está oculta a propósito.');
  hoja.getRange(1, 17).setNote('Día en que hay que pagar la factura. Lo lee Gemini; si está mal o vacío, puedes escribirlo tú.');
  hoja.getRange(1, 18).setNote('Márcala cuando pagues la factura: dejamos de avisarte de su vencimiento.');
  hoja.getRange(1, 19).setNote('Lo usa el script para no repetir el mismo aviso de pago. Oculta a propósito.');
  hoja.hideColumns(16);
  hoja.hideColumns(19);
  if (hoja.getMaxRows() > 1) {
    hoja.getRange(2, 13, hoja.getMaxRows() - 1, 1).insertCheckboxes();
    hoja.getRange(2, 18, hoja.getMaxRows() - 1, 1).insertCheckboxes();
  }
  asegurarFormatoCondicional(hoja);
  if (!hoja.getFilter()) {
    try {
      hoja.getRange('A1:O').createFilter();
    } catch (eFiltro) {
      Logger.log('No pude crear el filtro: ' + eFiltro);
    }
  }
}

function asegurarFormatoCondicional(hoja) {
  var reglas = hoja.getConditionalFormatRules();
  var filtradas = [];
  for (var i = 0; i < reglas.length; i++) {
    var condicion = reglas[i].getBooleanCondition();
    var valores = condicion ? condicion.getCriteriaValues() : [];
    var texto = valores && valores.length ? String(valores[0]) : '';
    if (texto.indexOf('$M2=TRUE') === -1 && texto.indexOf('$M2=VERDADERO') === -1) filtradas.push(reglas[i]);
  }
  var regla = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=$M2=TRUE')
    .setBackground(COLOR_REVISION)
    .setRanges([hoja.getRange('A2:R')])
    .build();
  filtradas.push(regla);
  hoja.setConditionalFormatRules(filtradas);
}

function asegurarHojaConfig(libro) {
  var plantilla = filasConfigInicial();
  var hoja = libro.getSheetByName('Config');
  if (!hoja) hoja = libro.insertSheet('Config');
  hoja.setTabColor('#6B7C73');
  if (hoja.getLastRow() === 0) {
    hoja.getRange(1, 1, plantilla.length, 3).setValues(plantilla);
    formatoConfig(hoja);
    return hoja;
  }
  var ultima = hoja.getLastRow();
  var datos = hoja.getRange(1, 1, ultima, 3).getValues();
  var posicion = {};
  for (var i = 0; i < datos.length; i++) {
    posicion[String(datos[i][0]).trim().toUpperCase()] = i + 1;
  }
  if (!posicion.CLAVE) hoja.getRange(1, 1, 1, 3).setValues([plantilla[0]]);
  var faltan = [];
  for (var f = 1; f < plantilla.length; f++) {
    var clave = String(plantilla[f][0]).trim().toUpperCase();
    if (!posicion[clave]) faltan.push(plantilla[f]);
    else hoja.getRange(posicion[clave], 3).setValue(plantilla[f][2]);
  }
  if (faltan.length) hoja.getRange(hoja.getLastRow() + 1, 1, faltan.length, 3).setValues(faltan);
  formatoConfig(hoja);
  return hoja;
}

function formatoConfig(hoja) {
  hoja.setFrozenRows(1);
  hoja.setColumnWidth(1, 250);
  hoja.setColumnWidth(2, 320);
  hoja.setColumnWidth(3, 560);
  hoja.getRange('C:C').setWrap(true);
  hoja.getRange('1:1').setFontWeight('bold').setBackground('#1B3A4B').setFontColor('#ffffff');
  if (hoja.getMaxRows() > 1) hoja.getRange(2, 1, hoja.getMaxRows() - 1, 1).setFontWeight('bold');
}

function asegurarHojaRegistro(libro) {
  var hoja = libro.getSheetByName('Registro');
  if (!hoja) hoja = libro.insertSheet('Registro');
  hoja.setTabColor('#C4B59A');
  if (hoja.getLastRow() === 0 || hoja.getRange(1, 1).getValue() === '') {
    hoja.getRange(1, 1, 1, 3).setValues([['Fecha', 'Nivel', 'Detalle']]);
  }
  hoja.setFrozenRows(1);
  hoja.getRange('A:A').setNumberFormat('dd/mm/yyyy hh:mm');
  hoja.setColumnWidth(1, 160);
  hoja.setColumnWidth(2, 90);
  hoja.setColumnWidth(3, 680);
  hoja.getRange('C:C').setWrap(true);
  hoja.getRange('1:1').setFontWeight('bold').setBackground('#1B3A4B').setFontColor('#ffffff');
  return hoja;
}

// getLastRow() cuenta las casillas vacías de la columna Revisar como filas usadas.
// Esto mira solo si hay fecha (A) o id interno (P).
function filasConDatos(hoja) {
  var max = hoja.getMaxRows();
  if (max < 2) return [];
  var a = hoja.getRange(2, 1, max - 1, 1).getValues();
  var p = hoja.getRange(2, 16, max - 1, 1).getValues();
  var filas = [];
  for (var i = 0; i < a.length; i++) {
    if ((a[i][0] !== '' && a[i][0] != null) || (p[i][0] !== '' && p[i][0] != null)) filas.push(i + 2);
  }
  return filas;
}

function ultimaFilaConDatos(hoja) {
  var filas = filasConDatos(hoja);
  return filas.length ? filas[filas.length - 1] : 1;
}

// Sube las facturas que quedaron abajo (por el fallo de getLastRow) y quita los huecos.
function compactarFacturas(hoja) {
  var filas = filasConDatos(hoja);
  var movidas = 0;
  for (var i = 0; i < filas.length; i++) {
    var destino = i + 2;
    var origen = filas[i];
    if (origen === destino) continue;
    hoja.getRange(origen, 1, 1, COLUMNAS_FACTURAS).moveTo(hoja.getRange(destino, 1));
    hoja.getRange(origen, 13).insertCheckboxes();
    hoja.getRange(origen, 18).insertCheckboxes();
    pintarFila(hoja, origen, false);
    movidas++;
  }
  if (movidas) registrar('INFO', 'He subido ' + movidas + ' factura(s) que estaban al final de la hoja.');
  // Filas antiguas con el nº guardado como número: lo paso a texto.
  if (filas.length) {
    var rango = hoja.getRange(2, 5, filas.length, 1);
    var valores = rango.getValues();
    var cambiadas = false;
    for (var k = 0; k < valores.length; k++) {
      if (typeof valores[k][0] === 'number') {
        valores[k][0] = String(valores[k][0]);
        cambiadas = true;
      }
    }
    if (cambiadas) {
      rango.setNumberFormat('@');
      rango.setValues(valores);
    }
  }
  return movidas;
}

function idsInternos(hoja) {
  var mapa = {};
  var ultima = ultimaFilaConDatos(hoja);
  if (ultima < 2) return mapa;
  var valores = hoja.getRange(2, 16, ultima - 1, 1).getValues();
  for (var i = 0; i < valores.length; i++) {
    if (valores[i][0]) mapa[String(valores[i][0])] = true;
  }
  return mapa;
}

function filasParaDuplicados(hoja) {
  var ultima = ultimaFilaConDatos(hoja);
  if (ultima < 2) return [];
  var valores = hoja.getRange(2, 1, ultima - 1, 9).getValues();
  var filas = [];
  for (var i = 0; i < valores.length; i++) {
    filas.push({
      proveedor: valores[i][2],
      numero: valores[i][4],
      total: valores[i][8] === '' ? null : valores[i][8]
    });
  }
  return filas;
}

function anadirFilaFactura(hoja, datos) {
  var fila = ultimaFilaConDatos(hoja) + 1;
  if (fila > hoja.getMaxRows()) hoja.insertRowsAfter(hoja.getMaxRows(), 50);
  hoja.getRange(fila, 5).setNumberFormat('@');
  hoja.getRange(fila, 1, 1, COLUMNAS_FACTURAS).setValues([[
    datos.fechaRecepcion || new Date(),
    datos.remitente || '',
    datos.proveedor || '',
    isoAFechaHoja(datos.fecha),
    datos.numero === null || datos.numero === undefined ? '' : String(datos.numero),
    datos.neto === null || datos.neto === undefined ? '' : datos.neto,
    datos.textoTipoMwst || '',
    datos.mwst === null || datos.mwst === undefined ? '' : datos.mwst,
    datos.total === null || datos.total === undefined ? '' : datos.total,
    datos.moneda || '',
    datos.confianza === null || datos.confianza === undefined ? '' : datos.confianza,
    '',
    false,
    unirMotivos(datos.motivos),
    datos.idioma || '',
    datos.idInterno || '',
    isoAFechaHoja(datos.vencimiento),
    datos.pagada === true,
    ''
  ]]);
  if (datos.urlArchivo) {
    hoja.getRange(fila, 12).setRichTextValue(
      SpreadsheetApp.newRichTextValue().setText('Ver archivo').setLinkUrl(datos.urlArchivo).build()
    );
  }
  hoja.getRange(fila, 13).insertCheckboxes();
  hoja.getRange(fila, 13).setValue(datos.revisar === true);
  hoja.getRange(fila, 18).insertCheckboxes();
  hoja.getRange(fila, 18).setValue(datos.pagada === true);
  pintarFila(hoja, fila, datos.revisar === true);
  return fila;
}

function isoAFechaHoja(iso) {
  var normal = normalizarFechaIso(iso);
  if (!normal) return '';
  var p = normal.split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 12, 0, 0);
}

function registrar(nivel, detalle) {
  var texto = String(detalle || '').slice(0, 2000);
  Logger.log(nivel + ' ' + texto);
  try {
    var libro = obtenerLibro();
    var hoja = libro.getSheetByName('Registro');
    if (!hoja) hoja = asegurarHojaRegistro(libro);
    hoja.appendRow([new Date(), nivel, texto]);
  } catch (e) {
    Logger.log('No pude escribir en Registro: ' + e);
  }
}

function asegurarCarpetaRaiz(config, opciones) {
  var opt = opciones || {};
  if (config.idCarpeta && !opt.forzarNueva) {
    try {
      return DriveApp.getFolderById(config.idCarpeta);
    } catch (e) {
      registrar('AVISO', 'No encuentro la carpeta guardada. Busco o creo «' + config.nombreCarpeta + '».');
    }
  }
  if (!opt.forzarNueva) {
    var existentes = DriveApp.getFoldersByName(config.nombreCarpeta);
    if (existentes.hasNext()) return existentes.next();
    return DriveApp.createFolder(config.nombreCarpeta);
  }
  var nombre = config.nombreCarpeta;
  var titulo = opt.tituloHoja ? sanitizarNombre(opt.tituloHoja).replace(/_/g, ' ') : '';
  if (DriveApp.getFoldersByName(nombre).hasNext()) {
    nombre = config.nombreCarpeta + (titulo ? ' — ' + titulo : ' — copia');
  }
  var n = 2;
  var candidato = nombre;
  while (DriveApp.getFoldersByName(candidato).hasNext() && n < 50) {
    candidato = nombre + ' ' + n;
    n++;
  }
  return DriveApp.createFolder(candidato);
}

function obtenerSubcarpeta(raiz, nombre) {
  var it = raiz.getFoldersByName(nombre);
  if (it.hasNext()) return it.next();
  return raiz.createFolder(nombre);
}

function nombreDisponible(carpeta, nombre) {
  if (!carpeta.getFilesByName(nombre).hasNext()) return nombre;
  var punto = nombre.lastIndexOf('.');
  var base = punto > 0 ? nombre.slice(0, punto) : nombre;
  var ext = punto > 0 ? nombre.slice(punto) : '';
  var i = 2;
  var candidato = base + '_' + i + ext;
  while (carpeta.getFilesByName(candidato).hasNext() && i < 50) {
    i++;
    candidato = base + '_' + i + ext;
  }
  return candidato;
}

function asegurarEtiqueta(nombre) {
  var etiqueta = GmailApp.getUserLabelByName(nombre);
  if (!etiqueta) etiqueta = GmailApp.createLabel(nombre);
  return etiqueta;
}

function leerCupo(hoy) {
  var raw = PropertiesService.getScriptProperties().getProperty('CUPOS_DIA') || '';
  var partes = String(raw).split('|');
  if (partes[0] !== hoy) return { fecha: hoy, usados: 0 };
  return { fecha: hoy, usados: Number(partes[1]) || 0 };
}

function guardarCupo(estado) {
  PropertiesService.getScriptProperties().setProperty('CUPOS_DIA', estado.fecha + '|' + estado.usados);
}

function zonaHoraria() {
  try {
    return Session.getScriptTimeZone() || 'Europe/Zurich';
  } catch (e) {
    return 'Europe/Zurich';
  }
}

function correoValido(email) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || '').trim());
}

// ---------------------------------------------------------------------------
// Resumen mensual: lee la hoja, guarda un CSV en la carpeta del mes y lo manda
// por correo al cliente («Correo de avisos») y a su gestor («Correo del gestor»).

function leerFilasParaResumen(hoja) {
  var ultima = ultimaFilaConDatos(hoja);
  if (ultima < 2) return [];
  var rango = hoja.getRange(2, 1, ultima - 1, 16);
  var v = rango.getValues();
  var ricos = hoja.getRange(2, 12, ultima - 1, 1).getRichTextValues();
  var filas = [];
  for (var i = 0; i < v.length; i++) {
    var r = v[i];
    if ((r[0] === '' || r[0] == null) && (r[15] === '' || r[15] == null)) continue;
    var url = '';
    try {
      url = ricos[i][0] ? ricos[i][0].getLinkUrl() || '' : '';
    } catch (e) {
      url = '';
    }
    filas.push({
      fechaRecepcion: r[0],
      proveedor: r[2],
      fecha: r[3],
      numero: r[4],
      neto: typeof r[5] === 'number' ? r[5] : null,
      textoTipoMwst: r[6],
      mwst: typeof r[7] === 'number' ? r[7] : null,
      total: typeof r[8] === 'number' ? r[8] : null,
      moneda: r[9],
      url: url,
      revisar: valorRevisar(r[12]),
      motivo: r[13]
    });
  }
  return filas;
}

function destinatariosResumen(config) {
  var lista = [];
  var candidatos = [config.emailAvisos, config.correoGestor];
  for (var i = 0; i < candidatos.length; i++) {
    var partes = String(candidatos[i] || '').split(/[,;\s]+/);
    for (var j = 0; j < partes.length; j++) {
      var c = partes[j].trim();
      if (c && correoValido(c) && lista.indexOf(c.toLowerCase()) === -1) lista.push(c.toLowerCase());
    }
  }
  return lista;
}

// Devuelve { resumen, destinatarios, enviado, urlCsv }.
function enviarResumenMensual(clave) {
  var libro = obtenerLibro();
  asegurarHojaConfig(libro);
  var config = leerConfig();
  var hoja = asegurarHojaFacturas(libro);
  var resumen = construirResumenMes(leerFilasParaResumen(hoja), clave);

  var urlCsv = '';
  var urlCarpeta = '';
  var blob = Utilities.newBlob(csvResumen(resumen), 'text/csv', 'Resumen ' + clave + '.csv');
  try {
    var carpetaMes = obtenerSubcarpeta(asegurarCarpetaRaiz(config, { forzarNueva: false }), clave);
    urlCarpeta = carpetaMes.getUrl();
    var existentes = carpetaMes.getFilesByName(blob.getName());
    while (existentes.hasNext()) existentes.next().setTrashed(true);
    urlCsv = carpetaMes.createFile(blob).getUrl();
  } catch (eDrive) {
    registrar('ERROR', 'Resumen ' + clave + ': no pude guardar el CSV en Drive: ' + eDrive.message);
  }

  var destinatarios = destinatariosResumen(config);
  var enviado = false;
  if (destinatarios.length) {
    try {
      MailApp.sendEmail({
        to: destinatarios.join(','),
        subject: asuntoResumen(resumen),
        body: textoCorreoResumen(resumen, { carpeta: urlCarpeta, hoja: libro.getUrl() }),
        attachments: [blob],
        name: 'Facturas en orden'
      });
      enviado = true;
    } catch (eCorreo) {
      registrar('ERROR', 'Resumen ' + clave + ': no pude enviar el correo: ' + eCorreo.message);
    }
  }
  registrar(enviado ? 'OK' : 'AVISO', 'Resumen de ' + resumen.nombre + ': ' + resumen.facturas + ' facturas, ' +
    resumen.paraRevisar.length + ' para revisar. ' +
    (enviado ? 'Enviado a ' + destinatarios.join(', ') + '.' : 'No enviado: rellena «Correo de avisos» o «Correo del gestor» en Config.') +
    (urlCsv ? ' CSV en la carpeta ' + clave + '.' : ''));
  return { resumen: resumen, destinatarios: destinatarios, enviado: enviado, urlCsv: urlCsv };
}

// Lo lanza el activador el día 1 de cada mes.
function resumenMensualAutomatico() {
  var config = leerConfig();
  if (!config.resumenMensual) {
    Logger.log('Resumen mensual desactivado en Config.');
    return;
  }
  enviarResumenMensual(mesAnterior(new Date()));
}

function asegurarActivadorResumen() {
  var triggers = ScriptApp.getProjectTriggers();
  var hay = 0;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'resumenMensualAutomatico') {
      hay++;
      if (hay > 1) ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  if (!hay) ScriptApp.newTrigger('resumenMensualAutomatico').timeBased().onMonthDay(1).atHour(7).create();
  PropertiesService.getScriptProperties().setProperty('ACTIVADOR_RESUMEN', '1');
}

// ---------------------------------------------------------------------------
// Avisos de pago: cada mañana, las facturas sin pagar que vencen pronto o ya han
// vencido van por correo al «Correo de avisos». La decisión está en Logica.gs.

function leerFilasParaPagos(hoja) {
  var ultima = ultimaFilaConDatos(hoja);
  if (ultima < 2) return [];
  var v = hoja.getRange(2, 1, ultima - 1, COLUMNAS_FACTURAS).getValues();
  var ricos = hoja.getRange(2, 12, ultima - 1, 1).getRichTextValues();
  var filas = [];
  for (var i = 0; i < v.length; i++) {
    var r = v[i];
    if (!r[16]) continue;
    var url = '';
    try {
      url = ricos[i][0] ? ricos[i][0].getLinkUrl() || '' : '';
    } catch (e) {
      url = '';
    }
    filas.push({
      fila: i + 2,
      idInterno: String(r[15] || ''),
      proveedor: r[2],
      numero: r[4] === '' ? '' : String(r[4]),
      total: typeof r[8] === 'number' ? r[8] : null,
      moneda: r[9],
      url: url,
      vence: r[16],
      pagada: r[17],
      aviso: r[18]
    });
  }
  return filas;
}

// Devuelve { avisadas, enviado, destinatarios, motivo }.
function enviarAvisosPago() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) return { avisadas: 0, enviado: false, destinatarios: [], motivo: 'ocupado' };
  try {
    var libro = obtenerLibro();
    asegurarHojaConfig(libro);
    var config = leerConfig();
    var destinatarios = listaCorreos(config.emailAvisos).filter(correoValido);
    var hoja = asegurarHojaFacturas(libro);
    var hoy = Utilities.formatDate(new Date(), zonaHoraria(), 'yyyy-MM-dd');
    var pendientes = decidirAvisosPago(leerFilasParaPagos(hoja), hoy, config.diasAvisoPago);
    if (!pendientes.length) return { avisadas: 0, enviado: false, destinatarios: destinatarios, motivo: 'nada' };
    if (!destinatarios.length) {
      registrar('AVISO', 'Hay ' + pendientes.length + ' pago(s) por avisar, pero «Correo de avisos» está vacío o no es un correo. No he enviado nada.');
      return { avisadas: pendientes.length, enviado: false, destinatarios: [], motivo: 'sin_correo' };
    }
    try {
      MailApp.sendEmail({
        to: destinatarios.join(','),
        subject: asuntoAvisoPago(pendientes),
        body: textoAvisoPago(pendientes, libro.getUrl()),
        name: 'Facturas en orden'
      });
    } catch (eCorreo) {
      registrar('ERROR', 'No pude enviar el aviso de pagos: ' + eCorreo.message);
      return { avisadas: pendientes.length, enviado: false, destinatarios: destinatarios, motivo: 'error' };
    }
    for (var i = 0; i < pendientes.length; i++) {
      var p = pendientes[i];
      // Compruebo que la fila sigue siendo la misma factura antes de marcarla.
      var celdaId = hoja.getRange(p.fila, 16).getValue();
      if (String(celdaId || '') !== p.idInterno) continue;
      hoja.getRange(p.fila, 19).setValue(marcaAvisoPago(p.etapa, hoy));
    }
    registrar('OK', 'Aviso de pagos enviado a ' + destinatarios.join(', ') + ': ' + pendientes.map(function (p) {
      return (p.proveedor || 'sin proveedor') + ' (' + textoCuandoVence(p.dias) + ')';
    }).join('; ') + '.');
    return { avisadas: pendientes.length, enviado: true, destinatarios: destinatarios, motivo: '' };
  } finally {
    lock.releaseLock();
  }
}

// Lo lanza el activador cada mañana.
function avisosPagoAutomatico() {
  var config = leerConfig();
  if (!config.avisarVencimientos) {
    Logger.log('Avisos de vencimiento desactivados en Config.');
    return;
  }
  enviarAvisosPago();
}

function asegurarActivadorVencimientos() {
  var triggers = ScriptApp.getProjectTriggers();
  var hay = 0;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'avisosPagoAutomatico') {
      hay++;
      if (hay > 1) ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  if (!hay) ScriptApp.newTrigger('avisosPagoAutomatico').timeBased().everyDays(1).atHour(8).create();
  PropertiesService.getScriptProperties().setProperty('ACTIVADOR_VENCIMIENTOS', '1');
}

// ---------------------------------------------------------------------------
// bexio: cada factura guardada en Drive se sube también a la bandeja de entrada
// (Posteingang) de bexio, donde el cliente o su gestor la contabiliza.
// API: POST https://api.bexio.com/3.0/files, multipart, campo «file», permiso «file».
// El token va en las propiedades del script (BEXIO_TOKEN); nunca en la hoja ni en el código.

var BEXIO_API = 'https://api.bexio.com';

function tokenBexio() {
  var t = PropertiesService.getScriptProperties().getProperty('BEXIO_TOKEN');
  return t && String(t).trim() ? String(t).trim() : '';
}

function sha256Hex(texto) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(texto), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

// «conector» si hay URL del conector y este cliente tiene id; «token» con token personal; '' si nada.
function modoBexio(config) {
  var cfg = config || leerConfig();
  if (cfg.conectorBexio) return PropertiesService.getScriptProperties().getProperty('BEXIO_CLIENTE') ? 'conector' : '';
  return tokenBexio() ? 'token' : '';
}

function llamarConector(config, cuerpo) {
  var props = PropertiesService.getScriptProperties();
  cuerpo.cliente = props.getProperty('BEXIO_CLIENTE');
  cuerpo.clave = props.getProperty('BEXIO_CLAVE');
  var res = UrlFetchApp.fetch(config.conectorBexio, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(cuerpo),
    muteHttpExceptions: true
  });
  var texto = res.getContentText() || '';
  var datos;
  try {
    datos = JSON.parse(texto);
  } catch (e) {
    throw new Error('El conector de bexio no respondió bien (' + res.getResponseCode() + '). Revisa la dirección en Config.');
  }
  if (!datos.ok) throw new Error(mensajeErrorConector(datos.error, datos.detalle));
  return datos;
}

function subirABexio(blob) {
  var config = leerConfig();
  if (config.conectorBexio) {
    if (!PropertiesService.getScriptProperties().getProperty('BEXIO_CLIENTE')) {
      throw new Error('Este cliente aún no está conectado. Usa Facturas en orden → Conectar con bexio.');
    }
    return llamarConector(config, {
      accion: 'subir',
      nombre: blob.getName(),
      mime: blob.getContentType(),
      base64: Utilities.base64Encode(blob.getBytes())
    }).id || '';
  }
  var token = tokenBexio();
  if (!token) throw new Error('Falta el token de bexio. Usa Facturas en orden → Conectar con bexio.');
  var res = UrlFetchApp.fetch(BEXIO_API + '/3.0/files', {
    method: 'post',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    payload: { file: blob },
    muteHttpExceptions: true
  });
  var codigo = res.getResponseCode();
  var texto = ocultarSecreto(res.getContentText() || '', token);
  if (codigo < 200 || codigo >= 300) {
    var error = new Error(mensajeErrorBexio(codigo, texto));
    error.codigo = codigo;
    throw error;
  }
  var datos = JSON.parse(texto);
  var archivo = Array.isArray(datos) ? datos[0] : datos;
  return archivo && archivo.id != null ? String(archivo.id) : '';
}

// Sube un archivo de Drive una sola vez: la descripción del archivo guarda el id de bexio.
function subirArchivoDriveABexio(archivo) {
  var previo = idBexioDeDescripcion(archivo.getDescription());
  if (previo) return { id: previo, nuevo: false };
  var id = subirABexio(archivo.getBlob());
  archivo.setDescription(marcarDescripcionBexio(archivo.getDescription(), id));
  return { id: id, nuevo: true };
}

// Lo llama procesarUnAdjunto tras guardar la factura en Drive.
function enviarFacturaABexioSiToca(archivo, config, detalle) {
  if (!config.enviarABexio || !archivo) return;
  if (!modoBexio(config)) {
    registrar('AVISO', 'bexio: «Enviar a bexio» está en SI pero bexio no está conectado. Usa Facturas en orden → Conectar con bexio.');
    return;
  }
  try {
    var r = subirArchivoDriveABexio(archivo);
    registrar('OK', 'bexio: ' + detalle + ' subida a la bandeja de entrada (id ' + r.id + ').');
  } catch (e) {
    registrar('ERROR', 'bexio: no pude subir ' + detalle + ': ' + e.message + ' Puedes reenviarla con Facturas en orden → Enviar a bexio las facturas de un mes.');
  }
}

function menuConectarBexio() {
  var ui = SpreadsheetApp.getUi();
  var libroC = obtenerLibro();
  asegurarHojaConfig(libroC);
  var cfg = leerConfig();
  if (cfg.conectorBexio) {
    if (!urlConectorValida(cfg.conectorBexio)) {
      avisarUi('bexio', '«Conector bexio» en Config no parece una dirección válida. Tiene que ser https://script.google.com/macros/s/…/exec');
      return;
    }
    var props = PropertiesService.getScriptProperties();
    var id = props.getProperty('BEXIO_CLIENTE');
    var clave = props.getProperty('BEXIO_CLAVE');
    if (!id || !clave) {
      id = Utilities.getUuid().replace(/-/g, '');
      clave = Utilities.getUuid() + Utilities.getUuid();
      props.setProperty('BEXIO_CLIENTE', id);
      props.setProperty('BEXIO_CLAVE', clave);
    }
    var enlace = enlaceAutorizacionBexio(cfg.conectorBexio, id, sha256Hex(clave));
    // Sin ventanas HTML: así no hace falta un permiso más (script.container.ui) ni volver a autorizar.
    registrar('INFO', 'bexio: enlace de autorización para este cliente: ' + enlace);
    avisarUi('Conectar con bexio',
      'Manda este enlace al cliente. Lo abre en su ordenador, entra en bexio con su usuario y acepta. Solo hay que hacerlo una vez.\n\n' +
      enlace + '\n\n' +
      'Para copiarlo, está también en la última línea de la pestaña Registro. Cuando el cliente lo haya hecho, pulsa «Comprobar archivos en bexio».');
    return;
  }
  var r = ui.prompt('Conectar con bexio',
    'Pega aquí tu token de bexio (developer.bexio.com → Personal Access Tokens). Se guarda en las propiedades del script, no en la hoja. Déjalo vacío y pulsa Aceptar para borrar el token guardado.',
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var token = String(r.getResponseText() || '').replace(/^Bearer\s+/i, '').trim();
  var props = PropertiesService.getScriptProperties();
  if (!token) {
    props.deleteProperty('BEXIO_TOKEN');
    avisarUi('bexio', 'He borrado el token de bexio. Ya no se sube nada.');
    return;
  }
  var res = UrlFetchApp.fetch(BEXIO_API + '/3.0/files?limit=1', {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    muteHttpExceptions: true
  });
  var codigo = res.getResponseCode();
  if (codigo !== 200) {
    avisarUi('bexio', 'bexio no acepta ese token (' + mensajeErrorBexio(codigo, ocultarSecreto(res.getContentText() || '', token)) + '). No lo he guardado.');
    return;
  }
  props.setProperty('BEXIO_TOKEN', token);
  var libro = obtenerLibro();
  asegurarHojaConfig(libro);
  var config = leerConfig();
  registrar('INFO', 'bexio: conectado. Token guardado en las propiedades del script.');
  avisarUi('bexio', 'Conectado con bexio.\n' + (config.enviarABexio
    ? 'Cada factura nueva se subirá a la bandeja de entrada de bexio.'
    : 'Para que se suban las facturas nuevas, pon «Enviar a bexio» en SI en la pestaña Config.') +
    '\nLos tokens personales de bexio caducan a los 60 días: renuévalo antes.');
}

function menuEnviarMesABexio() {
  var ui = SpreadsheetApp.getUi();
  if (!modoBexio()) {
    avisarUi('bexio', 'Primero conecta bexio: Facturas en orden → Conectar con bexio.');
    return;
  }
  var propuesta = mesAnterior(new Date());
  var r = ui.prompt('Enviar a bexio', 'Mes a enviar (AAAA-MM). Vacío = ' + propuesta + '. Las facturas ya subidas no se repiten.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var clave = String(r.getResponseText() || '').trim() || propuesta;
  if (!claveMesValida(clave)) {
    avisarUi('bexio', '«' + clave + '» no es un mes válido. Escríbelo así: 2026-11.');
    return;
  }
  var hoja = asegurarHojaFacturas(obtenerLibro());
  var filas = construirResumenMes(leerFilasParaResumen(hoja), clave).filas;
  var nuevas = 0, yaEstaban = 0, sinArchivo = 0, errores = [];
  for (var i = 0; i < filas.length; i++) {
    var idDrive = idDriveDeUrl(filas[i].url);
    var detalle = (filas[i].proveedor || 'Sin proveedor') + (filas[i].numero ? ' nº ' + filas[i].numero : '');
    if (!idDrive) { sinArchivo++; continue; }
    try {
      var res = subirArchivoDriveABexio(DriveApp.getFileById(idDrive));
      if (res.nuevo) nuevas++; else yaEstaban++;
    } catch (e) {
      errores.push(detalle + ': ' + e.message);
    }
  }
  var texto = 'bexio, ' + nombreMes(clave) + ': ' + nuevas + ' subidas, ' + yaEstaban + ' ya estaban' +
    (sinArchivo ? ', ' + sinArchivo + ' sin archivo' : '') + (errores.length ? ', ' + errores.length + ' con error' : '') + '.';
  registrar(errores.length ? 'ERROR' : 'OK', texto + (errores.length ? ' ' + errores.join(' | ') : ''));
  avisarUi('bexio', texto + (errores.length ? '\n' + errores.join('\n') : ''));
}

// Diagnóstico: lista los últimos archivos de bexio (también los archivados) con su estado.
function menuComprobarBexio() {
  var cfgC = leerConfig();
  if (cfgC.conectorBexio) {
    if (!PropertiesService.getScriptProperties().getProperty('BEXIO_CLIENTE')) {
      avisarUi('bexio', 'Este cliente aún no tiene enlace. Usa Facturas en orden → Conectar con bexio.');
      return;
    }
    try {
      var est = llamarConector(cfgC, { accion: 'estado' });
      var desde = est.desde ? Utilities.formatDate(new Date(est.desde), zonaHoraria(), 'dd/MM/yyyy HH:mm') : '';
      var txt = est.conectado ? 'bexio conectado a través del conector' + (desde ? ' desde el ' + desde : '') + '.' : 'Todavía no conectado.';
      registrar('INFO', 'bexio: ' + txt);
      avisarUi('bexio', txt + (cfgC.enviarABexio ? '' : '\nPon «Enviar a bexio» en SI para que se suban las facturas nuevas.'));
    } catch (e) {
      avisarUi('bexio', e.message);
    }
    return;
  }
  var token = tokenBexio();
  if (!token) {
    avisarUi('bexio', 'Primero conecta bexio: Facturas en orden → Conectar con bexio.');
    return;
  }
  var res = UrlFetchApp.fetch(BEXIO_API + '/3.0/files?archived_state=all&limit=10&order_by=id_desc', {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    muteHttpExceptions: true
  });
  var codigo = res.getResponseCode();
  var texto = ocultarSecreto(res.getContentText() || '', token);
  if (codigo !== 200) {
    avisarUi('bexio', mensajeErrorBexio(codigo, texto));
    return;
  }
  var lista = JSON.parse(texto) || [];
  var lineas = lista.map(function (f) {
    return f.id + ' · ' + f.name + '.' + f.extension + ' · archivado: ' + (f.is_archived ? 'sí' : 'no') +
      ' · origen: ' + (f.source_type || 'ninguno') + ' · en un documento: ' + (f.is_referenced ? 'sí' : 'no') +
      ' · ' + f.created_at;
  });
  var resumen = 'bexio: ' + lista.length + ' archivos recientes.\n' + (lineas.join('\n') || '(ninguno)');
  registrar('INFO', resumen.replace(/\n/g, ' | '));
  avisarUi('bexio', resumen);
}
