'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const logica = require('../src/Logica.gs');

const {
  parseImporte,
  parsePorcentaje,
  normalizarFechaIso,
  normalizarProveedor,
  normalizarNumeroFactura,
  evaluarRevision,
  buscarDuplicado,
  buscarPosibleCorreccion,
  importesCuadran,
  notaIndicaDuda,
  decidirSiIgnorarAdjunto,
  nombreArchivo,
  subcarpetaAnioMes,
  parsearConfigPlana,
  filasConfigInicial,
  configDefecto,
  columnasFacturas,
  consultaIncluyeEtiqueta,
  cupoTrasConsumo,
  decidirReintento,
  esperaReintentoMs,
  ocultarSecreto,
  interpretarRespuestaGemini,
  prepararFila,
  construirCuerpoGemini,
  construirEsquemaRespuesta,
  promptExtraccion,
  textoAviso
} = logica;

function facturaOk(extra) {
  return Object.assign({
    proveedor: 'Müller Holz AG',
    fecha: '2026-11-05',
    numero: '2026-0142',
    neto: 1000,
    mwst: 81,
    total: 1081,
    moneda: 'CHF',
    confianza: 0.93,
    nota: '',
    tiposMwst: [8.1],
    error: null,
    fechaRecepcion: '2026-11-22'
  }, extra || {});
}

function opcionesOk(extra) {
  return Object.assign({
    umbralConfianza: 0.7,
    tolerancia: 0.05,
    tiposPermitidos: [8.1, 2.6, 3.8],
    comprobarMes: true
  }, extra || {});
}

function motivosDe(factura, opciones, filas) {
  return evaluarRevision(factura, opciones || opcionesOk(), filas || []).motivos.join('\n');
}

describe('parseImporte', () => {
  it('entiende el apóstrofo suizo y el formato europeo', () => {
    assert.equal(parseImporte("1'234.50"), 1234.5);
    assert.equal(parseImporte('1\u2019234.50'), 1234.5);
    assert.equal(parseImporte('1.234,50'), 1234.5);
    assert.equal(parseImporte('1,234.50'), 1234.5);
    assert.equal(parseImporte('1234,50'), 1234.5);
    assert.equal(parseImporte('1234.50'), 1234.5);
    assert.equal(parseImporte("CHF 1'234.50"), 1234.5);
    assert.equal(parseImporte('1 234.50'), 1234.5);
    assert.equal(parseImporte('1 234,50'), 1234.5);
    assert.equal(parseImporte('1\u202F234.50'), 1234.5);
    assert.equal(parseImporte('EUR 10,00'), 10);
    assert.equal(parseImporte('€ 10,00'), 10);
    assert.equal(parseImporte('1.234.567,89'), 1234567.89);
    assert.equal(parseImporte('Fr. 81.00'), 81);
    assert.equal(parseImporte(1081), 1081);
    assert.equal(parseImporte('  81.00 '), 81);
    assert.equal(parseImporte('-10,50'), -10.5);
  });

  it('no se inventa un número si el texto no lo es', () => {
    assert.equal(parseImporte(''), null);
    assert.equal(parseImporte('   '), null);
    assert.equal(parseImporte('abc'), null);
    assert.equal(parseImporte(null), null);
    assert.equal(parseImporte(undefined), null);
    assert.equal(parseImporte(NaN), null);
  });

  it('no trata 8.1 como miles', () => {
    assert.equal(parseImporte('8.1'), 8.1);
    assert.equal(parseImporte('12.50'), 12.5);
    assert.equal(parseImporte('1.234'), 1234);
  });
});

describe('parsePorcentaje', () => {
  it('acepta coma, punto, símbolo y el formato 0.081', () => {
    assert.equal(parsePorcentaje('8,1 %'), 8.1);
    assert.equal(parsePorcentaje('8.1%'), 8.1);
    assert.equal(parsePorcentaje('2,6'), 2.6);
    assert.equal(parsePorcentaje(0.081), 8.1);
    assert.equal(parsePorcentaje(0), 0);
    assert.equal(parsePorcentaje(8.1), 8.1);
    assert.equal(parsePorcentaje(''), null);
  });
});

describe('fechas', () => {
  it('normaliza ISO y el formato día/mes/año', () => {
    assert.equal(normalizarFechaIso('2026-11-05'), '2026-11-05');
    assert.equal(normalizarFechaIso('05.11.2026'), '2026-11-05');
    assert.equal(normalizarFechaIso('05/11/2026'), '2026-11-05');
    assert.equal(normalizarFechaIso('20/11/2026'), '2026-11-20');
    assert.equal(normalizarFechaIso('5-11-26'), '2026-11-05');
    assert.equal(normalizarFechaIso('2026-11-05T00:00:00Z'), '2026-11-05');
  });

  it('si el día y el mes caben en los dos huecos, manda el orden europeo', () => {
    assert.equal(normalizarFechaIso('11/05/2026'), '2026-05-11');
  });

  it('rechaza fechas imposibles', () => {
    assert.equal(normalizarFechaIso('31.02.2026'), null);
    assert.equal(normalizarFechaIso('29.02.2026'), null);
    assert.equal(normalizarFechaIso('29.02.2024'), '2024-02-29');
    assert.equal(normalizarFechaIso('no es una fecha'), null);
  });
});

