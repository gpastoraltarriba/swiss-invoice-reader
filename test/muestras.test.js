'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { decidirSiIgnorarAdjunto } = require('../src/Logica.gs');

const dir = path.join(__dirname, '..', 'samples');

function leer(nombre) {
  const buf = fs.readFileSync(path.join(dir, nombre));
  assert.equal(buf.subarray(0, 8).toString('ascii'), '%PDF-1.4');
  return buf.toString('latin1');
}

describe('facturas de prueba', () => {
  it('incluye un ejemplo en alemán, italiano, español y portugués, y uno con el total mal', () => {
    const mueller = leer('factura-de-mueller-holz.pdf');
    assert.match(mueller, /2026-0142/);
    assert.match(mueller, /8\.1%/);
    assert.match(mueller, /FIKTIVE RECHNUNG/);
    assert.match(mueller, /NO PAGAR/);

    const rossi = leer('factura-it-rossi-tessuti.pdf');
    assert.match(rossi, /FT-88/);
    assert.match(rossi, /2\.6%/);
    assert.match(rossi, /FATTURA FITTIZIA/);

    const garcia = leer('factura-es-garcia-suministros.pdf');
    assert.match(garcia, /F-2026-77/);
    assert.match(garcia, /8\.1%/);
    assert.match(garcia, /FICTICIA/);

    const silva = leer('factura-pt-silva-cafe.pdf');
    assert.match(silva, /PT-19/);
    assert.match(silva, /8\.1%/);
    assert.match(silva, /2\.6%/);
    assert.match(silva, /159\.40/);

    const keller = leer('factura-de-keller-error.pdf');
    assert.match(keller, /KD-500/);
    assert.match(keller, /999\.00/);
    assert.match(keller, /ERROR DELIBERADO/);
    assert.match(keller, /540\.50/);
  });

  it('la foto de García es un JPEG aceptable para el filtro', () => {
    const buf = fs.readFileSync(path.join(dir, 'factura-es-garcia-foto.jpg'));
    assert.equal(buf[0], 0xff);
    assert.equal(buf[1], 0xd8);
    assert.equal(buf[2], 0xff);
    assert.ok(buf.length > 25000);
    assert.ok(buf.length < 7 * 1024 * 1024);
    const decision = decidirSiIgnorarAdjunto({
      fileName: 'factura-es-garcia-foto.jpg',
      mimeType: 'application/octet-stream',
      size: buf.length
    });
    assert.equal(decision.ignorar, false);
    assert.equal(decision.demasiadoGrande, false);
    assert.equal(decision.mime, 'image/jpeg');
    assert.equal(decision.extension, 'jpg');
  });
});
