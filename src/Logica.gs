'use strict';

// Lógica pura de Facturas en orden.
// No llama a Gmail, Drive, Sheets ni a Gemini: así se puede probar en el
// ordenador con Node. En Google estas funciones quedan disponibles para el
// resto de archivos. El bloque module.exports del final solo lo usa Node.

const SUFIJOS_LEGALES = new Set([
  'ag', 'gmbh', 'mbh', 'sagl', 'sarl', 'sa', 'sl', 'slu',
  'ltd', 'llc', 'inc', 'kg', 'og', 'srl', 'spa', 'lda', 'ltda',
  'bv', 'nv', 'plc', 'sas', 'eu', 'co', 'lp', 'llp'
]);

const CONECTORES_LEGALES = new Set(['&', 'y', 'e', 'i', 'und', 'et', 'and']);

const PISTAS_DUDA = [
  'unclear', 'uncertain', 'unsure', 'illegible', 'not sure', 'cannot read', 'can\'t read',
  'unklar', 'unleserlich', 'unsicher', 'nicht sicher', 'nicht lesbar',
  'no esta claro', 'no se lee', 'ilegible', 'poco claro', 'no queda claro', 'dudoso', 'hay duda',
  'incerto', 'illeggibile', 'non chiaro', 'dubbio', 'non si legge',
  'nao esta claro', 'ilegivel', 'duvida', 'nao se le',
  'illisible', 'pas clair', 'incertain', 'ne se lit pas'
];

const MESES_ES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
];

// Tipo que hay que mandar a Gemini. Las variantes (image/jpg, image/heic-sequence, …)
// se convierten a uno de estos: la API rechaza varios alias.
const MIME_CANONICO = {
  'application/pdf': 'application/pdf',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-citrix-jpeg': 'image/jpeg',
  'image/png': 'image/png',
  'image/x-png': 'image/png',
  'image/x-citrix-png': 'image/png',
  'image/webp': 'image/webp',
  'image/heic': 'image/heic',
  'image/heif': 'image/heif',
  'image/heic-sequence': 'image/heic',
  'image/heif-sequence': 'image/heif',
  'image/x-heic': 'image/heic',
  'image/x-heif': 'image/heif',
  'application/heic': 'image/heic',
  'application/heif': 'image/heif'
};

const EXTENSION_POR_MIME = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif'
};

// Gmail suele entregar un HEIC del iPhone con uno de estos tipos, sin decir que es una foto.
const MIMES_GENERICOS = {
  '': true,
  'application/octet-stream': true,
  'binary/octet-stream': true,
  'application/binary': true,
  'application/x-binary': true,
  'application/unknown': true,
  'application/x-unknown': true,
  'application/x-download': true,
  'application/force-download': true,
  'application/download': true,
  'content/unknown': true,
  'application/x-empty': true
};

function configDefecto() {
  return {
    umbralConfianza: 0.7,
    tolerancia: 0.05,
    tiposPermitidos: [8.1, 2.6, 3.8],
    nombreCarpeta: 'Facturas recibidas',
    emailAvisos: '',
    avisarPorEmail: true,
    correoGestor: '',
    resumenMensual: true,
    avisarVencimientos: true,
    diasAvisoPago: 3,
    enviarABexio: false,
    conectorBexio: '',
    modeloGemini: 'gemini-3.8-flash',
    maxPorEjecucion: 5,
    maxPorDia: 60,
    pausaEntreLlamadasMs: 4000,
    etiquetaProcesadas: 'facturas-procesadas',
    etiquetaError: 'facturas-error',
    consultaGmail: 'in:inbox has:attachment -label:facturas-procesadas',
    comprobarMes: true,
    umbralImagenBytes: 25000,
    maxMb: 7,
    intentosGemini: 1,
    pensamiento: 0,
    idCarpeta: '',
    idHoja: ''
  };
}

function columnasFacturas() {
  return [
    'Fecha de recepción',
    'Remitente',
    'Proveedor',
    'Fecha',
    'Nº factura',
    'Neto',
    'Tipo MWST',
    'MWST',
    'Total',
    'Moneda',
    'Confianza',
    'Enlace al archivo',
    'Revisar',
    'Motivo',
    'Idioma',
    'Id interno',
    'Vence',
    'Pagada',
    'Aviso de pago'
  ];
}

function filasConfigInicial() {
  return [
    ['Clave', 'Valor', 'Para qué sirve'],
    ['Umbral de confianza', 0.7, 'Si la confianza de Gemini es menor que este número (de 0 a 1), la fila se marca para revisar. Por defecto 0,7.'],
    ['Tolerancia de importe', 0.05, 'Diferencia máxima, en francos o euros, entre neto + MWST y el total. Por defecto 5 céntimos.'],
    ['Tipos MWST permitidos', '8.1, 2.6, 3.8', 'Porcentajes aceptados, separados por comas. Cualquier otro se marca. El 0 % se marca siempre para que lo mires.'],
    ['Nombre de la carpeta', 'Facturas recibidas', 'Carpeta de Drive donde se guardan los archivos. Si cambias el nombre, borra también «Id de la carpeta» y vuelve a ejecutar setup.'],
    ['Correo de avisos', '', 'Si lo rellenas, te escribimos cuando una pasada deje facturas para revisar.'],
    ['Avisar por correo', 'SI', 'SI o NO.'],
    ['Correo del gestor', '', 'Email del gestor o asesor. Recibe el resumen mensual junto con el «Correo de avisos». Varios, separados por comas.'],
    ['Conector bexio', '', 'Dirección del Conector bexio de Facturas en orden (termina en /exec). Es la misma para todos los clientes. Vacío = se usa un token personal de bexio.'],
    ['Enviar a bexio', 'NO', 'SI: cada factura nueva se sube también a la bandeja de entrada de bexio. Antes conecta bexio desde el menú Facturas en orden.'],
    ['Enviar resumen mensual', 'SI', 'SI: el día 1 de cada mes, a las 7:00, se envía el resumen del mes anterior con un CSV. NO: no se envía.'],
    ['Avisar de vencimientos', 'SI', 'SI: cada mañana, a las 8:00, mandamos al «Correo de avisos» las facturas sin pagar que vencen pronto o ya han vencido. Marca la casilla Pagada cuando pagues una y dejamos de avisar.'],
    ['Días de aviso antes del pago', 3, 'Con cuántos días de antelación avisamos de que vence una factura. Por defecto 3.'],
    ['Modelo de Gemini', 'gemini-3.8-flash', 'Modelo que lee las facturas. Cámbialo solo si sabes cuál quieres usar.'],
    ['Máximo por pasada', 5, 'Cuántas facturas se envían a Gemini como mucho cada 5 minutos. Así no te comes el cupo del plan gratis de golpe.'],
    ['Máximo por día', 60, 'Tope diario de llamadas a Gemini. Las que no quepan se quedan en Gmail y se intentan al día siguiente. Mira tu cupo real en Google AI Studio y baja este número si hace falta.'],
    ['Pausa entre facturas (ms)', 4000, 'Milisegundos de espera entre una factura y la siguiente. 4000 son 4 segundos.'],
    ['Etiqueta procesadas', 'facturas-procesadas', 'Etiqueta de Gmail que se pone al terminar un correo. La búsqueda debe incluir -label: y este mismo nombre.'],
    ['Etiqueta error', 'facturas-error', 'Etiqueta extra si alguna factura del correo no se pudo leer.'],
    ['Búsqueda de Gmail', 'in:inbox has:attachment -label:facturas-procesadas', 'Qué correos miramos. Tiene que excluir la etiqueta de procesadas.'],
    ['Comprobar el mes', 'SI', 'SI: la fecha de la factura tiene que caer en el mismo mes que la recepción. NO: no se comprueba.'],
    ['Tamaño mínimo de imagen', 25000, 'Una imagen por debajo de estos bytes se ignora (logos y firmas). Los PDF no se ignoran por ser pequeños. 25000 son unos 25 KB.'],
    ['Tamaño máximo (MB)', 7, 'Por encima de este tamaño el archivo se guarda en Drive pero no se envía a Gemini, y la fila queda para revisar. 7 MB es un tamaño seguro para Apps Script y para las fotos que acepta Gemini.'],
    ['Intentos si Gemini falla', 1, 'Llamadas a Gemini por factura en cada pasada si responde 429 o 5xx. Con 1, si falla espera a la pasada siguiente (5 min) y no gasta cupo de más.'],
    ['Pensamiento de Gemini', 0, 'Déjalo en 0 para que la lectura sea rápida y barata. Si un modelo futuro lo rechaza, pon 128.'],
    ['Id de la carpeta', '', 'Lo rellena setup. No lo borres salvo que quieras una carpeta nueva.'],
    ['Id de la hoja', '', 'Lo rellena setup con el id de esta hoja.']
  ];
}