describe('normalizar proveedor y número', () => {
  it('iguala mayúsculas, espacios, acentos y la forma social', () => {
    assert.equal(normalizarProveedor('Müller Holz AG'), 'muller holz');
    assert.equal(normalizarProveedor('  muller   holz gmbh '), 'muller holz');
    assert.equal(normalizarProveedor('García Suministros S.A.'), 'garcia suministros');
    assert.equal(normalizarProveedor('Garcia Suministros SA'), 'garcia suministros');
    assert.equal(normalizarProveedor('Rossi Tessuti Sagl'), 'rossi tessuti');
    assert.equal(normalizarProveedor('rossi tessuti SA'), 'rossi tessuti');
    assert.equal(normalizarProveedor('Keller Druck GmbH & Co. KG'), 'keller druck');
    assert.equal(normalizarProveedor('Keller Druck'), 'keller druck');
    assert.equal(normalizarProveedor('Silva Café Lda'), 'silva cafe');
    assert.equal(normalizarProveedor('Menuiserie Sàrl'), 'menuiserie');
    assert.equal(normalizarProveedor('AG'), 'ag');
  });

  it('deja el número solo con letras y cifras', () => {
    assert.equal(normalizarNumeroFactura('2026-0142'), normalizarNumeroFactura('2026/0142'));
    assert.equal(normalizarNumeroFactura('2026-0142'), normalizarNumeroFactura('2026 0142'));
    assert.equal(normalizarNumeroFactura('FT-88'), normalizarNumeroFactura('ft 88'));
    assert.notEqual(normalizarNumeroFactura('FT-88'), normalizarNumeroFactura('FT-89'));
  });
});

describe('Regla: neto + MWST contra el total', () => {
  it('acepta una diferencia dentro de la tolerancia', () => {
    assert.equal(importesCuadran(100, 8.1, 108.14, 0.05), true);
    assert.equal(importesCuadran(100, 8.1, 108.16, 0.05), false);
    assert.equal(importesCuadran(0.1, 0.2, 0.3, 0.05), true);
    const dentro = evaluarRevision(facturaOk({ neto: 100, mwst: 8.1, total: 108.14, tiposMwst: [8.1] }), opcionesOk());
    assert.equal(dentro.revisar, false);
  });

  it('marca la fila y explica la diferencia cuando no cuadra', () => {
    const texto = motivosDe(facturaOk({ total: 999 }));
    assert.match(texto, /no cuadra con el total/);
    assert.match(texto, /1\.000,00/);
    assert.match(texto, /81,00/);
    assert.match(texto, /999,00/);
    assert.match(texto, /Diferencia: 82,00/);
  });

  it('avisa si falta algún importe y no puede comprobar', () => {
    const texto = motivosDe(facturaOk({ mwst: null }));
    assert.match(texto, /Faltan el neto, el MWST o el total/);
  });

  it('respeta una tolerancia más estricta', () => {
    const floja = evaluarRevision(facturaOk({ neto: 100, mwst: 8.1, total: 108.14 }), opcionesOk({ tolerancia: 0.05 }));
    const estricta = evaluarRevision(facturaOk({ neto: 100, mwst: 8.1, total: 108.14 }), opcionesOk({ tolerancia: 0.01 }));
    assert.equal(floja.revisar, false);
    assert.equal(estricta.revisar, true);
  });
});

describe('Regla: tipos de MWST', () => {
  it('acepta 8.1, 2.6 y 3.8', () => {
    assert.equal(evaluarRevision(facturaOk({ tiposMwst: [8.1] }), opcionesOk()).revisar, false);
    assert.equal(evaluarRevision(facturaOk({
      neto: 250, mwst: 6.5, total: 256.5, tiposMwst: [2.6]
    }), opcionesOk()).revisar, false);
    assert.equal(evaluarRevision(facturaOk({
      neto: 100, mwst: 3.8, total: 103.8, tiposMwst: [3.8]
    }), opcionesOk()).revisar, false);
  });

  it('marca un tipo que no está en la lista', () => {
    const texto = motivosDe(facturaOk({ tiposMwst: [7.7] }));
    assert.match(texto, /7,7 %/);
    assert.match(texto, /no está entre los permitidos/);
    assert.match(texto, /8,1 %/);
  });

  it('marca el 0 % para que una persona lo mire', () => {
    const texto = motivosDe(facturaOk({ neto: 100, mwst: 0, total: 100, tiposMwst: [0] }));
    assert.match(texto, /0 %/);
    assert.match(texto, /exención real o un fallo de lectura/);
    assert.doesNotMatch(texto, /no está entre los permitidos/);
  });

  it('marca cada tipo distinto y también si no hay ninguno', () => {
    const mixto = motivosDe(facturaOk({ tiposMwst: [8.1, 0, 7.7] }));
    assert.match(mixto, /0 %/);
    assert.match(mixto, /7,7 %/);
    assert.doesNotMatch(mixto, /El tipo de MWST 8,1 % no está/);
    const vacio = motivosDe(facturaOk({ tiposMwst: [] }));
    assert.match(vacio, /No se detectó ningún tipo de MWST/);
  });
});

