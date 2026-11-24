'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/Logica.gs');

describe('vencimientos', () => {
  it('suma días y cuenta días entre fechas, también entre meses y años', () => {
    assert.equal(L.sumarDias('2026-11-20', 30), '2026-12-20');
    assert.equal(L.sumarDias('2026-12-15', 30), '2027-01-14');
    assert.equal(L.diasEntre('2026-11-24', '2026-11-27'), 3);
    assert.equal(L.diasEntre('2026-11-24', '2026-11-20'), -4);
    assert.equal(L.diasEntre('2026-03-28', '2026-03-30'), 2); // cambio de hora
    assert.equal(L.diasEntre(new Date(2026, 10, 24, 12), '2026-11-25'), 1);
    assert.equal(L.diasEntre('', '2026-11-25'), null);
  });

  it('usa la fecha de vencimiento si la hay y si no la fecha + el plazo', () => {
    assert.equal(L.calcularVencimiento('2026-11-05', '2026-12-05', null), '2026-12-05');
    assert.equal(L.calcularVencimiento('2026-11-05', null, 30), '2026-12-05');
    assert.equal(L.calcularVencimiento('2026-11-05', '05.12.2026', null), '2026-12-05');
    assert.equal(L.calcularVencimiento('2026-11-05', null, '10'), '2026-11-15');
    assert.equal(L.calcularVencimiento('2026-11-05', null, null), null);
    assert.equal(L.calcularVencimiento(null, null, 30), null);
  });

  it('descarta vencimientos imposibles', () => {
    assert.equal(L.calcularVencimiento('2026-11-05', '2026-10-01', null), null);
    assert.equal(L.calcularVencimiento('2026-11-05', '2028-01-01', null), null);
    assert.equal(L.calcularVencimiento('2026-11-05', null, -5), null);
    assert.equal(L.calcularVencimiento('2026-11-05', null, 900), null);
  });

  it('lee el vencimiento y si está pagada de la respuesta de Gemini', () => {
    const e = L.normalizarExtraccion({
      proveedor: 'Müller Holz AG', fecha: '2026-11-05', numero_factura: '2026-0142', lineas_mwst: [],
      importe_neto: 1000, importe_mwst: 81, total: 1081, moneda: 'CHF',
      fecha_vencimiento: null, plazo_dias: 30, pagada: false,
      idioma: 'de', confianza: 0.95, nota: ''
    });
    assert.equal(e.vencimiento, '2026-12-05');
    assert.equal(e.pagada, false);
    const ticket = L.normalizarExtraccion({ fecha: '2026-11-23', total: 9.1, pagada: true });
    assert.equal(ticket.pagada, true);
    assert.equal(ticket.vencimiento, null);
    assert.equal(L.extraccionVacia('x').vencimiento, null);
  });

  it('pide a Gemini los campos nuevos', () => {
    const esquema = L.construirEsquemaRespuesta();
    for (const campo of ['fecha_vencimiento', 'plazo_dias', 'pagada']) {
      assert.ok(esquema.properties[campo], campo);
      assert.ok(esquema.required.includes(campo), campo);
      assert.ok(esquema.propertyOrdering.includes(campo), campo);
    }
    assert.equal(esquema.properties.pagada.type, 'BOOLEAN');
    assert.match(L.promptExtraccion(), /plazo_dias/);
  });

  it('prepararFila pasa el vencimiento y si está pagada', () => {
    const extr = L.normalizarExtraccion({
      proveedor: 'Keller Druck GmbH', fecha: '2026-11-21', numero_factura: 'KD-500',
      lineas_mwst: [{ tipo_mwst: 8.1, importe_neto: 500, importe_mwst: 40.5 }],
      importe_neto: 500, importe_mwst: 40.5, total: 540.5, moneda: 'CHF',
      fecha_vencimiento: '2026-12-21', pagada: false, idioma: 'de', confianza: 0.9, nota: ''
    });
    const fila = L.prepararFila(extr, { fechaRecepcion: new Date(2026, 10, 22), extension: 'pdf' }, L.configDefecto(), []);
    assert.equal(fila.vencimiento, '2026-12-21');
    assert.equal(fila.pagada, false);
  });

  it('añade las columnas y la configuración nuevas al final', () => {
    const cols = L.columnasFacturas();
    assert.equal(cols.length, 19);
    assert.deepEqual(cols.slice(15), ['Id interno', 'Vence', 'Pagada', 'Aviso de pago']);
    const config = L.parsearConfigPlana(L.filasConfigInicial());
    assert.equal(config.avisarVencimientos, true);
    assert.equal(config.diasAvisoPago, 3);
    assert.equal(L.parsearConfigPlana([['Avisar de vencimientos', 'NO'], ['Días de aviso antes del pago', 5]]).avisarVencimientos, false);
    assert.equal(L.parsearConfigPlana([['Dias de aviso antes del pago', 5]]).diasAvisoPago, 5);
    assert.ok(L.propiedadesDeCliente().includes('ACTIVADOR_VENCIMIENTOS'));
  });
});

