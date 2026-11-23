'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/Logica.gs');

describe('bexio', () => {
  it('saca el id de Drive de la URL del archivo', () => {
    assert.equal(L.idDriveDeUrl('https://drive.google.com/file/d/1AbC_dEf-1234567890/view?usp=drivesdk'), '1AbC_dEf-1234567890');
    assert.equal(L.idDriveDeUrl('https://drive.google.com/open?id=1AbC_dEf-1234567890'), '1AbC_dEf-1234567890');
    assert.equal(L.idDriveDeUrl(''), '');
  });

  it('recuerda en la descripción qué archivos ya están en bexio', () => {
    assert.equal(L.idBexioDeDescripcion(''), '');
    assert.equal(L.idBexioDeDescripcion('bexio:42'), '42');
    assert.equal(L.marcarDescripcionBexio('', '42'), 'bexio:42');
    assert.equal(L.marcarDescripcionBexio('Factura de mayo', '7'), 'Factura de mayo bexio:7');
    assert.equal(L.idBexioDeDescripcion('Factura de mayo bexio:7'), '7');
  });

  it('explica los errores habituales de bexio', () => {
    assert.ok(L.mensajeErrorBexio(401, '{"message":"Unauthorized"}').includes('caducado'));
    assert.ok(L.mensajeErrorBexio(403, '').includes('«file»'));
    assert.ok(L.mensajeErrorBexio(500, 'boom').startsWith('bexio respondió 500: boom'));
  });

  it('«Enviar a bexio» viene en NO por defecto', () => {
    assert.equal(L.configDefecto().enviarABexio, false);
    assert.equal(L.parsearConfigPlana([['Enviar a bexio', 'SI']]).enviarABexio, true);
  });
});