describe('Regla: duplicados', () => {
  const ya = [{ proveedor: 'Müller Holz AG', numero: '2026-0142', total: 1081 }];

  it('detecta el mismo proveedor, número y total aunque cambien la forma social y los separadores', () => {
    const nueva = facturaOk({ proveedor: 'Muller Holz GmbH', numero: '2026/0142', total: '1.081,00' });
    const resultado = evaluarRevision(nueva, opcionesOk(), ya);
    assert.equal(resultado.revisar, true);
    assert.match(resultado.motivos.join('\n'), /Posible duplicado/);
    assert.ok(buscarDuplicado(nueva, ya, 0.05));
  });

  it('no marca un duplicado si el total o el número cambian, o si falta el número', () => {
    assert.equal(buscarDuplicado(facturaOk({ total: 1082 }), ya, 0.05), null);
    assert.equal(buscarDuplicado(facturaOk({ numero: '2026-0143' }), ya, 0.05), null);
    assert.equal(buscarDuplicado(facturaOk({ numero: '' }), [{ proveedor: 'Müller Holz AG', numero: '', total: 1081 }], 0.05), null);
    assert.equal(evaluarRevision(facturaOk(), opcionesOk(), []).revisar, false);
  });

  it('acepta unos céntimos de diferencia dentro de la tolerancia', () => {
    assert.ok(buscarDuplicado(facturaOk({ total: 1081.04 }), ya, 0.05));
    assert.equal(buscarDuplicado(facturaOk({ total: 1081.2 }), ya, 0.05), null);
  });
});

describe('Regla: posible corrección', () => {
  const ya = [{ proveedor: 'Müller Holz AG', numero: '2026-0142', total: 1081 }];

  it('marca una factura con el mismo proveedor y número pero otro total, y cita el total anterior', () => {
    const corregida = facturaOk({ neto: 1100, mwst: 89.1, total: 1189.1 });
    const resultado = evaluarRevision(corregida, opcionesOk(), ya);
    assert.equal(resultado.revisar, true);
    const texto = resultado.motivos.join('\n');
    assert.match(texto, /Posible corrección/);
    assert.match(texto, /1\.081,00/);
    assert.doesNotMatch(texto, /Posible duplicado/);
  });

  it('no la confunde con un duplicado ni con otra factura', () => {
    assert.equal(buscarPosibleCorreccion(facturaOk(), ya, 0.05), null);
    assert.equal(buscarPosibleCorreccion(facturaOk({ total: 1081.04 }), ya, 0.05), null);
    assert.equal(buscarPosibleCorreccion(facturaOk({ numero: '2026-0143', total: 1189.1 }), ya, 0.05), null);
    assert.equal(buscarPosibleCorreccion(facturaOk({ proveedor: 'Keller Druck AG', total: 1189.1 }), ya, 0.05), null);
    assert.equal(buscarPosibleCorreccion(facturaOk({ numero: '', total: 1189.1 }), [{ proveedor: 'Müller Holz AG', numero: '', total: 1081 }], 0.05), null);
  });

  it('se aplica justo fuera de la tolerancia', () => {
    assert.ok(buscarPosibleCorreccion(facturaOk({ total: 1081.06 }), ya, 0.05));
    assert.equal(buscarPosibleCorreccion(facturaOk({ total: 1081.05 }), ya, 0.05), null);
  });
});

describe('Regla: faltan fecha o proveedor', () => {
  it('lista cada dato que falta y no añade el aviso del mes si no hay fecha', () => {
    const sinProveedor = motivosDe(facturaOk({ proveedor: '  ' }));
    assert.match(sinProveedor, /Falta el nombre del proveedor/);
    assert.doesNotMatch(sinProveedor, /mismo mes/);

    const sinFecha = motivosDe(facturaOk({ fecha: '' }));
    assert.match(sinFecha, /Falta la fecha de la factura/);
    assert.doesNotMatch(sinFecha, /mismo mes/);
  });
});

describe('Regla: el mes de la factura y el de la recepción', () => {
  it('marca un mes distinto y lo explica en español', () => {
    const texto = motivosDe(facturaOk({ fecha: '2026-10-02', fechaRecepcion: '2026-11-22' }));
    assert.match(texto, /octubre de 2026/);
    assert.match(texto, /noviembre de 2026/);
    assert.match(texto, /no cae en el mismo mes/);
  });

  it('no marca si cae en el mismo mes o si la comprobación está apagada', () => {
    assert.equal(evaluarRevision(facturaOk(), opcionesOk()).revisar, false);
    const apagada = evaluarRevision(
      facturaOk({ fecha: '2026-10-02' }),
      opcionesOk({ comprobarMes: false })
    );
    assert.equal(apagada.revisar, false);
  });
});

