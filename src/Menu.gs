'use strict';

// Menú, instalación y activador.
// La primera vez, en el desplegable de funciones del editor, ejecuta solo setup.
// Después usa el menú «Facturas en orden» de la hoja. No hace falta volver aquí.

var COLOR_REVISION = '#F4C7C3';
var COLOR_NORMAL = '#ffffff';
// Columnas de la pestaña Facturas (A … S). Las tres últimas son las del vencimiento.
var COLUMNAS_FACTURAS = 19;

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Facturas en orden')
    .addItem('Procesar ahora', 'procesarAhora')
    .addItem('Revisar configuración', 'revisarConfiguracion')
    .addItem('Preparar para un cliente nuevo…', 'prepararClienteNuevo')
    .addItem('Vaciar y dejar como plantilla…', 'vaciarComoPlantilla')
    .addItem('Reanudar Gemini ahora', 'reanudarGemini')
    .addItem('Enviar resumen de un mes…', 'menuEnviarResumen')
    .addItem('Avisar ahora de pagos pendientes', 'menuAvisosPago')
    .addSeparator()
    .addItem('Conectar con bexio…', 'menuConectarBexio')
    .addItem('Enviar a bexio las facturas de un mes…', 'menuEnviarMesABexio')
    .addItem('Comprobar archivos en bexio', 'menuComprobarBexio')
    .addSeparator()
    .addItem('Instalar activador (cada 5 min)', 'instalarActivador')
    .addItem('Quitar activador', 'quitarActivador')
    .addToUi();
}

function onEdit(e) {
  try {
    if (!e || !e.range) return;
    var hoja = e.range.getSheet();
    if (hoja.getName() !== 'Facturas') return;
    if (e.range.getColumn() !== 13 || e.range.getRow() < 2) return;
    if (e.range.getNumRows() !== 1 || e.range.getNumColumns() !== 1) return;
    pintarFila(hoja, e.range.getRow(), valorRevisar(e.range.getValue()));
  } catch (err) {
    Logger.log('onEdit: ' + err);
  }
}

function setup() {
  var libro = libroActivo();
  if (!libro) {
    avisarUi('setup', 'Abre la hoja de cálculo (no solo el editor) y vuelve a ejecutar setup. El script tiene que estar unido a esa hoja.');
    return;
  }
  PropertiesService.getScriptProperties().setProperty('ID_HOJA', libro.getId());
  asegurarZonaHoraria(libro);
  asegurarHojaFacturas(libro);
  asegurarHojaConfig(libro);
  asegurarHojaRegistro(libro);

  var idEnHoja = leerValorConfig(libro, 'Id de la hoja');
  var esCopia = !!(idEnHoja && idEnHoja !== libro.getId());
  if (esCopia) ponerValorConfig(libro, 'Id de la carpeta', '', false);
  ponerValorConfig(libro, 'Id de la hoja', libro.getId(), false);

  var config = leerConfig();
  if (esCopia) config.idCarpeta = '';
  var carpeta = asegurarCarpetaRaiz(config, { forzarNueva: esCopia, tituloHoja: libro.getName() });
  ponerValorConfig(libro, 'Id de la carpeta', carpeta.getId(), false);
  if (carpeta.getName() !== config.nombreCarpeta) {
    ponerValorConfig(libro, 'Nombre de la carpeta', carpeta.getName(), false);
    config.nombreCarpeta = carpeta.getName();
  }

  asegurarEtiqueta(config.etiquetaProcesadas);
  asegurarEtiqueta(config.etiquetaError);
  quitarActivadorSilencioso();
  ScriptApp.newTrigger('procesarBandeja').timeBased().everyMinutes(5).create();
  asegurarActivadorResumen();
  asegurarActivadorVencimientos();

  var clave = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  var lineas = [
    'Hoja, carpeta, etiquetas y activador de 5 minutos: listos.',
    'Carpeta de Drive: ' + carpeta.getName()
  ];
  if (esCopia) {
    lineas.push('Esta hoja es una copia. He creado una carpeta nueva para no mezclar los archivos con el cliente anterior.');
    lineas.push('Antes de usarla con otro cliente, cambia en Config el nombre de la carpeta, las etiquetas y la búsqueda de Gmail, borra el id de la carpeta y vuelve a ejecutar setup.');
  }
  if (!consultaIncluyeEtiqueta(config.consultaGmail, config.etiquetaProcesadas)) {
    lineas.push('Ojo: la búsqueda de Gmail no contiene -label:' + config.etiquetaProcesadas + '. Cámbiala en la pestaña Config.');
  }
  if (!clave || !String(clave).trim()) {
    lineas.push('Falta la clave. En el editor: engranaje → Propiedades del script → añade GEMINI_API_KEY. Hasta entonces el activador no podrá leer facturas.');
  } else {
    lineas.push('La clave de Gemini está guardada. No la muestro aquí.');
  }
  lineas.push('Recarga la hoja para ver el menú. Luego reenvía una factura a esta cuenta y pulsa Facturas en orden → Procesar ahora.');
  registrar('INFO', 'setup terminado. Carpeta «' + carpeta.getName() + '». Copia: ' + (esCopia ? 'sí' : 'no') + '.');
  avisarUi('Facturas en orden', lineas.join('\n'));
}