function parseImporte(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  var s = String(valor).trim();
  if (!s) return null;
  s = s.replace(/[\u00A0\u202F\u2007\u2009]/g, ' ');
  s = s.replace(/€/g, '');
  s = s.replace(/\b(chf|eur|euros?|sfr|frs|fr)\b\.?/gi, '');
  s = s.replace(/[’ʼ′‛ʻ´`']/g, '');
  s = s.replace(/\s+/g, '');
  if (!s || s === '-' || s === '+') return null;
  s = normalizarSeparadores(s);
  if (!s || !/^[+-]?\d+(\.\d+)?$/.test(s)) return null;
  var n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function normalizarSeparadores(s) {
  var tieneComa = s.indexOf(',') !== -1;
  var tienePunto = s.indexOf('.') !== -1;
  if (tieneComa && tienePunto) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      return s.replace(/\./g, '').replace(',', '.');
    }
    return s.replace(/,/g, '');
  }
  if (tieneComa) return resolverUnSeparador(s, ',');
  if (tienePunto) return resolverUnSeparador(s, '.');
  return s;
}

function resolverUnSeparador(s, sep) {
  var partes = s.split(sep);
  if (partes.length > 2) {
    var grupos = partes.slice(1);
    var miles = grupos.every(function (g) { return g.length === 3; });
    if (miles) return partes.join('');
    var anteriores = grupos.slice(0, -1);
    var ultimo = grupos[grupos.length - 1];
    if (anteriores.every(function (g) { return g.length === 3; }) && ultimo.length > 0 && ultimo.length <= 2) {
      return partes.slice(0, -1).join('') + '.' + ultimo;
    }
    return '';
  }
  var decimales = partes[1];
  if (decimales.length === 3) return partes.join('');
  return partes[0] + '.' + decimales;
}

function parsePorcentaje(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return null;
    if (valor > 0 && valor < 1) return redondear(valor * 100, 2);
    return redondear(valor, 2);
  }
  var s = String(valor).trim().replace(/%/g, '').replace(/[\s\u00A0]/g, '');
  s = s.replace(/[’ʼ′']/g, '').replace(',', '.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return null;
  var n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (n > 0 && n < 1) n = n * 100;
  return redondear(n, 2);
}

function redondear(n, decimales) {
  return Number(Number(n).toFixed(decimales));
}

function esNumero(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

function formatoImporte(n) {
  var negativo = n < 0;
  var fijo = Math.abs(redondear(n, 2)).toFixed(2);
  var partes = fijo.split('.');
  var entero = partes[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (negativo ? '-' : '') + entero + ',' + partes[1];
}

function formatoPorcentaje(n) {
  var s = String(redondear(n, 2));
  if (s.indexOf('.') !== -1) {
    s = s.replace(/0+$/, '').replace(/\.$/, '');
  }
  return s.replace('.', ',') + ' %';
}

function normalizarFechaIso(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (valor instanceof Date) {
    if (isNaN(valor.getTime())) return null;
    return fechaValida(valor.getFullYear(), valor.getMonth() + 1, valor.getDate());
  }
  var s = String(valor).trim();
  var iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (iso) return fechaValida(+iso[1], +iso[2], +iso[3]);
  var europea = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(s);
  if (!europea) return null;
  var dia = +europea[1];
  var mes = +europea[2];
  var anio = +europea[3];
  if (anio < 100) anio += anio >= 70 ? 1900 : 2000;
  if (dia > 12 && mes <= 12) return fechaValida(anio, mes, dia);
  if (mes > 12 && dia <= 12) return fechaValida(anio, dia, mes);
  return fechaValida(anio, mes, dia);
}

function fechaValida(anio, mes, dia) {
  if (anio < 1990 || anio > 2100 || mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  var fecha = new Date(anio, mes - 1, dia, 12, 0, 0);
  if (fecha.getFullYear() !== anio || fecha.getMonth() !== mes - 1 || fecha.getDate() !== dia) return null;
  return anio + '-' + dosDigitos(mes) + '-' + dosDigitos(dia);
}

function dosDigitos(n) {
  return (n < 10 ? '0' : '') + n;
}

function formatearMesAnio(valor) {
  var iso = normalizarFechaIso(valor);
  if (!iso) return String(valor || '');
  var partes = iso.split('-');
  return MESES_ES[Number(partes[1]) - 1] + ' de ' + partes[0];
}

function fechaEnMismoMes(fechaFactura, fechaRecepcion) {
  var a = normalizarFechaIso(fechaFactura);
  var b = normalizarFechaIso(fechaRecepcion);
  if (!a || !b) return null;
  return a.slice(0, 7) === b.slice(0, 7);
}

function quitarAcentos(texto) {
  return String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');
}

function normalizarProveedor(nombre) {
  if (nombre === null || nombre === undefined) return '';
  var s = quitarAcentos(String(nombre)).toLowerCase();
  s = s.replace(/&/g, ' & ');
  s = s.replace(/\./g, '');
  s = s.replace(/[^a-z0-9&]+/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) return '';
  var partes = s.split(' ');
  var guard = 0;
  while (partes.length > 1 && guard < 12) {
    guard++;
    var ultimo = partes[partes.length - 1];
    if (SUFIJOS_LEGALES.has(ultimo) || CONECTORES_LEGALES.has(ultimo)) {
      partes.pop();
      continue;
    }
    break;
  }
  return partes.join(' ');
}

function normalizarNumeroFactura(numero) {
  if (numero === null || numero === undefined) return '';
  return quitarAcentos(String(numero)).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizarMoneda(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  var s = quitarAcentos(String(valor)).toUpperCase().replace(/\./g, '').trim();
  if (!s) return null;
  if (s === '€' || s === 'EURO' || s === 'EUROS' || s === 'EUR') return 'EUR';
  if (s === 'CHF' || s === 'FR' || s === 'FRS' || s === 'SFR' || s === 'FS') return 'CHF';
  var letras = s.replace(/[^A-Z]/g, '');
  if (letras === 'EUR' || letras === 'EURO' || letras === 'EUROS') return 'EUR';
  if (letras === 'CHF' || letras === 'SFR' || letras === 'FR' || letras === 'FRS') return 'CHF';
  if (/^[A-Z]{3}$/.test(letras)) return letras;
  return null;
}

function esMonedaAdmitida(moneda) {
  var normal = normalizarMoneda(moneda);
  return normal === 'CHF' || normal === 'EUR';
}

function notaIndicaDuda(nota) {
  if (nota === null || nota === undefined) return false;
  var s = quitarAcentos(String(nota)).toLowerCase();
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) return false;
  for (var i = 0; i < PISTAS_DUDA.length; i++) {
    if (s.indexOf(PISTAS_DUDA[i]) !== -1) return true;
  }
  return false;
}

function importesCuadran(neto, mwst, total, tolerancia) {
  if (!esNumero(neto) || !esNumero(mwst) || !esNumero(total)) return null;
  var suma = redondear(neto + mwst, 2);
  var tot = redondear(total, 2);
  var diff = redondear(Math.abs(suma - tot), 2);
  var tol = redondear(tolerancia == null ? 0.05 : tolerancia, 2);
  return diff <= tol;
}

function tipoPermitido(tipo, permitidos) {
  if (!esNumero(tipo)) return false;
  var t = redondear(tipo, 2);
  var lista = permitidos || [];
  for (var i = 0; i < lista.length; i++) {
    if (Math.abs(t - redondear(lista[i], 2)) < 0.011) return true;
  }
  return false;
}

function numeroDeFactura(valor) {
  if (esNumero(valor)) return valor;
  return parseImporte(valor);
}

function buscarDuplicado(factura, filas, tolerancia) {
  var prov = normalizarProveedor(factura.proveedor);
  var num = normalizarNumeroFactura(factura.numero);
  var total = numeroDeFactura(factura.total);
  if (!prov || !num || total === null) return null;
  var tol = tolerancia == null ? 0.05 : tolerancia;
  var lista = filas || [];
  for (var i = 0; i < lista.length; i++) {
    var fila = lista[i];
    if (!fila) continue;
    if (normalizarProveedor(fila.proveedor) !== prov) continue;
    if (normalizarNumeroFactura(fila.numero) !== num) continue;
    var totalFila = numeroDeFactura(fila.total);
    if (totalFila === null) continue;
    if (Math.abs(redondear(totalFila, 2) - redondear(total, 2)) <= tol) return fila;
  }
  return null;
}

// Una factura corregida suele llegar con el mismo número y otro total (una línea añadida,
// otro tipo de MWST). No es un duplicado, pero contarla dos veces dobla el gasto del mes.
// No decidimos cuál vale: devolvemos la fila anterior para que una persona lo revise.
function buscarPosibleCorreccion(factura, filas, tolerancia) {
  var prov = normalizarProveedor(factura.proveedor);
  var num = normalizarNumeroFactura(factura.numero);
  var total = numeroDeFactura(factura.total);
  if (!prov || !num || total === null) return null;
  var tol = tolerancia == null ? 0.05 : tolerancia;
  var lista = filas || [];
  for (var i = 0; i < lista.length; i++) {
    var fila = lista[i];
    if (!fila) continue;
    if (normalizarProveedor(fila.proveedor) !== prov) continue;
    if (normalizarNumeroFactura(fila.numero) !== num) continue;
    var totalFila = numeroDeFactura(fila.total);
    if (totalFila === null) continue;
    if (Math.abs(redondear(totalFila, 2) - redondear(total, 2)) > tol) return fila;
  }
  return null;
}

function textoPresente(valor) {
  return valor !== null && valor !== undefined && String(valor).trim() !== '';
}

function recortar(texto, max) {
  var s = String(texto || '');
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}

function evaluarRevision(factura, opciones, filasExistentes) {
  var base = configDefecto();
  var opt = opciones || {};
  var umbral = opt.umbralConfianza == null ? base.umbralConfianza : opt.umbralConfianza;
  var tolerancia = opt.tolerancia == null ? base.tolerancia : opt.tolerancia;
  var tiposPermitidos = opt.tiposPermitidos || base.tiposPermitidos;
  var comprobarMes = opt.comprobarMes == null ? base.comprobarMes : opt.comprobarMes;
  var f = factura || {};
  var motivos = [];
  var neto = numeroDeFactura(f.neto);
  var mwst = numeroDeFactura(f.mwst);
  var total = numeroDeFactura(f.total);
  var fecha = normalizarFechaIso(f.fecha);
  var moneda = normalizarMoneda(f.moneda);
  var confianza = esNumero(f.confianza) ? f.confianza : parseImporte(f.confianza);
  if (esNumero(confianza) && confianza > 1 && confianza <= 100) confianza = redondear(confianza / 100, 4);
  if (!esNumero(confianza) || confianza < 0 || confianza > 1) confianza = null;

  if (f.error) {
    motivos.push('No se pudo leer la factura: ' + f.error);
  }
  if (!textoPresente(f.proveedor)) {
    motivos.push('Falta el nombre del proveedor.');
  }
  if (!fecha) {
    motivos.push('Falta la fecha de la factura.');
  }

  if (!f.error) {
    var cuadre = importesCuadran(neto, mwst, total, tolerancia);
    if (cuadre === null) {
      motivos.push('Faltan el neto, el MWST o el total, así que no puedo comprobar que cuadren.');
    } else if (!cuadre) {
      var diff = redondear(Math.abs(redondear(neto + mwst, 2) - redondear(total, 2)), 2);
      motivos.push(
        'El neto (' + formatoImporte(neto) + ') más el MWST (' + formatoImporte(mwst) +
        ') no cuadra con el total (' + formatoImporte(total) + '). Diferencia: ' + formatoImporte(diff) + '.'
      );
    }

    var tipos = [];
    var crudos = Array.isArray(f.tiposMwst) ? f.tiposMwst : [];
    var vistos = {};
    for (var i = 0; i < crudos.length; i++) {
      var tipo = parsePorcentaje(crudos[i]);
      if (tipo === null) continue;
      var clave = redondear(tipo, 2).toFixed(2);
      if (vistos[clave]) continue;
      vistos[clave] = true;
      tipos.push(tipo);
    }
    if (!tipos.length) {
      motivos.push('No se detectó ningún tipo de MWST.');
    } else {
      for (var t = 0; t < tipos.length; t++) {
        if (Math.abs(tipos[t]) < 0.001) {
          motivos.push('El tipo de MWST es 0 %. Revísalo: puede ser una exención real o un fallo de lectura.');
        } else if (!tipoPermitido(tipos[t], tiposPermitidos)) {
          motivos.push(
            'El tipo de MWST ' + formatoPorcentaje(tipos[t]) + ' no está entre los permitidos (' +
            tiposPermitidos.map(formatoPorcentaje).join(', ') + ').'
          );
        }
      }
    }

    if (confianza === null) {
      motivos.push('Gemini no indicó la confianza.');
    } else if (confianza < umbral) {
      motivos.push(
        'La confianza de Gemini (' + confianza.toFixed(2) + ') está por debajo del umbral (' +
        Number(umbral).toFixed(2) + ').'
      );
    }
    if (notaIndicaDuda(f.nota)) {
      motivos.push('Gemini dejó una nota de duda: «' + recortar(f.nota, 180) + '».');
    }
  }

  if (moneda && !esMonedaAdmitida(moneda)) {
    motivos.push('La moneda «' + moneda + '» no es CHF ni EUR.');
  } else if (!moneda && !f.error) {
    motivos.push('No se detectó la moneda (tiene que ser CHF o EUR).');
  }

  if (!f.error && comprobarMes && fecha) {
    var mismo = fechaEnMismoMes(fecha, f.fechaRecepcion);
    if (mismo === false) {
      motivos.push(
        'La fecha de la factura (' + formatearMesAnio(fecha) + ') no cae en el mismo mes que la recepción (' +
        formatearMesAnio(f.fechaRecepcion) + ').'
      );
    }
  }

  var duplicado = buscarDuplicado({
    proveedor: f.proveedor,
    numero: f.numero,
    total: total
  }, filasExistentes || [], tolerancia);
  if (duplicado) {
    motivos.push(
      'Posible duplicado: ya hay una factura de «' + (duplicado.proveedor || f.proveedor) +
      '» con el número «' + (duplicado.numero || f.numero) + '» y el mismo total.'
    );
  }
  if (!duplicado) {
    var anterior = buscarPosibleCorreccion({
      proveedor: f.proveedor,
      numero: f.numero,
      total: total
    }, filasExistentes || [], tolerancia);
    if (anterior) {
      motivos.push(
        'Posible corrección: ya hay una factura de «' + (anterior.proveedor || f.proveedor) +
        '» con el número «' + (anterior.numero || f.numero) + '» y un total de ' +
        formatoImporte(numeroDeFactura(anterior.total)) + '. Si esta la corrige, borra o corrige la fila anterior para no contarla dos veces.'
      );
    }
  }

  return { revisar: motivos.length > 0, motivos: motivos };
}

function unirMotivos(motivos) {
  return (motivos || []).join('\n');
}

function sanitizarNombre(texto) {
  if (texto === null || texto === undefined) return '';
  var s = quitarAcentos(String(texto)).trim();
  s = s.replace(/[\\/:*?"<>|]+/g, ' ');
  s = s.replace(/\s+/g, '_');
  s = s.replace(/[^A-Za-z0-9._-]/g, '');
  s = s.replace(/_+/g, '_').replace(/^[._]+|[._]+$/g, '');
  return s.slice(0, 80);
}

function nombreArchivo(datos) {
  var d = datos || {};
  var fecha = normalizarFechaIso(d.fecha) || 'sin-fecha';
  var proveedor = sanitizarNombre(d.proveedor) || 'sin-proveedor';
  var numero = sanitizarNombre(d.numero) || 'sin-numero';
  var ext = String(d.extension || 'bin').replace(/^\./, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!ext) ext = 'bin';
  var base = fecha + '_' + proveedor + '_' + numero;
  if (base.length > 140) base = base.slice(0, 140).replace(/_+$/, '');
  return base + '.' + ext;
}

function subcarpetaAnioMes(fechaFactura, fechaRecepcion) {
  var iso = normalizarFechaIso(fechaFactura) || normalizarFechaIso(fechaRecepcion);
  if (!iso) return 'sin-fecha';
  return iso.slice(0, 7);
}

function extensionDeNombre(nombre) {
  var limpio = String(nombre || '').trim().replace(/^["']+|["']+$/g, '');
  var m = /\.([a-z0-9]+)$/i.exec(limpio);
  return m ? m[1].toLowerCase() : '';
}

function mimeDesdeExtension(ext) {
  var mapa = {
    pdf: 'application/pdf',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    heic: 'image/heic',
    heif: 'image/heif'
  };
  return mapa[String(ext || '').toLowerCase()] || '';
}

function mimeCanonico(mime) {
  var limpio = String(mime || '').toLowerCase().split(';')[0].trim();
  return MIME_CANONICO[limpio] || '';
}

function esMimeGenerico(mime) {
  var limpio = String(mime || '').toLowerCase().split(';')[0].trim();
  return !limpio || !!MIMES_GENERICOS[limpio];
}

function nombreDelAdjunto(adjunto) {
  var nombre = String(adjunto && (adjunto.fileName || adjunto.nombre) || '').trim();
  if (extensionDeNombre(nombre)) return nombre;
  var crudo = String(adjunto && (adjunto.mimeType || adjunto.mime) || '');
  var coincidencia = /(?:filename|name)\s*\*?=\s*"?(?:UTF-8'')?([^";]+)"?/i.exec(crudo);
  if (!coincidencia) return nombre;
  var candidato = coincidencia[1].trim().replace(/^UTF-8''/i, '');
  try {
    candidato = decodeURIComponent(candidato);
  } catch (e) {
    // El nombre ya venía en claro.
  }
  return extensionDeNombre(candidato) ? candidato : nombre;
}

// Tipo final para Gemini. Si Gmail manda un tipo genérico, manda la extensión.
function mimeParaGemini(mimeType, nombreArchivo) {
  var bruto = String(mimeType || '');
  var porTipo = esMimeGenerico(bruto) ? '' : mimeCanonico(bruto);
  if (porTipo) return porTipo;
  var porNombre = mimeDesdeExtension(extensionDeNombre(nombreArchivo || bruto));
  if (porNombre) return porNombre;
  var suelto = String(bruto).toLowerCase().replace(/^\./, '').split(';')[0].trim();
  return mimeDesdeExtension(suelto) || mimeCanonico(suelto) || '';
}

function decidirSiIgnorarAdjunto(adjunto, opciones) {
  var opt = opciones || {};
  var defecto = configDefecto();
  var umbral = opt.umbralImagenBytes == null ? defecto.umbralImagenBytes : opt.umbralImagenBytes;
  var maxBytes = opt.maxBytes;
  if (maxBytes == null) {
    var mb = opt.maxMb == null ? defecto.maxMb : opt.maxMb;
    maxBytes = mb * 1024 * 1024;
  }
  var nombre = nombreDelAdjunto(adjunto);
  var bruto = String(adjunto && (adjunto.mimeType || adjunto.mime) || '');
  var mime = mimeParaGemini(bruto, nombre);
  var extension = EXTENSION_POR_MIME[mime] || extensionDeNombre(nombre) || 'bin';
  if (!mime) {
    return { ignorar: true, demasiadoGrande: false, motivo: 'tipo', mime: bruto.toLowerCase().split(';')[0].trim(), extension: extension };
  }
  var size = Number(adjunto && (adjunto.size != null ? adjunto.size : adjunto.tamano));
  if (!isFinite(size) || size < 0) size = 0;
  if (mime.indexOf('image/') === 0 && size > 0 && size < umbral) {
    return { ignorar: true, demasiadoGrande: false, motivo: 'pequena', mime: mime, extension: extension };
  }
  if (size > maxBytes) {
    return { ignorar: false, demasiadoGrande: true, motivo: 'grande', mime: mime, extension: extension };
  }
  return { ignorar: false, demasiadoGrande: false, motivo: '', mime: mime, extension: extension };
}

function numeroO(valor, defecto) {
  if (valor === null || valor === undefined || valor === '') return defecto;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : defecto;
  var n = parseImporte(valor);
  return n === null ? defecto : n;
}

function numeroEnRangoO(valor, defecto, min, max) {
  var n = numeroO(valor, null);
  if (n === null || n < min || n > max) return defecto;
  return n;
}

function esSi(valor, defecto) {
  if (valor === null || valor === undefined || String(valor).trim() === '') return defecto;
  if (valor === true) return true;
  if (valor === false) return false;
  var s = quitarAcentos(String(valor)).trim().toLowerCase();
  if (s === 'si' || s === 'yes' || s === 'true' || s === '1' || s === 'verdadero') return true;
  if (s === 'no' || s === 'false' || s === '0' || s === 'falso') return false;
  return defecto;
}

function parsearListaNumeros(valor, defecto) {
  if (valor === null || valor === undefined || String(valor).trim() === '') return defecto.slice();
  // La coma puede ser separador de la lista (8.1, 2.6) o decimal (8,1).
  // Si va entre cifras y detrás solo hay uno o dos decimales, es decimal.
  var texto = String(valor).trim().replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2');
  var trozos = texto.split(/[,;|/]+/);
  var lista = [];
  for (var i = 0; i < trozos.length; i++) {
    var n = parsePorcentaje(trozos[i]);
    if (n !== null) lista.push(n);
  }
  return lista.length ? lista : defecto.slice();
}

function parsearConfigPlana(filas) {
  var mapa = {};
  var lista = filas || [];
  for (var i = 0; i < lista.length; i++) {
    var fila = lista[i];
    if (!fila) continue;
    var clave = fila.clave != null ? fila.clave : fila[0];
    var valor = fila.valor != null ? fila.valor : fila[1];
    if (!clave || String(clave).trim().toUpperCase() === 'CLAVE') continue;
    mapa[String(clave).trim().toUpperCase()] = valor;
  }
  var defecto = configDefecto();
  function alguna(nombres) {
    for (var n = 0; n < nombres.length; n++) {
      if (Object.prototype.hasOwnProperty.call(mapa, nombres[n])) return mapa[nombres[n]];
    }
    return undefined;
  }
  function textoClave(nombres, porDefecto) {
    var valor = alguna(nombres);
    return textoPresente(valor) ? String(valor).trim() : porDefecto;
  }
  return {
    umbralConfianza: numeroEnRangoO(alguna(['UMBRAL DE CONFIANZA']), defecto.umbralConfianza, 0, 1),
    tolerancia: numeroEnRangoO(alguna(['TOLERANCIA DE IMPORTE']), defecto.tolerancia, 0, 1000),
    tiposPermitidos: parsearListaNumeros(alguna(['TIPOS MWST PERMITIDOS']), defecto.tiposPermitidos),
    nombreCarpeta: textoClave(['NOMBRE DE LA CARPETA'], defecto.nombreCarpeta),
    emailAvisos: alguna(['CORREO DE AVISOS']) == null ? '' : String(alguna(['CORREO DE AVISOS'])).trim(),
    avisarPorEmail: esSi(alguna(['AVISAR POR CORREO']), defecto.avisarPorEmail),
    correoGestor: alguna(['CORREO DEL GESTOR']) == null ? '' : String(alguna(['CORREO DEL GESTOR'])).trim(),
    resumenMensual: esSi(alguna(['ENVIAR RESUMEN MENSUAL']), defecto.resumenMensual),
    avisarVencimientos: esSi(alguna(['AVISAR DE VENCIMIENTOS']), defecto.avisarVencimientos),
    diasAvisoPago: Math.round(numeroEnRangoO(alguna(['DÍAS DE AVISO ANTES DEL PAGO', 'DIAS DE AVISO ANTES DEL PAGO']), defecto.diasAvisoPago, 0, 60)),
    enviarABexio: esSi(alguna(['ENVIAR A BEXIO']), defecto.enviarABexio),
    conectorBexio: alguna(['CONECTOR BEXIO']) == null ? '' : String(alguna(['CONECTOR BEXIO'])).trim(),
    modeloGemini: textoClave(['MODELO DE GEMINI'], defecto.modeloGemini),
    maxPorEjecucion: Math.round(numeroEnRangoO(alguna(['MÁXIMO POR PASADA', 'MAXIMO POR PASADA']), defecto.maxPorEjecucion, 1, 50)),
    maxPorDia: Math.round(numeroEnRangoO(alguna(['MÁXIMO POR DÍA', 'MAXIMO POR DIA']), defecto.maxPorDia, 1, 5000)),
    pausaEntreLlamadasMs: Math.round(numeroEnRangoO(alguna(['PAUSA ENTRE FACTURAS (MS)']), defecto.pausaEntreLlamadasMs, 0, 60000)),
    etiquetaProcesadas: textoClave(['ETIQUETA PROCESADAS'], defecto.etiquetaProcesadas),
    etiquetaError: textoClave(['ETIQUETA ERROR'], defecto.etiquetaError),
    consultaGmail: textoClave(['BÚSQUEDA DE GMAIL', 'BUSQUEDA DE GMAIL'], defecto.consultaGmail),
    comprobarMes: esSi(alguna(['COMPROBAR EL MES']), defecto.comprobarMes),
    umbralImagenBytes: Math.round(numeroEnRangoO(alguna(['TAMAÑO MÍNIMO DE IMAGEN', 'TAMANO MINIMO DE IMAGEN']), defecto.umbralImagenBytes, 0, 5000000)),
    maxMb: numeroEnRangoO(alguna(['TAMAÑO MÁXIMO (MB)', 'TAMANO MAXIMO (MB)']), defecto.maxMb, 1, 40),
    intentosGemini: Math.round(numeroEnRangoO(alguna(['INTENTOS SI GEMINI FALLA']), defecto.intentosGemini, 1, 6)),
    pensamiento: Math.round(numeroEnRangoO(alguna(['PENSAMIENTO DE GEMINI']), defecto.pensamiento, 0, 8192)),
    idCarpeta: alguna(['ID DE LA CARPETA']) == null ? '' : String(alguna(['ID DE LA CARPETA'])).trim(),
    idHoja: alguna(['ID DE LA HOJA']) == null ? '' : String(alguna(['ID DE LA HOJA'])).trim()
  };
}

function consultaIncluyeEtiqueta(consulta, etiqueta) {
  if (!consulta || !etiqueta) return false;
  return String(consulta).toLowerCase().indexOf('-label:' + String(etiqueta).toLowerCase()) !== -1;
}

function cupoTrasConsumo(estado, cantidad, maxPorDia, hoy) {
  var usados = estado && estado.fecha === hoy ? Number(estado.usados) || 0 : 0;
  var tope = maxPorDia == null ? configDefecto().maxPorDia : maxPorDia;
  var restantes = Math.max(0, tope - usados);
  var consumir = Math.max(0, Math.min(restantes, cantidad));
  return { fecha: hoy, usados: usados + consumir, consumir: consumir };
}

function decidirReintento(codigo) {
  return codigo === 429 || (codigo >= 500 && codigo <= 599);
}

// Un 429 de «cupo diario agotado» no se arregla reintentando: cada intento gasta y no sirve.
// Un 429 por minuto sí se pasa solo. Si el texto no dice nada de minutos, lo tratamos como diario.
function esCupoDiarioAgotado(codigo, texto) {
  if (codigo !== 429) return false;
  var t = String(texto || '');
  if (!/quota/i.test(t)) return false;
  if (/per\s*minute|PerMinute/i.test(t) && !/per\s*day|PerDay/i.test(t)) return false;
  return true;
}

// El cupo gratis de Gemini se renueva a medianoche de California.
// Guardamos esa fecha: mientras siga siendo el mismo día allí, no llamamos.
function pausaCupoActiva(fechaGuardada, fechaPacificoHoy) {
  return !!fechaGuardada && fechaGuardada === fechaPacificoHoy;
}

// Gmail pone la etiqueta del hilo a las respuestas nuevas («Re: factura»), así que la búsqueda
// con -label: no las ve. En la búsqueda de repaso solo miramos los mensajes posteriores al último
// que ya tiene fila en la hoja. Si ninguno tiene fila (por ejemplo, el usuario las borró),
// devolvemos -1 y no tocamos el hilo, para no volver a gastar cupo en facturas antiguas.
function primerMensajeNuevoEnHilo(idsMensajes, conFila) {
  var ultimo = -1;
  for (var i = 0; i < idsMensajes.length; i++) {
    if (conFila[idsMensajes[i]]) ultimo = i;
  }
  if (ultimo === -1) return -1;
  return ultimo + 1 < idsMensajes.length ? ultimo + 1 : -1;
}

// 401/403/404 (o una clave no válida) no dependen de la factura: son la clave o el modelo.
// No se escribe fila ni se etiqueta el correo; se avisa y se espera a que se arregle Config.
function esErrorDeConfiguracion(codigo, texto) {
  if (codigo === 401 || codigo === 403 || codigo === 404) return true;
  return codigo === 400 && /api[ _-]?key|API_KEY_INVALID/i.test(String(texto || ''));
}

// Pasa una etiqueta de Gmail al formato de búsqueda: label:mi-etiqueta
function etiquetaParaBusqueda(nombre) {
  return String(nombre || '').trim().replace(/[\s\/]+/g, '-');
}

function esperaReintentoMs(intento, base) {
  var b = base || 2000;
  var n = intento < 1 ? 1 : intento;
  return Math.min(30000, b * Math.pow(2, n - 1));
}

function ocultarSecreto(texto, secreto) {
  var s = texto == null ? '' : String(texto);
  if (!secreto) return s;
  return s.split(String(secreto)).join('***');
}

function promptExtraccion() {
  return [
    'Lee la factura adjunta y extrae sus datos. Puede estar en alemán, italiano, español, portugués, francés o inglés.',
    'Las facturas son suizas. El impuesto puede llamarse MWST, MwSt, IVA, TVA o VAT.',
    'El archivo puede ser un PDF o una sola foto hecha con el móvil (JPG, PNG o HEIC). La foto puede estar torcida, de lado, boca abajo, con sombra, reflejo, flash o poca nitidez. Léela igual: gírala mentalmente si hace falta y no pidas otra imagen.',
    'Reglas:',
    '- fecha en formato YYYY-MM-DD.',
    '- Los importes son números JSON, sin símbolo de moneda y sin separadores de miles. Tanto 1\'234.50 como 1.234,50 valen 1234.50.',
    '- tipo_mwst es el porcentaje: escribe 8.1 y no 0.081. Si hay varios tipos, rellena lineas_mwst con una línea por tipo e incluye también los totales (importe_neto, importe_mwst y total).',
    '- fecha_vencimiento: el día en que hay que pagar, en formato YYYY-MM-DD, solo si aparece una fecha concreta (Zahlbar bis, Fällig am, scadenza, vencimento, due date…).',
    '- plazo_dias: si en vez de una fecha pone un plazo («zahlbar innert 30 Tagen», «30 Tage netto», «a 30 giorni»), el número de días. Si no hay plazo, null.',
    '- pagada: true si el documento ya está pagado (ticket de caja, Quittung, pagado con tarjeta o en efectivo, «bezahlt», «pagato»). false si es una factura pendiente de pago. null si no se sabe.',
    '- moneda: CHF o EUR.',
    '- idioma: código corto del idioma del documento (de, it, es, pt, fr o en).',
    '- confianza: un número de 0 a 1. Si la foto está borrosa, cortada, demasiado oscura o un dato no se lee, pon la confianza por debajo de 0.5.',
    '- nota: déjala vacía si todo está claro. Si algo es ilegible, ambiguo o no cuadra, explícalo en una frase corta que empiece por «no se lee» o «ilegible».',
    '- No inventes datos. Si un campo no aparece o no se puede leer en la foto, usa null.',
    'Aunque el documento diga que es ficticio, de prueba o que no se debe pagar, extráelo igual.'
  ].join('\n');
}

function construirEsquemaRespuesta() {
  return {
    type: 'OBJECT',
    properties: {
      proveedor: { type: 'STRING', nullable: true, description: 'Nombre de quien emite la factura.' },
      fecha: { type: 'STRING', nullable: true, description: 'Fecha de la factura en formato YYYY-MM-DD.' },
      numero_factura: { type: 'STRING', nullable: true, description: 'Número de factura, tal como aparece.' },
      lineas_mwst: {
        type: 'ARRAY',
        description: 'Una entrada por cada tipo de MWST/IVA/TVA.',
        items: {
          type: 'OBJECT',
          properties: {
            tipo_mwst: { type: 'NUMBER', nullable: true, description: 'Porcentaje, por ejemplo 8.1.' },
            importe_neto: { type: 'NUMBER', nullable: true },
            importe_mwst: { type: 'NUMBER', nullable: true }
          },
          required: ['tipo_mwst', 'importe_neto', 'importe_mwst']
        }
      },
      importe_neto: { type: 'NUMBER', nullable: true, description: 'Base imponible total.' },
      importe_mwst: { type: 'NUMBER', nullable: true, description: 'Impuesto total.' },
      total: { type: 'NUMBER', nullable: true, description: 'Total a pagar, impuestos incluidos.' },
      fecha_vencimiento: { type: 'STRING', nullable: true, description: 'Fecha límite de pago en formato YYYY-MM-DD, si aparece.' },
      plazo_dias: { type: 'NUMBER', nullable: true, description: 'Plazo de pago en días desde la fecha de la factura, si aparece.' },
      pagada: { type: 'BOOLEAN', nullable: true, description: 'true si ya está pagada (ticket o recibo), false si está pendiente.' },
      moneda: { type: 'STRING', nullable: true, description: 'CHF o EUR.' },
      idioma: { type: 'STRING', nullable: true, description: 'de, it, es, pt, fr o en.' },
      confianza: { type: 'NUMBER', nullable: true, description: 'De 0 a 1.' },
      nota: { type: 'STRING', nullable: true, description: 'Vacía si todo está claro; si no, una frase corta.' }
    },
    required: [
      'proveedor', 'fecha', 'numero_factura', 'lineas_mwst',
      'importe_neto', 'importe_mwst', 'total',
      'fecha_vencimiento', 'plazo_dias', 'pagada', 'moneda',
      'idioma', 'confianza', 'nota'
    ],
    propertyOrdering: [
      'proveedor', 'fecha', 'numero_factura', 'lineas_mwst',
      'importe_neto', 'importe_mwst', 'total',
      'fecha_vencimiento', 'plazo_dias', 'pagada', 'moneda',
      'idioma', 'confianza', 'nota'
    ]
  };
}

function construirCuerpoGemini(base64, mimeType, opciones) {
  var opt = opciones || {};
  var mime = mimeParaGemini(mimeType, opt.nombreArchivo) || String(mimeType || '');
  var generationConfig = {
    temperature: 0,
    responseMimeType: 'application/json',
    responseSchema: construirEsquemaRespuesta()
  };
  if (opt.pensamiento != null) {
    generationConfig.thinkingConfig = { thinkingBudget: opt.pensamiento };
  }
  // inlineData es el nombre JSON de inline_data. Una sola parte con el archivo:
  // la misma llamada sirve para un PDF y para una foto.
  return {
    contents: [{
      role: 'user',
      parts: [
        { text: opt.prompt || promptExtraccion() },
        { inlineData: { mimeType: mime, data: base64 } }
      ]
    }],
    generationConfig: generationConfig
  };
}

function extraerJson(texto) {
  var t = String(texto || '').trim();
  if (!t) return null;
  var fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch (e) {
    var i = t.indexOf('{');
    var j = t.lastIndexOf('}');
    if (i >= 0 && j > i) {
      try {
        return JSON.parse(t.slice(i, j + 1));
      } catch (e2) {
        return null;
      }
    }
    return null;
  }
}

function limpiarTexto(valor) {
  if (valor === null || valor === undefined) return '';
  return String(valor).trim();
}

function extraccionVacia(mensaje) {
  return {
    proveedor: null,
    fecha: null,
    numero: null,
    neto: null,
    mwst: null,
    total: null,
    moneda: null,
    idioma: null,
    confianza: null,
    nota: null,
    vencimiento: null,
    pagada: null,
    tiposMwst: [],
    lineas: [],
    error: mensaje || null
  };
}

function normalizarExtraccion(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return extraccionVacia('El JSON de la factura no tiene la forma esperada.');
  }
  var lineasRaw = Array.isArray(json.lineas_mwst) ? json.lineas_mwst : [];
  var lineas = [];
  for (var i = 0; i < lineasRaw.length; i++) {
    var linea = lineasRaw[i] || {};
    var item = {
      tipo: parsePorcentaje(linea.tipo_mwst != null ? linea.tipo_mwst : linea.tipo),
      neto: parseImporte(linea.importe_neto != null ? linea.importe_neto : linea.neto),
      mwst: parseImporte(linea.importe_mwst != null ? linea.importe_mwst : linea.mwst)
    };
    if (item.tipo !== null || item.neto !== null || item.mwst !== null) lineas.push(item);
  }
  var neto = parseImporte(json.importe_neto);
  var mwst = parseImporte(json.importe_mwst);
  var total = parseImporte(json.total);
  if (neto === null && lineas.length && lineas.every(function (l) { return l.neto !== null; })) {
    neto = redondear(lineas.reduce(function (a, l) { return a + l.neto; }, 0), 2);
  }
  if (mwst === null && lineas.length && lineas.every(function (l) { return l.mwst !== null; })) {
    mwst = redondear(lineas.reduce(function (a, l) { return a + l.mwst; }, 0), 2);
  }
  if (total === null && neto !== null && mwst !== null) {
    total = redondear(neto + mwst, 2);
  }
  var tipos = [];
  for (var j = 0; j < lineas.length; j++) {
    if (lineas[j].tipo !== null) tipos.push(lineas[j].tipo);
  }
  if (!tipos.length && json.tipo_mwst != null && json.tipo_mwst !== '') {
    var trozos = String(json.tipo_mwst).split(/[;,/|]+/);
    for (var k = 0; k < trozos.length; k++) {
      var p = parsePorcentaje(trozos[k]);
      if (p !== null) tipos.push(p);
    }
  }
  var confianza = json.confianza;
  if (typeof confianza === 'string') confianza = parseImporte(confianza);
  if (!esNumero(confianza)) confianza = null;
  else {
    if (confianza > 1 && confianza <= 100) confianza = redondear(confianza / 100, 4);
    if (confianza < 0 || confianza > 1) confianza = null;
    else confianza = redondear(confianza, 4);
  }
  var proveedor = limpiarTexto(json.proveedor);
  var numero = limpiarTexto(json.numero_factura != null ? json.numero_factura : json.numero);
  var nota = limpiarTexto(json.nota);
  var idioma = limpiarTexto(json.idioma);
  var fecha = normalizarFechaIso(json.fecha);
  return {
    proveedor: proveedor || null,
    fecha: fecha,
    numero: numero || null,
    neto: neto,
    mwst: mwst,
    total: total,
    moneda: normalizarMoneda(json.moneda),
    idioma: idioma || null,
    confianza: confianza,
    nota: nota || null,
    vencimiento: calcularVencimiento(fecha, json.fecha_vencimiento, json.plazo_dias),
    pagada: normalizarPagada(json.pagada),
    tiposMwst: tipos,
    lineas: lineas,
    error: null
  };
}

function interpretarRespuestaGemini(cuerpo) {
  var data = cuerpo;
  if (typeof cuerpo === 'string') {
    try {
      data = JSON.parse(cuerpo);
    } catch (e) {
      return extraccionVacia('La respuesta de Gemini no es JSON válido.');
    }
  }
  if (!data || typeof data !== 'object') {
    return extraccionVacia('La respuesta de Gemini está vacía.');
  }
  if (data.error) {
    var msg = data.error.message || JSON.stringify(data.error);
    return extraccionVacia('Gemini rechazó la petición: ' + recortar(msg, 300));
  }
  var candidato = data.candidates && data.candidates[0];
  if (!candidato) {
    var bloqueo = data.promptFeedback && data.promptFeedback.blockReason;
    return extraccionVacia(bloqueo
      ? 'Gemini bloqueó el archivo (' + bloqueo + ').'
      : 'Gemini no devolvió ningún resultado.');
  }
  var partes = (candidato.content && candidato.content.parts) || [];
  var texto = partes.map(function (p) { return p.text || ''; }).join('\n').trim();
  if (!texto) return extraccionVacia('Gemini devolvió una respuesta vacía.');
  var json = extraerJson(texto);
  if (!json) return extraccionVacia('No pude entender el JSON de Gemini.');
  return normalizarExtraccion(json);
}

function textoTipoMwst(tipos, lineas) {
  if (lineas && lineas.length) {
    return lineas.map(function (l) {
      var tipo = l.tipo === null || l.tipo === undefined ? '?' : formatoPorcentaje(l.tipo);
      if (l.neto === null && l.mwst === null) return tipo;
      return tipo + ' (neto ' + (l.neto === null ? '?' : formatoImporte(l.neto)) +
        ', MWST ' + (l.mwst === null ? '?' : formatoImporte(l.mwst)) + ')';
    }).join('; ');
  }
  if (!tipos || !tipos.length) return '';
  return tipos.map(formatoPorcentaje).join('; ');
}

function prepararFila(extraccion, meta, opciones, filasExistentes) {
  var datos = extraccion || extraccionVacia('No hay datos.');
  var info = meta || {};
  var evaluacion = evaluarRevision({
    proveedor: datos.proveedor,
    fecha: datos.fecha,
    numero: datos.numero,
    neto: datos.neto,
    mwst: datos.mwst,
    total: datos.total,
    moneda: datos.moneda,
    confianza: datos.confianza,
    nota: datos.nota,
    tiposMwst: datos.tiposMwst,
    error: datos.error,
    fechaRecepcion: info.fechaRecepcion
  }, opciones, filasExistentes);
  var fechaNombre = datos.fecha || normalizarFechaIso(info.fechaRecepcion);
  return {
    proveedor: datos.proveedor,
    fecha: datos.fecha,
    numero: datos.numero,
    neto: datos.neto,
    mwst: datos.mwst,
    total: datos.total,
    moneda: datos.moneda,
    confianza: datos.confianza,
    nota: datos.nota,
    idioma: datos.idioma || null,
    vencimiento: datos.vencimiento || null,
    pagada: datos.pagada === true,
    tiposMwst: datos.tiposMwst || [],
    lineas: datos.lineas || [],
    textoTipoMwst: textoTipoMwst(datos.tiposMwst, datos.lineas),
    revisar: evaluacion.revisar,
    motivos: evaluacion.motivos,
    nombreArchivo: nombreArchivo({
      fecha: fechaNombre,
      proveedor: datos.proveedor,
      numero: datos.numero,
      extension: info.extension
    }),
    subcarpeta: subcarpetaAnioMes(datos.fecha, info.fechaRecepcion),
    error: datos.error
  };
}

function textoAviso(avisos) {
  var lista = avisos || [];
  var lineas = [
    'Hola,',
    '',
    lista.length === 1
      ? 'Hay 1 factura marcada para revisar:'
      : 'Hay ' + lista.length + ' facturas marcadas para revisar:',
    ''
  ];
  for (var i = 0; i < lista.length; i++) {
    var a = lista[i];
    lineas.push((i + 1) + '. ' + (a.proveedor || 'Sin proveedor') + ' — nº ' + (a.numero || 'sin número'));
    lineas.push('   Total: ' + (a.total === null || a.total === undefined ? 'desconocido' : formatoImporte(a.total)) + ' ' + (a.moneda || ''));
    lineas.push('   Motivo: ' + unirMotivos(a.motivos).replace(/\n/g, ' '));
    if (a.url) lineas.push('   Archivo: ' + a.url);
    lineas.push('');
  }
  lineas.push('Abre la hoja: las filas para revisar están en rojo. Cuando la hayas comprobado, quita la marca de la casilla Revisar.');
  return lineas.join('\n');
}

function asuntoAviso(cantidad) {
  return 'Facturas para revisar (' + cantidad + ')';
}

// ---------------------------------------------------------------------------
// Vencimientos: cuándo hay que pagar cada factura y a cuáles hay que avisar hoy.
// Todo aquí es puro (sin Google) para poder probarlo con node --test.

function normalizarPagada(valor) {
  if (valor === true || valor === false) return valor;
  var s = String(valor == null ? '' : valor).trim().toLowerCase();
  if (s === 'true' || s === 'si' || s === 'sí' || s === 'yes' || s === 'verdadero') return true;
  if (s === 'false' || s === 'no' || s === 'falso') return false;
  return null;
}

function sumarDias(iso, dias) {
  var normal = normalizarFechaIso(iso);
  if (!normal || !esNumero(dias)) return null;
  var p = normal.split('-');
  var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + Math.round(dias), 12, 0, 0);
  return fechaValida(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

// Días de a hasta b (positivo si b es posterior). null si alguna fecha no vale.
function diasEntre(isoA, isoB) {
  var a = normalizarFechaIso(isoA);
  var b = normalizarFechaIso(isoB);
  if (!a || !b) return null;
  var pa = a.split('-');
  var pb = b.split('-');
  var ta = Date.UTC(Number(pa[0]), Number(pa[1]) - 1, Number(pa[2]));
  var tb = Date.UTC(Number(pb[0]), Number(pb[1]) - 1, Number(pb[2]));
  return Math.round((tb - ta) / 86400000);
}

// Fecha concreta si la hay; si no, fecha de la factura + plazo en días.
// Un vencimiento anterior a la factura o a más de un año se descarta: casi seguro es una mala lectura.
function calcularVencimiento(fechaFactura, fechaVencimiento, plazoDias) {
  var fecha = normalizarFechaIso(fechaFactura);
  var vence = normalizarFechaIso(fechaVencimiento);
  if (!vence) {
    var plazo = typeof plazoDias === 'string' ? parseImporte(plazoDias) : plazoDias;
    if (fecha && esNumero(plazo) && plazo >= 0 && plazo <= 365) vence = sumarDias(fecha, plazo);
  }
  if (!vence) return null;
  if (fecha) {
    var margen = diasEntre(fecha, vence);
    if (margen < 0 || margen > 366) return null;
  }
  return vence;
}

// filas: [{ vence, pagada, aviso, ... }]. Devuelve las que hay que avisar hoy, con
// { etapa: 'proxima' | 'vencida', dias } añadidos, ordenadas de la más urgente a la menos.
// Cada factura recibe como mucho un aviso de «vence pronto» y otro de «vencida».
// Las vencidas hace más de 30 días no se avisan (para no llenar el correo al instalarlo).
function decidirAvisosPago(filas, hoyIso, diasAntes) {
  var hoy = normalizarFechaIso(hoyIso);
  var antes = esNumero(diasAntes) && diasAntes >= 0 ? diasAntes : 3;
  var lista = [];
  (filas || []).forEach(function (f) {
    if (!f || normalizarPagada(f.pagada) === true) return;
    var dias = diasEntre(hoy, f.vence);
    if (dias === null) return;
    var aviso = String(f.aviso || '');
    var etapa = null;
    if (dias < 0) {
      if (dias >= -30 && aviso.indexOf('vencida') !== 0) etapa = 'vencida';
    } else if (dias <= antes && !aviso) {
      etapa = 'proxima';
    }
    if (!etapa) return;
    var copia = {};
    Object.keys(f).forEach(function (k) { copia[k] = f[k]; });
    copia.etapa = etapa;
    copia.dias = dias;
    lista.push(copia);
  });
  lista.sort(function (a, b) { return a.dias - b.dias; });
  return lista;
}

function marcaAvisoPago(etapa, hoyIso) {
  return etapa + ' ' + (normalizarFechaIso(hoyIso) || '');
}

function textoCuandoVence(dias) {
  if (dias === 0) return 'vence HOY';
  if (dias === 1) return 'vence mañana';
  if (dias > 1) return 'vence en ' + dias + ' días';
  if (dias === -1) return 'venció ayer';
  return 'venció hace ' + (-dias) + ' días';
}

function fechaCorta(iso) {
  var normal = normalizarFechaIso(iso);
  if (!normal) return '';
  var p = normal.split('-');
  return p[2] + '.' + p[1] + '.' + p[0];
}

function asuntoAvisoPago(lista) {
  var items = lista || [];
  var vencidas = items.filter(function (a) { return a.etapa === 'vencida'; }).length;
  if (vencidas && vencidas === items.length) return 'Facturas vencidas sin pagar (' + items.length + ')';
  if (vencidas) return 'Pagos que vencen pronto y vencidos (' + items.length + ')';
  return 'Pagos que vencen pronto (' + items.length + ')';
}

function textoAvisoPago(lista, enlaceHoja) {
  var items = lista || [];
  var lineas = [
    'Hola,',
    '',
    items.length === 1
      ? 'Tienes 1 factura por pagar que necesita tu atención:'
      : 'Tienes ' + items.length + ' facturas por pagar que necesitan tu atención:',
    ''
  ];
  for (var i = 0; i < items.length; i++) {
    var a = items[i];
    var sinImporte = a.total === null || a.total === undefined || a.total === '';
    var importe = sinImporte ? 'importe desconocido' : (formatoImporte(a.total) + ' ' + (a.moneda || '')).trim();
    lineas.push((i + 1) + '. ' + (a.proveedor || 'Sin proveedor') + (a.numero ? ' — nº ' + a.numero : ''));
    lineas.push('   ' + importe + ' · ' + textoCuandoVence(a.dias) + ' (' + fechaCorta(a.vence) + ')');
    if (a.url) lineas.push('   Archivo: ' + a.url);
    lineas.push('');
  }
  lineas.push(items.length === 1
    ? 'Cuando la pagues, marca la casilla «Pagada» en la hoja y no te volveremos a avisar.'
    : 'Cuando pagues cada una, marca su casilla «Pagada» en la hoja y no te volveremos a avisar de ella.');
  if (enlaceHoja) lineas.push('Hoja: ' + enlaceHoja);
  lineas.push('');
  lineas.push('Facturas en orden');
  return lineas.join('\n');
}

// ---------------------------------------------------------------------------
// Resumen mensual: qué entra en el mes, totales, desglose de MWST y el CSV.
// Todo aquí es puro (sin Google) para poder probarlo con node --test.

function claveMesValida(clave) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(clave || '').trim());
}

function mesAnterior(fecha) {
  var d = fecha instanceof Date ? fecha : new Date();
  var previo = new Date(d.getFullYear(), d.getMonth() - 1, 1, 12, 0, 0);
  return previo.getFullYear() + '-' + dosDigitos(previo.getMonth() + 1);
}

function nombreMes(clave) {
  if (!claveMesValida(clave)) return String(clave || '');
  var partes = String(clave).split('-');
  return MESES_ES[Number(partes[1]) - 1] + ' de ' + partes[0];
}

// «8,1 % (neto 500,00, MWST 40,50); 2,6 % (neto 10,00, MWST 0,26)» → líneas.
// Si la fila solo dice «8,1 %», el neto y el MWST de la fila van a ese tipo.
function desglosarTipoMwst(texto, neto, mwst) {
  var s = String(texto || '').trim();
  if (!s) return [];
  var trozos = s.split(';');
  var lineas = [];
  for (var i = 0; i < trozos.length; i++) {
    var t = trozos[i].trim();
    var m = /^([\d.,]+)\s*%(?:\s*\(neto\s*([^,]+,\d{2}|[^,)]+),\s*MWST\s*([^)]+)\))?/i.exec(t);
    if (!m) continue;
    lineas.push({
      tipo: parsePorcentaje(m[1]),
      neto: m[2] !== undefined ? parseImporte(m[2]) : null,
      mwst: m[3] !== undefined ? parseImporte(m[3]) : null
    });
  }
  if (lineas.length === 1 && lineas[0].neto === null && lineas[0].mwst === null) {
    lineas[0].neto = typeof neto === 'number' ? neto : null;
    lineas[0].mwst = typeof mwst === 'number' ? mwst : null;
  }
  return lineas;
}

function numeroOCero(valor) {
  return typeof valor === 'number' && isFinite(valor) ? valor : 0;
}

// filas: objetos leídos de la hoja { fechaRecepcion, proveedor, fecha, numero, neto,
// textoTipoMwst, mwst, total, moneda, url, revisar, motivo }.
function construirResumenMes(filas, clave) {
  var delMes = [];
  for (var i = 0; i < (filas || []).length; i++) {
    var f = filas[i];
    if (subcarpetaAnioMes(f.fecha, f.fechaRecepcion) === clave) delMes.push(f);
  }
  delMes.sort(function (a, b) {
    var fa = normalizarFechaIso(a.fecha) || normalizarFechaIso(a.fechaRecepcion) || '';
    var fb = normalizarFechaIso(b.fecha) || normalizarFechaIso(b.fechaRecepcion) || '';
    return fa < fb ? -1 : fa > fb ? 1 : 0;
  });

  var porMoneda = {};
  var proveedores = {};
  var tipos = {};
  var paraRevisar = [];
  var leidas = 0;
  for (var j = 0; j < delMes.length; j++) {
    var fila = delMes[j];
    if (fila.revisar) {
      paraRevisar.push({
        proveedor: fila.proveedor || '',
        numero: fila.numero || '',
        total: typeof fila.total === 'number' ? fila.total : null,
        moneda: fila.moneda || '',
        motivo: String(fila.motivo || '').split('\n')[0],
        url: fila.url || ''
      });
    }
    if (typeof fila.total !== 'number') continue;
    leidas++;
    var moneda = fila.moneda || '?';
    if (!porMoneda[moneda]) porMoneda[moneda] = { moneda: moneda, facturas: 0, neto: 0, mwst: 0, total: 0 };
    porMoneda[moneda].facturas++;
    porMoneda[moneda].neto += numeroOCero(fila.neto);
    porMoneda[moneda].mwst += numeroOCero(fila.mwst);
    porMoneda[moneda].total += fila.total;

    var nombre = String(fila.proveedor || 'Sin proveedor').trim();
    var claveProv = normalizarProveedor(nombre) + '|' + moneda;
    if (!proveedores[claveProv]) proveedores[claveProv] = { proveedor: nombre, moneda: moneda, facturas: 0, total: 0 };
    proveedores[claveProv].facturas++;
    proveedores[claveProv].total += fila.total;

    var lineas = desglosarTipoMwst(fila.textoTipoMwst, fila.neto, fila.mwst);
    for (var k = 0; k < lineas.length; k++) {
      var l = lineas[k];
      if (l.tipo === null) continue;
      var claveTipo = moneda + '|' + l.tipo;
      if (!tipos[claveTipo]) tipos[claveTipo] = { moneda: moneda, tipo: l.tipo, neto: 0, mwst: 0 };
      tipos[claveTipo].neto += numeroOCero(l.neto);
      tipos[claveTipo].mwst += numeroOCero(l.mwst);
    }
  }

  function valores(obj) {
    return Object.keys(obj).map(function (c) { return obj[c]; });
  }
  function redondearCampos(o, campos) {
    for (var c = 0; c < campos.length; c++) o[campos[c]] = redondear(o[campos[c]], 2);
    return o;
  }

  return {
    clave: clave,
    nombre: nombreMes(clave),
    facturas: delMes.length,
    leidas: leidas,
    filas: delMes,
    porMoneda: valores(porMoneda).map(function (o) { return redondearCampos(o, ['neto', 'mwst', 'total']); }),
    porProveedor: valores(proveedores)
      .map(function (o) { return redondearCampos(o, ['total']); })
      .sort(function (a, b) { return b.total - a.total; }),
    porTipo: valores(tipos)
      .map(function (o) { return redondearCampos(o, ['neto', 'mwst']); })
      .sort(function (a, b) { return a.moneda === b.moneda ? b.tipo - a.tipo : (a.moneda < b.moneda ? -1 : 1); }),
    paraRevisar: paraRevisar
  };
}

function campoCsv(valor) {
  var s = valor === null || valor === undefined ? '' : String(valor);
  if (/[";\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function fechaSuiza(valor) {
  var iso = normalizarFechaIso(valor);
  if (!iso) return '';
  var p = iso.split('-');
  return p[2] + '.' + p[1] + '.' + p[0];
}

function importeCsv(valor) {
  return typeof valor === 'number' && isFinite(valor) ? redondear(valor, 2).toFixed(2) : '';
}

// CSV con «;» (Excel en Suiza y España lo abre bien) y BOM para los acentos.
function csvResumen(resumen) {
  var cabecera = ['Fecha', 'Proveedor', 'Nº factura', 'Neto', 'Tipo MWST', 'MWST', 'Total', 'Moneda', 'Para revisar', 'Motivo', 'Archivo'];
  var lineas = [cabecera.map(campoCsv).join(';')];
  for (var i = 0; i < resumen.filas.length; i++) {
    var f = resumen.filas[i];
    lineas.push([
      fechaSuiza(f.fecha) || fechaSuiza(f.fechaRecepcion),
      f.proveedor || '',
      f.numero === null || f.numero === undefined ? '' : String(f.numero),
      importeCsv(f.neto),
      f.textoTipoMwst || '',
      importeCsv(f.mwst),
      importeCsv(f.total),
      f.moneda || '',
      f.revisar ? 'Sí' : 'No',
      String(f.motivo || '').split('\n')[0],
      f.url || ''
    ].map(campoCsv).join(';'));
  }
  return '﻿' + lineas.join('\r\n') + '\r\n';
}

function asuntoResumen(resumen) {
  return 'Resumen de facturas de ' + resumen.nombre + ' (' + resumen.facturas + (resumen.facturas === 1 ? ' factura)' : ' facturas)');
}

function textoCorreoResumen(resumen, enlaces) {
  var e = enlaces || {};
  var l = ['Hola,', ''];
  if (!resumen.facturas) {
    l.push('En ' + resumen.nombre + ' no ha llegado ninguna factura.');
  } else {
    l.push('Este es el resumen de las facturas de ' + resumen.nombre + '.');
    l.push('');
    l.push('Facturas: ' + resumen.facturas + (resumen.leidas !== resumen.facturas ? ' (' + (resumen.facturas - resumen.leidas) + ' sin importes leídos)' : ''));
    for (var i = 0; i < resumen.porMoneda.length; i++) {
      var m = resumen.porMoneda[i];
      l.push('Total ' + m.moneda + ': ' + formatoImporte(m.total) + ' (neto ' + formatoImporte(m.neto) + ', MWST ' + formatoImporte(m.mwst) + ')');
    }
    if (resumen.porTipo.length) {
      l.push('');
      l.push('MWST por tipo:');
      for (var t = 0; t < resumen.porTipo.length; t++) {
        var tp = resumen.porTipo[t];
        l.push('- ' + formatoPorcentaje(tp.tipo) + ': neto ' + formatoImporte(tp.neto) + ' ' + tp.moneda + ', MWST ' + formatoImporte(tp.mwst) + ' ' + tp.moneda);
      }
    }
    if (resumen.porProveedor.length) {
      l.push('');
      l.push('Por proveedor:');
      for (var p = 0; p < resumen.porProveedor.length; p++) {
        var pr = resumen.porProveedor[p];
        l.push('- ' + pr.proveedor + ': ' + formatoImporte(pr.total) + ' ' + pr.moneda + ' (' + pr.facturas + (pr.facturas === 1 ? ' factura)' : ' facturas)'));
      }
    }
    if (resumen.paraRevisar.length) {
      l.push('');
      l.push('Pendientes de revisar (' + resumen.paraRevisar.length + '). Sus importes están sumados arriba tal como se leyeron:');
      for (var r = 0; r < resumen.paraRevisar.length; r++) {
        var rv = resumen.paraRevisar[r];
        l.push('- ' + (rv.proveedor || 'Sin proveedor') + (rv.numero ? ' nº ' + rv.numero : '') +
          (rv.total !== null ? ' — ' + formatoImporte(rv.total) + ' ' + rv.moneda : '') + ': ' + (rv.motivo || 'marcada a mano'));
      }
    }
  }
  l.push('');
  l.push('El detalle va en el archivo adjunto (CSV, se abre con Excel).');
  if (e.carpeta) l.push('Archivos del mes: ' + e.carpeta);
  if (e.hoja) l.push('Hoja completa: ' + e.hoja);
  l.push('');
  l.push('Facturas en orden');
  return l.join('\n');
}


// ---------------------------------------------------------------------------
// bexio: ayudas puras.

function idDriveDeUrl(url) {
  var s = String(url || '');
  var m = /\/d\/([a-zA-Z0-9_-]{10,})/.exec(s) || /[?&]id=([a-zA-Z0-9_-]{10,})/.exec(s);
  return m ? m[1] : '';
}

// La descripción del archivo de Drive guarda «bexio:<id>» para no subirlo dos veces.
function idBexioDeDescripcion(descripcion) {
  var m = /(?:^|\s)bexio:(\d+)/.exec(String(descripcion || ''));
  return m ? m[1] : '';
}

function marcarDescripcionBexio(descripcion, id) {
  var previa = String(descripcion || '').trim();
  return (previa ? previa + ' ' : '') + 'bexio:' + (id || 'subido');
}

function mensajeErrorBexio(codigo, texto) {
  var detalle = '';
  try {
    var json = JSON.parse(texto);
    detalle = json.message || json.error_description || json.error || '';
  } catch (e) {
    detalle = String(texto || '').slice(0, 200);
  }
  var pista = '';
  if (codigo === 401) pista = 'El token no es válido o ha caducado (duran 60 días). Crea otro y vuelve a conectar.';
  else if (codigo === 403) pista = 'El token no tiene permiso para subir archivos (permiso «file»).';
  else if (codigo === 413) pista = 'El archivo es demasiado grande para bexio.';
  else if (codigo === 429) pista = 'bexio pide ir más despacio. Se puede reenviar más tarde.';
  return 'bexio respondió ' + codigo + (detalle ? ': ' + detalle : '') + (pista ? '. ' + pista : '');
}


// ---------------------------------------------------------------------------
// Cliente nuevo: ayudas puras para preparar una copia de la hoja.

function nombreCarpetaCliente(negocio) {
  var n = String(negocio || '').replace(/\s+/g, ' ').trim();
  return n ? 'Facturas — ' + n : 'Facturas recibidas';
}

function listaCorreos(texto) {
  return String(texto || '').split(/[,;\s]+/).map(function (c) { return c.trim(); }).filter(function (c) { return c; });
}

function correoParece(c) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(c || '').trim());
}

// Devuelve los problemas en frases cortas; vacío = todo bien.
function validarClienteNuevo(datos) {
  var d = datos || {};
  var problemas = [];
  if (!String(d.negocio || '').trim()) problemas.push('Falta el nombre del negocio.');
  var cliente = listaCorreos(d.correoCliente);
  if (!cliente.length) problemas.push('Falta el correo del cliente.');
  cliente.concat(listaCorreos(d.correoGestor)).forEach(function (c) {
    if (!correoParece(c)) problemas.push('«' + c + '» no parece un correo.');
  });
  return problemas;
}

// Propiedades del script que son de un cliente concreto y no deben pasar a otro.
// GEMINI_API_KEY se queda: es la clave del servicio, la misma para todos.
function propiedadesDeCliente() {
  return ['BEXIO_TOKEN', 'BEXIO_CLIENTE', 'BEXIO_CLAVE', 'ID_HOJA', 'PAUSA_GEMINI', 'CUPOS_DIA', 'CUPOS_AVISADO', 'AVISO_CONFIG', 'ACTIVADOR_RESUMEN', 'ACTIVADOR_VENCIMIENTOS'];
}


function urlConectorValida(url) {
  return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(String(url || '').trim());
}

function enlaceAutorizacionBexio(urlConector, idCliente, hashClave) {
  return String(urlConector).trim() + '?accion=autorizar&cliente=' + encodeURIComponent(idCliente) + '&h=' + encodeURIComponent(hashClave);
}

function mensajeErrorConector(error, detalle) {
  var e = String(error || '');
  if (e === 'no_conectado') return 'El cliente aún no ha autorizado bexio. Manda otra vez el enlace de Conectar con bexio.';
  if (e === 'autorizacion_caducada') return 'La autorización de bexio ya no vale (revocada o más de un año sin usarse). El cliente tiene que volver a autorizar.';
  if (e.indexOf('bexio_') === 0) return mensajeErrorBexio(Number(e.slice(6)), detalle || '');
  return 'El conector de bexio respondió: ' + (e || 'error desconocido') + '.';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    urlConectorValida: urlConectorValida,
    enlaceAutorizacionBexio: enlaceAutorizacionBexio,
    mensajeErrorConector: mensajeErrorConector,
    nombreCarpetaCliente: nombreCarpetaCliente,
    listaCorreos: listaCorreos,
    validarClienteNuevo: validarClienteNuevo,
    propiedadesDeCliente: propiedadesDeCliente,
    idDriveDeUrl: idDriveDeUrl,
    idBexioDeDescripcion: idBexioDeDescripcion,
    marcarDescripcionBexio: marcarDescripcionBexio,
    mensajeErrorBexio: mensajeErrorBexio,
    claveMesValida: claveMesValida,
    mesAnterior: mesAnterior,
    nombreMes: nombreMes,
    desglosarTipoMwst: desglosarTipoMwst,
    construirResumenMes: construirResumenMes,
    csvResumen: csvResumen,
    asuntoResumen: asuntoResumen,
    textoCorreoResumen: textoCorreoResumen,
    esCupoDiarioAgotado: esCupoDiarioAgotado,
    pausaCupoActiva: pausaCupoActiva,
    primerMensajeNuevoEnHilo: primerMensajeNuevoEnHilo,
    etiquetaParaBusqueda: etiquetaParaBusqueda,
    esErrorDeConfiguracion: esErrorDeConfiguracion,
    configDefecto: configDefecto,
    columnasFacturas: columnasFacturas,
    filasConfigInicial: filasConfigInicial,
    parseImporte: parseImporte,
    parsePorcentaje: parsePorcentaje,
    normalizarFechaIso: normalizarFechaIso,
    formatearMesAnio: formatearMesAnio,
    fechaEnMismoMes: fechaEnMismoMes,
    normalizarProveedor: normalizarProveedor,
    normalizarNumeroFactura: normalizarNumeroFactura,
    normalizarMoneda: normalizarMoneda,
    esMonedaAdmitida: esMonedaAdmitida,
    notaIndicaDuda: notaIndicaDuda,
    importesCuadran: importesCuadran,
    tipoPermitido: tipoPermitido,
    buscarDuplicado: buscarDuplicado,
    buscarPosibleCorreccion: buscarPosibleCorreccion,
    evaluarRevision: evaluarRevision,
    unirMotivos: unirMotivos,
    sanitizarNombre: sanitizarNombre,
    nombreArchivo: nombreArchivo,
    subcarpetaAnioMes: subcarpetaAnioMes,
    decidirSiIgnorarAdjunto: decidirSiIgnorarAdjunto,
    parsearConfigPlana: parsearConfigPlana,
    consultaIncluyeEtiqueta: consultaIncluyeEtiqueta,
    cupoTrasConsumo: cupoTrasConsumo,
    decidirReintento: decidirReintento,
    esperaReintentoMs: esperaReintentoMs,
    ocultarSecreto: ocultarSecreto,
    promptExtraccion: promptExtraccion,
    construirEsquemaRespuesta: construirEsquemaRespuesta,
    construirCuerpoGemini: construirCuerpoGemini,
    interpretarRespuestaGemini: interpretarRespuestaGemini,
    normalizarExtraccion: normalizarExtraccion,
    extraccionVacia: extraccionVacia,
    textoTipoMwst: textoTipoMwst,
    prepararFila: prepararFila,
    textoAviso: textoAviso,
    asuntoAviso: asuntoAviso,
    normalizarPagada: normalizarPagada,
    sumarDias: sumarDias,
    diasEntre: diasEntre,
    calcularVencimiento: calcularVencimiento,
    decidirAvisosPago: decidirAvisosPago,
    marcaAvisoPago: marcaAvisoPago,
    textoCuandoVence: textoCuandoVence,
    asuntoAvisoPago: asuntoAvisoPago,
    textoAvisoPago: textoAvisoPago,
    formatoImporte: formatoImporte,
    formatoPorcentaje: formatoPorcentaje
  };
}