describe('Regla: confianza y nota de duda', () => {
  it('marca por debajo del umbral y no marca justo en el umbral', () => {
    assert.match(motivosDe(facturaOk({ confianza: 0.69 })), /por debajo del umbral \(0\.70\)/);
    assert.equal(evaluarRevision(facturaOk({ confianza: 0.7 }), opcionesOk()).revisar, false);
    assert.match(motivosDe(facturaOk({ confianza: null })), /no indicó la confianza/);
  });

  it('marca si la nota dice que algo no está claro, en varios idiomas', () => {
    assert.equal(notaIndicaDuda(''), false);
    assert.equal(notaIndicaDuda('Todo se lee bien'), false);
    assert.equal(notaIndicaDuda('Sin duda el total es correcto'), false);
    assert.equal(notaIndicaDuda('El total está poco claro'), true);
    assert.equal(notaIndicaDuda('Der Betrag ist unklar'), true);
    assert.equal(notaIndicaDuda('importo non chiaro'), true);
    assert.equal(notaIndicaDuda('total unclear'), true);
    const texto = motivosDe(facturaOk({ nota: 'El total está poco claro', confianza: 0.95 }));
    assert.match(texto, /nota de duda/);
    assert.match(texto, /poco claro/);
  });
});

describe('Regla: moneda y fallo de lectura', () => {
  it('acepta CHF y EUR escritos de varias formas', () => {
    assert.equal(evaluarRevision(facturaOk({ moneda: 'Fr.' }), opcionesOk()).revisar, false);
    assert.equal(evaluarRevision(facturaOk({ moneda: '€' }), opcionesOk()).revisar, false);
    assert.equal(evaluarRevision(facturaOk({ moneda: 'eur' }), opcionesOk()).revisar, false);
  });

  it('marca una moneda distinta o ausente', () => {
    assert.match(motivosDe(facturaOk({ moneda: 'usd' })), /«USD» no es CHF ni EUR/);
    assert.match(motivosDe(facturaOk({ moneda: '' })), /No se detectó la moneda/);
  });

  it('si la lectura falla, guarda el motivo y no rellena avisos que no puede saber', () => {
    const texto = motivosDe(facturaOk({
      error: 'Gemini respondió 400. Unsupported mime type.',
      proveedor: null,
      fecha: null,
      neto: null,
      mwst: null,
      total: null,
      moneda: null,
      confianza: null,
      tiposMwst: [],
      nota: 'unclear'
    }));
    assert.match(texto, /No se pudo leer la factura: Gemini respondió 400/);
    assert.match(texto, /Falta el nombre del proveedor/);
    assert.match(texto, /Falta la fecha de la factura/);
    assert.doesNotMatch(texto, /confianza/);
    assert.doesNotMatch(texto, /cuadren/);
    assert.doesNotMatch(texto, /nota de duda/);
  });

  it('combina el fallo de lectura con una moneda que sí vino y no es válida', () => {
    const texto = motivosDe(facturaOk({ error: 'archivo dañado', moneda: 'USD' }));
    assert.match(texto, /No se pudo leer la factura/);
    assert.match(texto, /USD/);
  });
});

describe('todas las razones a la vez', () => {
  it('no se queda con la primera: lista cada regla que falla', () => {
    const resultado = evaluarRevision(facturaOk({
      fecha: '2026-10-02',
      neto: 100,
      mwst: 10,
      total: 200,
      tiposMwst: [7.7, 0],
      moneda: 'USD',
      confianza: 0.2,
      nota: 'unclear total'
    }), opcionesOk(), [
      { proveedor: 'Muller Holz GmbH', numero: '2026-0142', total: 200 }
    ]);
    const texto = resultado.motivos.join('\n');
    assert.equal(resultado.revisar, true);
    assert.match(texto, /no cuadra/);
    assert.match(texto, /0 %/);
    assert.match(texto, /7,7 %/);
    assert.match(texto, /por debajo del umbral/);
    assert.match(texto, /nota de duda/);
    assert.match(texto, /USD/);
    assert.match(texto, /no cae en el mismo mes/);
    assert.match(texto, /Posible duplicado/);
    assert.equal(resultado.motivos.length, 8);
  });
});