function procesarAhora() {
  var libro = libroActivo();
  if (libro) libro.toast('Mirando el correo…', 'Facturas en orden', 30);
  var resumen = procesarBandeja();
  var texto = textoResumen(resumen);
  Logger.log('Procesar ahora — ' + texto);
  // Aviso que se cierra solo: un alert dejaba la ejecución abierta hasta pulsar Aceptar.
  if (libro) libro.toast(texto + '\nEl detalle está en la pestaña Registro.', 'Procesar ahora', 20);
}

function revisarConfiguracion() {
  var libro = obtenerLibro();
  if (!libro.getSheetByName('Config')) {
    avisarUi('Configuración', 'Todavía no está la pestaña Config. Ejecuta setup una vez.');
    return;
  }
  var config = leerConfig();
  var clave = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  var triggers = ScriptApp.getProjectTriggers();
  var activo = false;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'procesarBandeja') activo = true;
  }
  var carpetaTxt;
  if (config.idCarpeta) {
    try {
      carpetaTxt = DriveApp.getFolderById(config.idCarpeta).getName() + ' (encontrada)';
    } catch (e) {
      carpetaTxt = config.nombreCarpeta + ' (el id guardado no se abre; ejecuta setup)';
    }
  } else {
    carpetaTxt = config.nombreCarpeta + ' (aún sin crear; ejecuta setup)';
  }
  var lineas = [
    clave && String(clave).trim()
      ? 'Clave de Gemini: guardada (no te la muestro).'
      : 'Clave de Gemini: FALTA. Propiedades del script → GEMINI_API_KEY.',
    'Modelo: ' + config.modeloGemini,
    'Carpeta: ' + carpetaTxt,
    'Etiqueta de hechas: ' + config.etiquetaProcesadas,
    'Etiqueta de error: ' + config.etiquetaError,
    'Búsqueda: ' + config.consultaGmail,
    consultaIncluyeEtiqueta(config.consultaGmail, config.etiquetaProcesadas)
      ? 'La búsqueda excluye la etiqueta de hechas.'
      : 'La búsqueda NO excluye la etiqueta de hechas. Corrígelo en Config.',
    'Umbral de confianza: ' + config.umbralConfianza,
    'Tolerancia: ' + config.tolerancia,
    'Tipos MWST: ' + config.tiposPermitidos.join(', '),
    'Máximo por pasada: ' + config.maxPorEjecucion + '. Máximo por día: ' + config.maxPorDia,
    'Pausa entre facturas: ' + config.pausaEntreLlamadasMs + ' ms. Intentos: ' + config.intentosGemini,
    'Comprobar el mes: ' + (config.comprobarMes ? 'sí' : 'no'),
    'Imágenes por debajo de ' + config.umbralImagenBytes + ' bytes se ignoran. Tope de archivo: ' + config.maxMb + ' MB.',
    'Avisos a: ' + (config.emailAvisos || '(nadie)'),
    'Avisos de vencimiento: ' + (config.avisarVencimientos ? 'sí, ' + config.diasAvisoPago + ' días antes y al vencer' : 'no'),
    'Activador cada 5 min: ' + (activo ? 'instalado' : 'no instalado')
  ];
  avisarUi('Configuración', lineas.join('\n'));
}

