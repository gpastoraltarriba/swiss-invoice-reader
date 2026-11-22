'use strict';

// Genera los PDF ficticios de samples/. No hace falta ninguna librería.
// Ejecuta: node scripts/generar-muestras.js

const fs = require('fs');
const path = require('path');

function aWinAnsi(texto) {
  const bytes = [];
  for (const ch of texto) {
    const c = ch.codePointAt(0);
    if (c <= 0x7f || (c >= 0xa0 && c <= 0xff)) bytes.push(c);
    else if (ch === '€') bytes.push(0x80);
    else if (ch === '‘' || ch === '’') bytes.push(0x92);
    else if (ch === '–' || ch === '—') bytes.push(0x96);
    else bytes.push(0x3f);
  }
  return Buffer.from(bytes);
}

function escaparPdf(buf) {
  const out = [];
  for (const b of buf) {
    if (b === 0x5c || b === 0x28 || b === 0x29) out.push(0x5c);
    out.push(b);
  }
  return Buffer.from(out);
}

function lineaPdf(texto, x, y, tam) {
  return Buffer.concat([
    Buffer.from(`BT /F1 ${tam} Tf ${x} ${y} Td (`, 'ascii'),
    escaparPdf(aWinAnsi(texto)),
    Buffer.from(') Tj ET\n', 'ascii')
  ]);
}