describe('adjuntos y nombres de archivo', () => {
  it('ignora imágenes diminutas y tipos que no son una factura', () => {
    assert.equal(decidirSiIgnorarAdjunto({ fileName: 'logo.png', mimeType: 'image/png', size: 8000 }).ignorar, true);
    assert.equal(decidirSiIgnorarAdjunto({ fileName: 'logo.png', mimeType: 'image/png', size: 8000 }).motivo, 'pequena');
    assert.equal(decidirSiIgnorarAdjunto({ fileName: 'firma.gif', mimeType: 'image/gif', size: 400000 }).motivo, 'tipo');
    const pdfPequeno = decidirSiIgnorarAdjunto({ fileName: 'factura.pdf', mimeType: 'application/pdf', size: 4000 });
    assert.equal(pdfPequeno.ignorar, false);
  });

  it('acepta JPG, PNG, WEBP, HEIC y PDF, también si el tipo MIME viene vacío', () => {
    const foto = decidirSiIgnorarAdjunto({ fileName: 'IMG_1234.jpg', mimeType: 'image/jpeg', size: 800000 });
    assert.equal(foto.ignorar, false);
    assert.equal(foto.extension, 'jpg');
    const heic = decidirSiIgnorarAdjunto({ fileName: 'factura.HEIC', mimeType: 'application/octet-stream', size: 900000 });
    assert.equal(heic.ignorar, false);
    assert.equal(heic.mime, 'image/heic');
    assert.equal(decidirSiIgnorarAdjunto({ fileName: 'scan.png', mimeType: 'image/png', size: 25000 }).ignorar, false);
    assert.equal(decidirSiIgnorarAdjunto({ fileName: 'scan.png', mimeType: 'image/png', size: 24999 }).ignorar, true);
  });

  it('normaliza la foto del móvil al tipo que Gemini acepta', () => {
    const casos = [
      [{ fileName: 'IMG_2201.JPG', mimeType: 'image/jpg', size: 1800000 }, 'image/jpeg', 'jpg'],
      [{ fileName: 'foto.jpeg', mimeType: 'image/pjpeg', size: 900000 }, 'image/jpeg', 'jpg'],
      [{ fileName: 'scan.PNG', mimeType: 'image/x-png', size: 400000 }, 'image/png', 'png'],
      [{ fileName: 'IMG_2201.HEIC', mimeType: 'application/octet-stream', size: 2400000 }, 'image/heic', 'heic'],
      [{ fileName: 'pagina.heif', mimeType: 'binary/octet-stream', size: 1500000 }, 'image/heif', 'heif'],
      [{ fileName: 'IMG_9.JPEG', mimeType: '', size: 700000 }, 'image/jpeg', 'jpg'],
      [{ fileName: 'secuencia.heic', mimeType: 'image/heic-sequence', size: 2000000 }, 'image/heic', 'heic'],
      [{ fileName: 'sin-extension', mimeType: 'application/heic', size: 2000000 }, 'image/heic', 'heic'],
      [{ fileName: '', mimeType: 'application/octet-stream; name="Foto factura.heic"', size: 2100000 }, 'image/heic', 'heic']
    ];
    casos.forEach(([adjunto, mime, extension]) => {
      const decision = decidirSiIgnorarAdjunto(adjunto);
      assert.equal(decision.ignorar, false, JSON.stringify(adjunto));
      assert.equal(decision.mime, mime, JSON.stringify(adjunto));
      assert.equal(decision.extension, extension, JSON.stringify(adjunto));
    });
  });

  it('sigue ignorando logos diminutos y un octet-stream sin extensión', () => {
    const logoHeic = decidirSiIgnorarAdjunto({ fileName: 'logo.heic', mimeType: 'image/heic', size: 12000 });
    assert.equal(logoHeic.ignorar, true);
    assert.equal(logoHeic.motivo, 'pequena');
    assert.equal(logoHeic.mime, 'image/heic');
    const ciego = decidirSiIgnorarAdjunto({ fileName: 'adjunto', mimeType: 'application/octet-stream', size: 800000 });
    assert.equal(ciego.ignorar, true);
    assert.equal(ciego.motivo, 'tipo');
    const enorme = decidirSiIgnorarAdjunto({ fileName: 'mesa.jpg', mimeType: 'image/jpeg', size: 8 * 1024 * 1024 });
    assert.equal(enorme.ignorar, false);
    assert.equal(enorme.demasiadoGrande, true);
    assert.equal(enorme.mime, 'image/jpeg');
  });

  it('no ignora un archivo grande: avisa para guardarlo sin enviarlo', () => {
    const grande = decidirSiIgnorarAdjunto(
      { fileName: 'largo.pdf', mimeType: 'application/pdf', size: 8 * 1024 * 1024 },
      { maxMb: 7 }
    );
    assert.equal(grande.ignorar, false);
    assert.equal(grande.demasiadoGrande, true);
  });

  it('compone el nombre YYYY-MM-DD_proveedor_numero.ext y la carpeta del mes', () => {
    assert.equal(nombreArchivo({
      fecha: '2026-11-05',
      proveedor: 'Müller Holz AG',
      numero: '2026/0142',
      extension: 'PDF'
    }), '2026-11-05_Muller_Holz_AG_2026_0142.pdf');
    assert.equal(nombreArchivo({ fecha: '', proveedor: '', numero: '', extension: 'jpg' }), 'sin-fecha_sin-proveedor_sin-numero.jpg');
    assert.equal(subcarpetaAnioMes('2026-11-05', '2026-12-01'), '2026-11');
    assert.equal(subcarpetaAnioMes('', '2026-12-01'), '2026-12');
  });
});