function menuEnviarResumen() {
  var ui = SpreadsheetApp.getUi();
  var propuesta = mesAnterior(new Date());
  var r = ui.prompt('Resumen mensual', 'Mes del resumen (AAAA-MM). Vacío = ' + propuesta + '.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var clave = String(r.getResponseText() || '').trim() || propuesta;
  if (!claveMesValida(clave)) {
    avisarUi('Resumen mensual', '«' + clave + '» no es un mes válido. Escríbelo así: 2026-11.');
    return;
  }
  var res = enviarResumenMensual(clave);
  var texto = 'Resumen de ' + res.resumen.nombre + ': ' + res.resumen.facturas + ' facturas, ' + res.resumen.paraRevisar.length + ' para revisar.\n';
  texto += res.enviado ? 'Enviado a ' + res.destinatarios.join(', ') + '.' : 'No lo he enviado: rellena «Correo de avisos» o «Correo del gestor» en Config.';
  if (res.urlCsv) texto += '\nEl CSV está en la carpeta ' + clave + ' de Drive.';
  avisarUi('Resumen mensual', texto);
}

function menuAvisosPago() {
  var res = enviarAvisosPago();
  var texto;
  if (res.motivo === 'ocupado') texto = 'Otra tarea está en curso. Espera un minuto y vuelve a intentarlo.';
  else if (res.motivo === 'nada') texto = 'No hay facturas sin pagar que venzan en los próximos días ni vencidas pendientes de avisar.';
  else if (res.motivo === 'sin_correo') texto = 'Hay ' + res.avisadas + ' pago(s) por avisar, pero falta un correo válido en «Correo de avisos» (pestaña Config).';
  else if (res.motivo === 'error') texto = 'No he podido enviar el correo. Mira la pestaña Registro.';
  else texto = 'Enviado a ' + res.destinatarios.join(', ') + ': ' + res.avisadas + ' factura(s).';
  avisarUi('Avisos de pago', texto);
}

function reanudarGemini() {
  var props = PropertiesService.getScriptProperties();
  var habia = !!props.getProperty('PAUSA_GEMINI');
  props.deleteProperty('PAUSA_GEMINI');
  avisarUi('Gemini', habia
    ? 'Listo. En la próxima pasada vuelvo a llamar a Gemini. Si el cupo sigue agotado, me pararé otra vez hasta mañana.'
    : 'No estaba en pausa. No he cambiado nada.');
}

function instalarActivador() {
  quitarActivadorSilencioso();
  ScriptApp.newTrigger('procesarBandeja').timeBased().everyMinutes(5).create();
  avisarUi('Activador', 'Listo. Miraré el correo cada 5 minutos.');
}

function quitarActivador() {
  var n = quitarActivadorSilencioso();
  avisarUi('Activador', n ? 'He quitado el activador. Ya no miro el correo solo. Puedes seguir usando Procesar ahora.' : 'No había ningún activador instalado.');
}

function quitarActivadorSilencioso() {
  var triggers = ScriptApp.getProjectTriggers();
  var n = 0;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'procesarBandeja') {
      ScriptApp.deleteTrigger(triggers[i]);
      n++;
    }
  }
  return n;
}

function libroActivo() {
  try {
    return SpreadsheetApp.getActiveSpreadsheet();
  } catch (e) {
    return null;
  }
}