function construirPdf(lineas) {
  const trozos = [];
  let y = 800;
  trozos.push(lineaPdf('FACTURA FICTICIA  ·  NO PAGAR  ·  DOCUMENTO DE PRUEBA', 48, y, 11));
  y -= 22;
  lineas.forEach((linea) => {
    const tam = linea.tam || 11;
    trozos.push(lineaPdf(linea.texto == null ? String(linea) : linea.texto, 48, y, tam));
    y -= linea.salto || 16;
  });
  const stream = Buffer.concat(trozos);
  const objetos = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'ascii'),
    Buffer.from('<< /Type /Pages /Count 1 /Kids [3 0 R] >>', 'ascii'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', 'ascii'),
    Buffer.concat([
      Buffer.from(`<< /Length ${stream.length} >>\nstream\n`, 'ascii'),
      stream,
      Buffer.from('\nendstream', 'ascii')
    ]),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>', 'ascii')
  ];

  const partes = [Buffer.from('%PDF-1.4\n', 'ascii')];
  const offsets = [0];
  objetos.forEach((obj, i) => {
    offsets.push(partes.reduce((n, b) => n + b.length, 0));
    partes.push(Buffer.from(`${i + 1} 0 obj\n`, 'ascii'));
    partes.push(obj);
    partes.push(Buffer.from('\nendobj\n', 'ascii'));
  });
  const xrefPos = partes.reduce((n, b) => n + b.length, 0);
  let xref = `xref\n0 ${objetos.length + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i <= objetos.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  partes.push(Buffer.from(xref, 'ascii'));
  return Buffer.concat(partes);
}

const facturas = [
  {
    archivo: 'factura-de-mueller-holz.pdf',
    lineas: [
      'FIKTIVE RECHNUNG — NICHT ZUR ZAHLUNG',
      '',
      'Müller Holz AG',
      'Bahnhofstrasse 12',
      '8001 Zürich',
      'Schweiz',
      '',
      'Rechnung Nr. 2026-0142',
      'Datum: 05.11.2026',
      '',
      'Pos  Beschreibung                     Betrag',
      '1    Eichenbretter, 20 m2           CHF 1\'000.00',
      '',
      'Nettobetrag                        CHF 1\'000.00',
      'MWST 8.1%                          CHF    81.00',
      'Total                              CHF 1\'081.00',
      '',
      'Zahlbar innert 30 Tagen.',
      'IBAN inventado: CH00 0000 0000 0000 0000 0',
      '',
      'Esta factura es inventada para probar el programa.',
      'No existe la empresa y no hay que pagarla.'
    ]
  },
  {
    archivo: 'factura-it-rossi-tessuti.pdf',
    lineas: [
      'FATTURA FITTIZIA — NON PAGARE',
      '',
      'Rossi Tessuti Sagl',
      'Via Nassa 4',
      '6900 Lugano',
      'Svizzera',
      '',
      'Fattura n. FT-88',
      'Data: 10.11.2026',
      '',
      'Tessuto di lino, 25 m             CHF 250.00',
      '',
      'Imponibile                        CHF 250.00',
      'IVA 2.6%                          CHF   6.50',
      'Totale                            CHF 256.50',
      '',
      'Pagamento a 30 giorni.',
      'IBAN inventato: CH00 0000 0000 0000 0000 0',
      '',
      'Documento inventato. L\'azienda non esiste.'
    ]
  },
  {
    archivo: 'factura-es-garcia-suministros.pdf',
    lineas: [
      'FACTURA FICTICIA — NO PAGAR',
      '',
      'García Suministros SA',
      'Marktgasse 8',
      '3011 Berna',
      'Suiza',
      '',
      'Factura nº F-2026-77',
      'Fecha: 18.11.2026',
      '',
      'Material de oficina               CHF 450.00',
      '',
      'Base imponible                    CHF 450.00',
      'IVA 8.1%                          CHF  36.45',
      'Total                             CHF 486.45',
      '',
      'Vencimiento: 30 días.',
      'IBAN inventado: CH00 0000 0000 0000 0000 0',
      '',
      'Documento inventado. No pagues esta factura.'
    ]
  },
  {
    archivo: 'factura-pt-silva-cafe.pdf',
    lineas: [
      'FATURA FICTÍCIA — NÃO PAGAR',
      '',
      'Silva Café Lda',
      'Rue du Rhône 40',
      '1204 Genève',
      'Suíça',
      '',
      'Fatura nº PT-19',
      'Data: 20.11.2026',
      '',
      'Café em grão (IVA 8.1%)           CHF 100.00',
      'Leite (IVA 2.6%)                  CHF  50.00',
      '',
      'Líquido                           CHF 150.00',
      'IVA 8.1%                          CHF   8.10',
      'IVA 2.6%                          CHF   1.30',
      'Total                             CHF 159.40',
      '',
      'Pagamento a 30 dias.',
      'IBAN inventado: CH00 0000 0000 0000 0000 0',
      '',
      'Documento inventado. A empresa não existe.'
    ]
  },
  {
    archivo: 'factura-de-keller-error.pdf',
    lineas: [
      '*** ERROR DELIBERADO EN EL TOTAL ***',
      'FIKTIV — DER TOTAL IST ABSICHTLICH FALSCH',
      '',
      'Keller Druck GmbH',
      'Industriestrasse 9',
      '8400 Winterthur',
      'Schweiz',
      '',
      'Rechnung Nr. KD-500',
      'Datum: 21.11.2026',
      '',
      'Drucksachen                       CHF 500.00',
      '',
      'Netto                             CHF 500.00',
      'MWST 8.1%                         CHF  40.50',
      'Total                             CHF 999.00',
      '',
      'El total correcto sería 540.50.',
      'El 999.00 está mal a propósito',
      'para probar la columna Revisar.',
      '',
      'No pagues esta factura: es inventada.'
    ]
  }
];

const destino = path.join(__dirname, '..', 'samples');
fs.mkdirSync(destino, { recursive: true });

facturas.forEach((factura) => {
  const pdf = construirPdf(factura.lineas);
  const ruta = path.join(destino, factura.archivo);
  fs.writeFileSync(ruta, pdf);
  const texto = pdf.toString('latin1');
  if (!texto.startsWith('%PDF-1.4')) {
    throw new Error('PDF inválido: ' + factura.archivo);
  }
  const planoPdf = texto.replace(/\\([()\\])/g, '$1');
  factura.lineas.forEach((linea) => {
    const plano = typeof linea === 'string' ? linea : linea.texto;
    const esperado = aWinAnsi(plano).toString('latin1');
    if (plano && !planoPdf.includes(esperado)) {
      throw new Error('No encuentro «' + plano + '» en ' + factura.archivo);
    }
  });
  console.log('Escrito ' + ruta);
});