describe('configuración', () => {
  it('lee la pestaña Config de ejemplo y recupera los valores por defecto', () => {
    const config = parsearConfigPlana(filasConfigInicial());
    const defecto = configDefecto();
    assert.equal(config.umbralConfianza, defecto.umbralConfianza);
    assert.equal(config.tolerancia, defecto.tolerancia);
    assert.deepEqual(config.tiposPermitidos, defecto.tiposPermitidos);
    assert.equal(config.modeloGemini, 'gemini-3.8-flash');
    assert.equal(config.maxPorEjecucion, 5);
    assert.equal(config.maxPorDia, 60);
    assert.equal(config.avisarPorEmail, true);
    assert.equal(config.comprobarMes, true);
    assert.equal(config.umbralImagenBytes, 25000);
    assert.equal(config.maxMb, 7);
    assert.equal(config.pensamiento, 0);
    assert.equal(consultaIncluyeEtiqueta(config.consultaGmail, config.etiquetaProcesadas), true);
  });

  it('acepta los números escritos con coma y un sí con acento', () => {
    const config = parsearConfigPlana([
      ['Umbral de confianza', '0,8'],
      ['Tolerancia de importe', '0,02'],
      ['Tipos MWST permitidos', '8,1; 2,6; 3,8'],
      ['Avisar por correo', 'sí'],
      ['Comprobar el mes', 'NO'],
      ['Máximo por pasada', '4']
    ]);
    assert.equal(config.umbralConfianza, 0.8);
    assert.equal(config.tolerancia, 0.02);
    assert.deepEqual(config.tiposPermitidos, [8.1, 2.6, 3.8]);
    assert.deepEqual(
      parsearConfigPlana([['Tipos MWST permitidos', '8,1, 2,6, 3,8']]).tiposPermitidos,
      [8.1, 2.6, 3.8]
    );
    assert.equal(config.avisarPorEmail, true);
    assert.equal(config.comprobarMes, false);
    assert.equal(config.maxPorEjecucion, 4);
    assert.equal(config.modeloGemini, 'gemini-3.8-flash');
  });

  it('la columna Revisar es la M', () => {
    assert.equal(columnasFacturas()[12], 'Revisar');
    assert.equal(columnasFacturas()[13], 'Motivo');
  });
});

describe('cupo y reintentos', () => {
  it('no pasa del máximo diario y al día siguiente el contador vuelve a cero', () => {
    assert.deepEqual(cupoTrasConsumo({ fecha: '2026-11-22', usados: 58 }, 5, 60, '2026-11-22'), {
      fecha: '2026-11-22', usados: 60, consumir: 2
    });
    assert.deepEqual(cupoTrasConsumo({ fecha: '2026-11-21', usados: 60 }, 5, 60, '2026-11-22'), {
      fecha: '2026-11-22', usados: 5, consumir: 5
    });
    assert.equal(cupoTrasConsumo({ fecha: '2026-11-22', usados: 60 }, 5, 60, '2026-11-22').consumir, 0);
  });

  it('reintenta solo 429 y 5xx, con esperas que crecen y tienen tope', () => {
    assert.equal(decidirReintento(429), true);
    assert.equal(decidirReintento(500), true);
    assert.equal(decidirReintento(503), true);
    assert.equal(decidirReintento(400), false);
    assert.equal(decidirReintento(404), false);
    assert.equal(decidirReintento(200), false);
    assert.equal(esperaReintentoMs(1, 2000), 2000);
    assert.equal(esperaReintentoMs(2, 2000), 4000);
    assert.equal(esperaReintentoMs(3, 2000), 8000);
    assert.equal(esperaReintentoMs(10, 2000), 30000);
  });

  it('quita la clave si un mensaje de error la repite', () => {
    assert.equal(ocultarSecreto('fallo AIzaClaveSecreta otra vez AIzaClaveSecreta', 'AIzaClaveSecreta'), 'fallo *** otra vez ***');
  });
});