function avisarUi(titulo, mensaje) {
  Logger.log(titulo + ' — ' + mensaje);
  try {
    SpreadsheetApp.getUi().alert(titulo, mensaje, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) {
    // Desde el editor no hay ventana. El texto queda en el registro de ejecución.
  }
}

function textoResumen(resumen) {
  if (!resumen) return 'No hay resultado.';
  if (resumen.ocupado) return 'Otra pasada estaba en curso. No he hecho nada. Espera un minuto y vuelve a intentarlo.';
  if (resumen.sinClave) return 'Falta GEMINI_API_KEY en las propiedades del script. Sin esa clave no puedo leer facturas.';
  if (resumen.errorConfig) return 'Gemini no acepta la configuración (modelo o clave). No he añadido filas ni marcado correos. Mira la pestaña Registro y revisa Config.';
  if (resumen.cupoGemini) return 'Se ha acabado el cupo diario de Gemini. Las facturas pendientes se leerán solas cuando se renueve (hacia las 09:00). No hace falta pulsar nada.';
  var lineas = [
    'Facturas nuevas: ' + resumen.nuevas,
    'Para revisar: ' + resumen.paraRevisar,
    'Con error de lectura: ' + resumen.errores,
    'Adjuntos ignorados (logos, firmas u otros tipos): ' + resumen.ignoradas
  ];
  if (resumen.pendientes) {
    lineas.push('Han quedado correos sin terminar (cupo diario o Gemini ocupado). Se reintentan en la próxima pasada.');
  }
  if (!resumen.nuevas && !resumen.ignoradas && !resumen.pendientes) {
    lineas.push('No había correos nuevos con adjuntos en la bandeja. Reenvía una factura a esta cuenta y vuelve a probar.');
  }
  return lineas.join('\n');
}

function pintarFila(hoja, numeroFila, revisar) {
  hoja.getRange(numeroFila, 1, 1, 18).setBackground(revisar ? COLOR_REVISION : COLOR_NORMAL);
}

function valorRevisar(valor) {
  if (valor === true) return true;
  var s = String(valor || '').trim().toUpperCase();
  return s === 'TRUE' || s === 'VERDADERO' || s === 'SÍ' || s === 'SI';
}

// Prepara una copia de la hoja para un cliente nuevo: datos del cliente, carpeta propia,
// hoja vacía, sin restos del cliente anterior. Se ejecuta en la copia, con la sesión
// iniciada en la cuenta de Google que recibirá las facturas de ese cliente.
function prepararClienteNuevo() {
  var ui = SpreadsheetApp.getUi();
  var libro = libroActivo();
  if (!libro) return;

  function preguntar(titulo, texto) {
    var r = ui.prompt(titulo, texto, ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) return null;
    return String(r.getResponseText() || '').trim();
  }

  var aviso = ui.alert('Cliente nuevo',
    'Esto prepara ESTA hoja para un cliente nuevo: borra las facturas y el registro que tenga, crea su carpeta en Drive y quita el token de bexio del cliente anterior.\n\n' +
    'Hazlo en una copia de la plantilla (Archivo → Hacer una copia), con la sesión iniciada en la cuenta de Google que recibirá las facturas del cliente.\n\n¿Seguimos?',
    ui.ButtonSet.YES_NO);
  if (aviso !== ui.Button.YES) return;

  var negocio = preguntar('Cliente nuevo (1/3)', 'Nombre del negocio (por ejemplo: Restaurante Sonne).');
  if (negocio === null) return;
  var correoCliente = preguntar('Cliente nuevo (2/3)', 'Correo del cliente. Recibe los avisos de facturas para revisar y el resumen mensual.');
  if (correoCliente === null) return;
  var correoGestor = preguntar('Cliente nuevo (3/3)', 'Correo del gestor o asesor (opcional). Recibe el resumen mensual. Varios, separados por comas.');
  if (correoGestor === null) return;

  var problemas = validarClienteNuevo({ negocio: negocio, correoCliente: correoCliente, correoGestor: correoGestor });
  if (problemas.length) {
    avisarUi('Cliente nuevo', 'No he cambiado nada:\n' + problemas.join('\n') + '\nVuelve a empezar desde el menú.');
    return;
  }

  var activar = ui.alert('Cliente nuevo',
    '¿Empiezo ya a leer el correo de esta cuenta cada 5 minutos?\n\nSí: el cliente ya puede mandar facturas.\nNo: lo dejo todo preparado y lo activas luego con «Instalar activador».',
    ui.ButtonSet.YES_NO) === ui.Button.YES;

  // 1 y 2. Sin restos del cliente anterior; Facturas y Registro vacías.
  var props = PropertiesService.getScriptProperties();
  vaciarDatosDeCliente(libro);

  var nombreCarpeta = nombreCarpetaCliente(negocio);
  ponerValorConfig(libro, 'Nombre de la carpeta', nombreCarpeta, false);
  ponerValorConfig(libro, 'Id de la carpeta', '', false);
  ponerValorConfig(libro, 'Id de la hoja', libro.getId(), false);
  ponerValorConfig(libro, 'Correo de avisos', listaCorreos(correoCliente).join(', '), false);
  ponerValorConfig(libro, 'Correo del gestor', listaCorreos(correoGestor).join(', '), false);
  ponerValorConfig(libro, 'Enviar a bexio', 'NO', false);
  libro.rename('Facturas — ' + negocio);
  props.setProperty('ID_HOJA', libro.getId());

  // 3. Carpeta, etiquetas y activadores.
  var config = leerConfig();
  config.idCarpeta = '';
  var carpeta = asegurarCarpetaRaiz(config, { forzarNueva: false });
  ponerValorConfig(libro, 'Id de la carpeta', carpeta.getId(), false);
  asegurarEtiqueta(config.etiquetaProcesadas);
  asegurarEtiqueta(config.etiquetaError);
  if (activar) {
    ScriptApp.newTrigger('procesarBandeja').timeBased().everyMinutes(5).create();
    asegurarActivadorResumen();
    asegurarActivadorVencimientos();
  }

  registrar('INFO', 'Hoja preparada para ' + negocio + '. Carpeta «' + carpeta.getName() + '». Lectura automática: ' + (activar ? 'sí' : 'no') + '.');
  var clave = props.getProperty('GEMINI_API_KEY');
  var cuenta = '';
  try { cuenta = Session.getEffectiveUser().getEmail(); } catch (e) { cuenta = ''; }
  avisarUi('Cliente nuevo', [
    'Listo: «' + libro.getName() + '».',
    'Carpeta de Drive: ' + carpeta.getName(),
    'Avisos y resumen a: ' + [listaCorreos(correoCliente).join(', '), listaCorreos(correoGestor).join(', ')].filter(function (x) { return x; }).join(' · '),
    activar ? 'Leo el correo cada 5 minutos, aviso cada mañana de los pagos que vencen y el día 1 envío el resumen del mes.' : 'La lectura automática está parada. Actívala con «Instalar activador» cuando el cliente esté listo.',
    cuenta ? 'Las facturas se leen del Gmail de: ' + cuenta + '. El cliente las reenvía ahí.' : '',
    clave && String(clave).trim() ? 'La clave de Gemini está guardada.' : 'Falta la clave de Gemini: editor → Propiedades del script → GEMINI_API_KEY.',
    'bexio: cuando el cliente lo quiera, Conectar con bexio y pon «Enviar a bexio» en SI.'
  ].filter(function (x) { return x; }).join('\n'));
}

// Quita todo lo que es de un cliente: propiedades, activadores, facturas y registro.
// No toca la clave de Gemini ni los archivos de Drive.
function vaciarDatosDeCliente(libro) {
  var props = PropertiesService.getScriptProperties();
  propiedadesDeCliente().forEach(function (p) { props.deleteProperty(p); });
  quitarActivadorSilencioso();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var f = t.getHandlerFunction();
    if (f === 'resumenMensualAutomatico' || f === 'avisosPagoAutomatico') ScriptApp.deleteTrigger(t);
  });
  asegurarZonaHoraria(libro);
  var hoja = asegurarHojaFacturas(libro);
  var ultima = ultimaFilaConDatos(hoja);
  if (ultima >= 2) {
    var rango = hoja.getRange(2, 1, ultima - 1, COLUMNAS_FACTURAS);
    rango.clearContent();
    rango.setBackground(COLOR_NORMAL);
    hoja.getRange(2, 13, ultima - 1, 1).insertCheckboxes();
    hoja.getRange(2, 18, ultima - 1, 1).insertCheckboxes();
  }
  var registro = asegurarHojaRegistro(libro);
  if (registro.getLastRow() > 1) registro.getRange(2, 1, registro.getLastRow() - 1, 3).clearContent();
  asegurarHojaConfig(libro);
  return ultima >= 2 ? ultima - 1 : 0;
}