describe('a qué facturas avisar hoy', () => {
  const hoy = '2026-11-24';
  const base = { proveedor: 'Müller Holz AG', numero: '1', total: 1081, moneda: 'CHF', pagada: false, aviso: '' };

  it('avisa una vez cuando faltan los días de antelación o menos', () => {
    const r = L.decidirAvisosPago([
      { ...base, vence: '2026-11-27' },
      { ...base, vence: '2026-11-28' },
      { ...base, vence: '2026-11-24' }
    ], hoy, 3);
    assert.deepEqual(r.map((a) => [a.vence, a.etapa, a.dias]), [
      ['2026-11-24', 'proxima', 0],
      ['2026-11-27', 'proxima', 3]
    ]);
  });

  it('no repite el aviso de «vence pronto» y avisa otra vez al vencer', () => {
    const avisada = { ...base, vence: '2026-11-25', aviso: 'proxima 2026-11-22' };
    assert.equal(L.decidirAvisosPago([avisada], hoy, 3).length, 0);
    const vencida = { ...base, vence: '2026-11-23', aviso: 'proxima 2026-11-20' };
    const r = L.decidirAvisosPago([vencida], hoy, 3);
    assert.equal(r[0].etapa, 'vencida');
    assert.equal(r[0].dias, -1);
    assert.equal(L.decidirAvisosPago([{ ...vencida, aviso: 'vencida 2026-11-24' }], hoy, 3).length, 0);
  });

  it('no avisa de las pagadas, las que no tienen vencimiento ni las vencidas hace mucho', () => {
    assert.equal(L.decidirAvisosPago([
      { ...base, vence: '2026-11-25', pagada: true },
      { ...base, vence: '2026-11-25', pagada: 'VERDADERO' },
      { ...base, vence: '' },
      { ...base, vence: '2026-10-01' }
    ], hoy, 3).length, 0);
  });

  it('una factura que llega ya vencida avisa como vencida', () => {
    const r = L.decidirAvisosPago([{ ...base, vence: '2026-11-10' }], hoy, 3);
    assert.equal(r[0].etapa, 'vencida');
  });

  it('acepta fechas de la hoja (Date) y no cambia las filas originales', () => {
    const fila = { ...base, vence: new Date(2026, 10, 26, 12) };
    const r = L.decidirAvisosPago([fila], hoy, 3);
    assert.equal(r[0].dias, 2);
    assert.equal(fila.etapa, undefined);
  });

  it('marca y textos del correo', () => {
    assert.equal(L.marcaAvisoPago('proxima', '2026-11-24'), 'proxima 2026-11-24');
    assert.equal(L.textoCuandoVence(0), 'vence HOY');
    assert.equal(L.textoCuandoVence(1), 'vence mañana');
    assert.equal(L.textoCuandoVence(3), 'vence en 3 días');
    assert.equal(L.textoCuandoVence(-1), 'venció ayer');
    assert.equal(L.textoCuandoVence(-4), 'venció hace 4 días');
    const lista = L.decidirAvisosPago([
      { ...base, vence: '2026-11-26', url: 'https://drive/x' },
      { ...base, proveedor: 'Keller Druck GmbH', numero: 'KD-500', total: 540.5, vence: '2026-11-20' }
    ], hoy, 3);
    assert.equal(L.asuntoAvisoPago(lista), 'Pagos que vencen pronto y vencidos (2)');
    assert.equal(L.asuntoAvisoPago([lista[1]]), 'Pagos que vencen pronto (1)');
    assert.equal(L.asuntoAvisoPago([lista[0]]), 'Facturas vencidas sin pagar (1)');
    const texto = L.textoAvisoPago(lista, 'https://hoja');
    assert.match(texto, /Tienes 2 facturas por pagar/);
    assert.match(texto, /Keller Druck GmbH — nº KD-500\n   540,50 CHF · venció hace 4 días \(20\.11\.2026\)/);
    assert.match(texto, /1\.081,00 CHF · vence en 2 días \(26\.11\.2026\)/);
    assert.match(texto, /Archivo: https:\/\/drive\/x/);
    assert.match(texto, /Cuando pagues cada una, marca su casilla «Pagada»/);
    assert.match(L.textoAvisoPago([lista[0]]), /Cuando la pagues, marca la casilla «Pagada»/);
    assert.match(texto, /Hoja: https:\/\/hoja/);
  });
});