describe('respuesta de Gemini', () => {
  const facturaMueller = {
    proveedor: 'Müller Holz AG',
    fecha: '05.11.2026',
    numero_factura: '2026-0142',
    lineas_mwst: [{ tipo_mwst: 8.1, importe_neto: 1000, importe_mwst: 81 }],
    importe_neto: 1000,
    importe_mwst: 81,
    total: 1081,
    moneda: 'CHF',
    idioma: 'de',
    confianza: 0.92,
    nota: ''
  };

  it('pide un JSON con el esquema y manda el archivo en base64', () => {
    const esquema = construirEsquemaRespuesta();
    ['proveedor', 'fecha', 'numero_factura', 'lineas_mwst', 'importe_neto', 'importe_mwst', 'total', 'moneda', 'idioma', 'confianza', 'nota']
      .forEach((campo) => {
        assert.ok(esquema.properties[campo], campo);
        assert.ok(esquema.required.includes(campo), campo);
      });
    assert.equal(esquema.properties.lineas_mwst.items.properties.tipo_mwst.type, 'NUMBER');
    const cuerpo = construirCuerpoGemini('QUJD', 'application/pdf', { pensamiento: 0 });
    assert.equal(cuerpo.contents[0].parts[1].inlineData.data, 'QUJD');
    assert.equal(cuerpo.contents[0].parts[1].inlineData.mimeType, 'application/pdf');
    assert.equal(cuerpo.contents[0].parts.length, 2);
    assert.equal(cuerpo.generationConfig.responseMimeType, 'application/json');
    assert.equal(cuerpo.generationConfig.thinkingConfig.thinkingBudget, 0);
    assert.equal(JSON.stringify(cuerpo).includes('GEMINI_API_KEY'), false);
    const prompt = promptExtraccion();
    assert.match(prompt, /MWST/);
    assert.match(prompt, /1'234\.50/);
    assert.match(prompt, /8\.1/);
    assert.match(prompt, /No inventes/);
    assert.match(prompt, /torcida/);
    assert.match(prompt, /sombra/);
    assert.match(prompt, /HEIC/);
    assert.match(prompt, /por debajo de 0\.5/);
    assert.match(prompt, /no se lee/);
  });

  it('manda una foto en una sola parte inlineData y con el tipo canónico', () => {
    [
      ['image/jpg', 'image/jpeg'],
      ['image/jpeg', 'image/jpeg'],
      ['image/png', 'image/png'],
      ['image/heic', 'image/heic'],
      ['image/heif', 'image/heif'],
      ['IMAGE/PNG; name="factura.png"', 'image/png'],
      ['image/heic-sequence', 'image/heic']
    ].forEach(([entrada, esperado]) => {
      const cuerpo = construirCuerpoGemini('QUJD', entrada, { pensamiento: 0 });
      const partes = cuerpo.contents[0].parts;
      assert.equal(partes.length, 2, entrada);
      assert.equal(partes.filter((parte) => parte.inlineData).length, 1, entrada);
      assert.equal(partes[1].inlineData.mimeType, esperado, entrada);
      assert.equal(partes[1].inlineData.data, 'QUJD');
      assert.equal(Object.prototype.hasOwnProperty.call(partes[1], 'inline_data'), false);
    });
    const porNombre = construirCuerpoGemini('QUJD', 'application/octet-stream', { nombreArchivo: 'IMG_2201.HEIC' });
    assert.equal(porNombre.contents[0].parts[1].inlineData.mimeType, 'image/heic');
    assert.equal(porNombre.contents.length, 1);
  });

  it('una foto ilegible pide confianza baja y eso marca Revisar, sin otra llamada', () => {
    const marcada = evaluarRevision(facturaOk({ confianza: 0.4, nota: 'no se lee el total' }), opcionesOk());
    assert.equal(marcada.revisar, true);
    assert.match(marcada.motivos.join('\n'), /por debajo del umbral/);
    assert.match(marcada.motivos.join('\n'), /nota de duda/);
  });

  it('convierte una respuesta correcta en una fila que no hay que revisar', () => {
    const cuerpo = {
      candidates: [{ content: { parts: [{ text: JSON.stringify(facturaMueller) }] } }]
    };
    const extraccion = interpretarRespuestaGemini(cuerpo);
    assert.equal(extraccion.error, null);
    assert.equal(extraccion.fecha, '2026-11-05');
    assert.equal(extraccion.moneda, 'CHF');
    assert.deepEqual(extraccion.tiposMwst, [8.1]);
    const fila = prepararFila(extraccion, { fechaRecepcion: '2026-11-22', extension: 'pdf' }, configDefecto(), []);
    assert.equal(fila.revisar, false);
    assert.deepEqual(fila.motivos, []);
    assert.equal(fila.nombreArchivo, '2026-11-05_Muller_Holz_AG_2026-0142.pdf');
    assert.equal(fila.subcarpeta, '2026-11');
    assert.equal(fila.idioma, 'de');
    assert.match(fila.textoTipoMwst, /8,1 %/);
  });

  it('suma las líneas si el modelo no manda los totales y entiende importes escritos como texto', () => {
    const json = {
      proveedor: 'Silva Café Lda',
      fecha: '20/11/2026',
      numero_factura: 'PT-19',
      lineas_mwst: [
        { tipo_mwst: '8,1', importe_neto: '100,00', importe_mwst: '8,10' },
        { tipo_mwst: 2.6, importe_neto: 50, importe_mwst: 1.3 }
      ],
      moneda: 'fr.',
      idioma: 'pt',
      confianza: '0,91',
      nota: ''
    };
    const envuelto = 'Resultado:\n```json\n' + JSON.stringify(json) + '\n```\nfin';
    const extraccion = interpretarRespuestaGemini({
      candidates: [{ content: { parts: [{ text: envuelto }] } }]
    });
    assert.equal(extraccion.neto, 150);
    assert.equal(extraccion.mwst, 9.4);
    assert.equal(extraccion.total, 159.4);
    assert.equal(extraccion.moneda, 'CHF');
    assert.equal(extraccion.fecha, '2026-11-20');
    assert.deepEqual(extraccion.tiposMwst, [8.1, 2.6]);
    assert.equal(extraccion.confianza, 0.91);
    const fila = prepararFila(extraccion, { fechaRecepcion: '2026-11-22', extension: 'pdf' }, configDefecto(), []);
    assert.equal(fila.revisar, false);
  });

  it('de una respuesta mala saca varias razones de revisión', () => {
    const json = {
      proveedor: 'Keller Druck GmbH',
      fecha: '2026-10-21',
      numero_factura: 'KD-500',
      lineas_mwst: [{ tipo_mwst: 8.1, importe_neto: 500, importe_mwst: 40.5 }],
      importe_neto: 500,
      importe_mwst: 40.5,
      total: 999,
      moneda: 'CHF',
      idioma: 'de',
      confianza: 0.42,
      nota: 'El total está poco claro'
    };
    const extraccion = interpretarRespuestaGemini({
      candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] } }]
    });
    const fila = prepararFila(extraccion, { fechaRecepcion: '2026-11-22', extension: 'pdf' }, configDefecto(), [
      { proveedor: 'Keller Druck AG', numero: 'KD-500', total: 999 }
    ]);
    assert.equal(fila.revisar, true);
    const texto = fila.motivos.join('\n');
    assert.match(texto, /no cuadra/);
    assert.match(texto, /por debajo del umbral/);
    assert.match(texto, /nota de duda/);
    assert.match(texto, /octubre de 2026/);
    assert.match(texto, /Posible duplicado/);
    assert.match(textoAviso([fila]), /Keller Druck GmbH/);
    assert.match(textoAviso([fila]), /Facturas para revisar|factura marcada para revisar|Hay 1 factura/);
  });

  it('traduce un bloqueo o un error de la API a un motivo, sin llamar a la red', () => {
    const bloqueo = interpretarRespuestaGemini({ promptFeedback: { blockReason: 'OTHER' } });
    assert.match(bloqueo.error, /OTHER/);
    const fallo = interpretarRespuestaGemini({ error: { message: 'Resource exhausted' } });
    assert.match(fallo.error, /Resource exhausted/);
    const fila = prepararFila(fallo, { fechaRecepcion: '2026-11-22', extension: 'jpg' }, configDefecto(), []);
    assert.equal(fila.revisar, true);
    assert.match(fila.motivos[0], /No se pudo leer la factura/);
    assert.match(fila.nombreArchivo, /sin-proveedor_sin-numero\.jpg$/);
  });
});