// Deja una copia limpia para copiar de ella con cada cliente nuevo.
function vaciarComoPlantilla() {
  var ui = SpreadsheetApp.getUi();
  var libro = libroActivo();
  if (!libro) return;
  var hoja = asegurarHojaFacturas(libro);
  var filas = Math.max(0, ultimaFilaConDatos(hoja) - 1);
  var r = ui.alert('Dejar como plantilla',
    'Esto vacía ESTA hoja para usarla de plantilla:\n' +
    '- borra ' + filas + ' facturas de la pestaña Facturas y todo el Registro;\n' +
    '- para la lectura del correo, los avisos de pago y el resumen mensual;\n' +
    '- quita el token de bexio y los correos de Config;\n' +
    '- la renombra «Plantilla — Facturas en orden».\n\n' +
    'Los archivos de Drive no se borran. Hazlo en una COPIA, no en la hoja que estás usando con un cliente.\n\n¿Seguimos?',
    ui.ButtonSet.YES_NO);
  if (r !== ui.Button.YES) return;

  var borradas = vaciarDatosDeCliente(libro);
  ponerValorConfig(libro, 'Correo de avisos', '', false);
  ponerValorConfig(libro, 'Correo del gestor', '', false);
  ponerValorConfig(libro, 'Nombre de la carpeta', configDefecto().nombreCarpeta, false);
  ponerValorConfig(libro, 'Id de la carpeta', '', false);
  ponerValorConfig(libro, 'Id de la hoja', '', false);
  ponerValorConfig(libro, 'Enviar a bexio', 'NO', false);
  libro.rename('Plantilla — Facturas en orden');

  var clave = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  avisarUi('Plantilla', [
    'Lista: «' + libro.getName() + '». He borrado ' + borradas + ' facturas y el registro.',
    'No lee el correo ni envía nada hasta que la copies y uses «Preparar para un cliente nuevo…».',
    clave && String(clave).trim()
      ? 'La clave de Gemini sigue guardada en esta plantilla.'
      : 'Esta plantilla no tiene la clave de Gemini: cada copia la necesitará.',
    'Para cada cliente: Archivo → Hacer una copia de esta plantilla.'
  ].join('\n'));
}
