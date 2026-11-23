'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/Logica.gs');

describe('cliente nuevo', () => {
  it('nombre de la carpeta del cliente', () => {
    assert.equal(L.nombreCarpetaCliente('  Restaurante   Sonne '), 'Facturas — Restaurante Sonne');
    assert.equal(L.nombreCarpetaCliente(''), 'Facturas recibidas');
  });

  it('lista de correos separados por comas, punto y coma o espacios', () => {
    assert.deepEqual(L.listaCorreos('a@b.ch, c@d.ch;e@f.ch'), ['a@b.ch', 'c@d.ch', 'e@f.ch']);
    assert.deepEqual(L.listaCorreos(''), []);
  });

  it('valida los datos antes de tocar nada', () => {
    assert.deepEqual(L.validarClienteNuevo({ negocio: 'Sonne', correoCliente: 'info@sonne.ch', correoGestor: '' }), []);
    const p = L.validarClienteNuevo({ negocio: '', correoCliente: '', correoGestor: 'gestor' });
    assert.equal(p.length, 3);
    assert.ok(p[2].includes('«gestor»'));
  });

  it('no arrastra el token de bexio ni la pausa del cliente anterior, pero sí la clave de Gemini', () => {
    const props = L.propiedadesDeCliente();
    assert.ok(props.includes('BEXIO_TOKEN'));
    assert.ok(props.includes('PAUSA_GEMINI'));
    assert.ok(!props.includes('GEMINI_API_KEY'));
  });
});
