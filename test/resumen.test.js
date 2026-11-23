'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/Logica.gs');

const filas = [
  { fechaRecepcion: new Date(2026, 10, 22, 21, 34), proveedor: 'Keller Druck GmbH', fecha: new Date(2026, 10, 21, 12), numero: 'KD-500',
    neto: 500, textoTipoMwst: '8,1 % (neto 500,00, MWST 40,50)', mwst: 40.5, total: 999, moneda: 'CHF',
    url: 'https://drive/keller', revisar: true, motivo: 'El neto (500,00) más el MWST (40,50) no cuadra con el total (999,00).\nOtra cosa' },
  { fechaRecepcion: new Date(2026, 10, 23, 14, 57), proveedor: 'Bäckerei Huber AG', fecha: new Date(2026, 10, 23, 12), numero: '4711',
    neto: 8.42, textoTipoMwst: '8,1 % (neto 8,42, MWST 0,68)', mwst: 0.68, total: 9.1, moneda: 'CHF', url: '', revisar: false, motivo: '' },
  { fechaRecepcion: new Date(2026, 10, 22, 21, 33), proveedor: 'Müller Holz AG', fecha: new Date(2026, 10, 5, 12), numero: '2026-0142',
    neto: 1000, textoTipoMwst: '8,1 % (neto 1.000,00, MWST 81,00)', mwst: 81, total: 1081, moneda: 'CHF', url: '', revisar: false, motivo: '' },
  { fechaRecepcion: new Date(2026, 10, 22, 11, 59), proveedor: '', fecha: '', numero: '', neto: null, textoTipoMwst: '', mwst: null,
    total: null, moneda: '', url: '', revisar: true, motivo: 'No se pudo leer la factura' },
  { fechaRecepcion: new Date(2026, 9, 30, 10), proveedor: 'Octubre SA', fecha: new Date(2026, 9, 29, 12), numero: '1',
    neto: 100, textoTipoMwst: '2,6 %', mwst: 2.6, total: 102.6, moneda: 'CHF', url: '', revisar: false, motivo: '' }
];

describe('resumen mensual', () => {
  it('mes anterior y nombre del mes', () => {
    assert.equal(L.mesAnterior(new Date(2026, 11, 1, 7)), '2026-11');
    assert.equal(L.mesAnterior(new Date(2027, 0, 1, 7)), '2026-12');
    assert.equal(L.nombreMes('2026-11'), 'noviembre de 2026');
    assert.equal(L.claveMesValida('2026-11'), true);
    assert.equal(L.claveMesValida('2026-13'), false);
  });

  it('desglosa el texto de MWST de la hoja', () => {
    assert.deepEqual(L.desglosarTipoMwst('8,1 % (neto 1.000,00, MWST 81,00); 2,6 % (neto 10,00, MWST 0,26)'),
      [{ tipo: 8.1, neto: 1000, mwst: 81 }, { tipo: 2.6, neto: 10, mwst: 0.26 }]);
    assert.deepEqual(L.desglosarTipoMwst('2,6 %', 100, 2.6), [{ tipo: 2.6, neto: 100, mwst: 2.6 }]);
    assert.deepEqual(L.desglosarTipoMwst('', 1, 1), []);
  });

  it('suma solo el mes pedido, por moneda, tipo y proveedor', () => {
    const r = L.construirResumenMes(filas, '2026-11');
    assert.equal(r.facturas, 4);
    assert.equal(r.leidas, 3);
    assert.deepEqual(r.porMoneda, [{ moneda: 'CHF', facturas: 3, neto: 1508.42, mwst: 122.18, total: 2089.1 }]);
    assert.deepEqual(r.porTipo, [{ moneda: 'CHF', tipo: 8.1, neto: 1508.42, mwst: 122.18 }]);
    assert.equal(r.porProveedor[0].proveedor, 'Müller Holz AG');
    assert.equal(r.paraRevisar.length, 2);
    assert.equal(r.paraRevisar[0].motivo.indexOf('\n'), -1);
    assert.equal(r.filas[0].proveedor, 'Müller Holz AG');
  });

  it('el CSV usa ; fechas suizas y punto decimal', () => {
    const csv = L.csvResumen(L.construirResumenMes(filas, '2026-11'));
    const lineas = csv.replace('﻿', '').trim().split('\r\n');
    assert.equal(lineas.length, 5);
    assert.ok(lineas[0].startsWith('Fecha;Proveedor;Nº factura'));
    assert.ok(lineas.some((l) => l.startsWith('05.11.2026;Müller Holz AG;2026-0142;1000.00;')));
    assert.ok(lineas.some((l) => l.includes(';4711;8.42;')));
  });

  it('el correo da totales, MWST y pendientes', () => {
    const r = L.construirResumenMes(filas, '2026-11');
    const texto = L.textoCorreoResumen(r, { carpeta: 'https://drive/2026-11' });
    assert.ok(texto.includes('Total CHF: 2.089,10'));
    assert.ok(texto.includes('8,1 %: neto 1.508,42 CHF, MWST 122,18 CHF'));
    assert.ok(texto.includes('Pendientes de revisar (2)'));
    assert.equal(L.asuntoResumen(r), 'Resumen de facturas de noviembre de 2026 (4 facturas)');
    const vacio = L.construirResumenMes([], '2026-12');
    assert.ok(L.textoCorreoResumen(vacio).includes('no ha llegado ninguna factura'));
  });
});