describe('el proyecto no guarda secretos', () => {
  it('no hay una clave de API pegada en el código', () => {
    const raiz = path.join(__dirname, '..', 'src');
    const textos = fs.readdirSync(raiz).map((nombre) => fs.readFileSync(path.join(raiz, nombre), 'utf8')).join('\n');
    assert.equal(/AIza[0-9A-Za-z_-]{20,}/.test(textos), false);
    assert.equal(textos.includes('GEMINI_API_KEY'), true);
    assert.equal(textos.includes("getProperty('GEMINI_API_KEY')"), true);
  });
});

describe('cupo diario de Gemini', () => {
  const { esCupoDiarioAgotado, pausaCupoActiva } = logica;
  it('reconoce el 429 de cupo diario', () => {
    const t = '{"error":{"code":429,"message":"You exceeded your current quota... Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20","details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}}';
    assert.equal(esCupoDiarioAgotado(429, t), true);
  });
  it('no para por un límite por minuto', () => {
    assert.equal(esCupoDiarioAgotado(429, 'Quota exceeded quotaId GenerateRequestsPerMinutePerProjectPerModel-FreeTier'), false);
  });
  it('no confunde un 429 sin cupo ni otros códigos', () => {
    assert.equal(esCupoDiarioAgotado(429, 'Resource exhausted, try later'), false);
    assert.equal(esCupoDiarioAgotado(503, 'quota'), false);
  });
  it('la pausa dura solo el mismo día de California', () => {
    assert.equal(pausaCupoActiva('2026-11-22', '2026-11-22'), true);
    assert.equal(pausaCupoActiva('2026-11-22', '2026-11-23'), false);
    assert.equal(pausaCupoActiva(null, '2026-11-23'), false);
  });
});

describe('respuestas en hilos ya procesados', () => {
  const { primerMensajeNuevoEnHilo, etiquetaParaBusqueda } = logica;
  it('empieza justo después del último mensaje que ya tiene fila', () => {
    assert.equal(primerMensajeNuevoEnHilo(['a', 'b', 'c'], { a: true }), 1);
    assert.equal(primerMensajeNuevoEnHilo(['a', 'b', 'c', 'd'], { a: true, c: true }), 3);
  });
  it('no hace nada si no hay mensajes nuevos', () => {
    assert.equal(primerMensajeNuevoEnHilo(['a', 'b'], { a: true, b: true }), -1);
  });
  it('no relee hilos sin ninguna fila (por ejemplo, filas borradas)', () => {
    assert.equal(primerMensajeNuevoEnHilo(['a', 'b'], {}), -1);
  });
  it('convierte la etiqueta al formato de búsqueda', () => {
    assert.equal(etiquetaParaBusqueda('facturas-procesadas'), 'facturas-procesadas');
    assert.equal(etiquetaParaBusqueda('Facturas hechas'), 'Facturas-hechas');
  });
});

describe('errores de configuración de Gemini', () => {
  const { esErrorDeConfiguracion } = logica;
  it('404, 401 y 403 son de configuración, no de la factura', () => {
    assert.equal(esErrorDeConfiguracion(404, 'models/gemini-2.5-flash is no longer available'), true);
    assert.equal(esErrorDeConfiguracion(401, ''), true);
    assert.equal(esErrorDeConfiguracion(403, 'PERMISSION_DENIED'), true);
  });
  it('una clave no válida también', () => {
    assert.equal(esErrorDeConfiguracion(400, 'API key not valid. Please pass a valid API key.'), true);
  });
  it('un 400 por la factura no lo es', () => {
    assert.equal(esErrorDeConfiguracion(400, 'Unable to process input image'), false);
    assert.equal(esErrorDeConfiguracion(503, ''), false);
  });
});
