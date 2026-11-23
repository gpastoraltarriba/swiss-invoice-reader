'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/Logica.js');

describe('conector bexio', () => {
  it('valida ids y hashes', () => {
    assert.equal(C.esIdCliente('a'.repeat(32)), true);
    assert.equal(C.esIdCliente('A'.repeat(32)), false);
    assert.equal(C.esIdCliente('x'), false);
    assert.equal(C.esHashHex('0f'.repeat(32)), true);
  });

  it('URL de autorización con offline_access y el permiso file', () => {
    const u = new URL(C.urlAutorizacionBexio('abc', 'https://script.google.com/macros/s/X/exec', 'st1'));
    assert.equal(u.origin + u.pathname, 'https://auth.bexio.com/realms/bexio/protocol/openid-connect/auth');
    assert.equal(u.searchParams.get('response_type'), 'code');
    assert.equal(u.searchParams.get('scope'), 'openid offline_access file');
    assert.equal(u.searchParams.get('redirect_uri'), 'https://script.google.com/macros/s/X/exec');
    assert.equal(u.searchParams.get('state'), 'st1');
  });

  it('guarda el refresh token nuevo si bexio lo cambia y conserva el viejo si no', () => {
    const r1 = C.registroTrasToken({ hash: 'h' }, { access_token: 'a1', refresh_token: 'r1', expires_in: 300 }, 1000);
    assert.equal(r1.refreshToken, 'r1');
    assert.equal(r1.expiraMs, 1000 + 240 * 1000);
    assert.equal(r1.hash, 'h');
    const r2 = C.registroTrasToken(r1, { access_token: 'a2', expires_in: 300 }, 5000);
    assert.equal(r2.refreshToken, 'r1');
    const r3 = C.registroTrasToken(r2, { access_token: 'a3', refresh_token: 'r3', expires_in: 300 }, 9000);
    assert.equal(r3.refreshToken, 'r3');
    assert.equal(C.tokenVigente(r3, 9000), true);
    assert.equal(C.tokenVigente(r3, 9000 + 241 * 1000), false);
  });

  it('compara claves sin atajos y escapa HTML', () => {
    assert.equal(C.igualesSeguro('abc', 'abc'), true);
    assert.equal(C.igualesSeguro('abc', 'abd'), false);
    assert.equal(C.igualesSeguro('', ''), false);
    assert.equal(C.escaparHtml('<a href="x">'), '&lt;a href=&quot;x&quot;&gt;');
  });

  it('formulario x-www-form-urlencoded', () => {
    assert.equal(C.cuerpoFormulario({ a: '1 2', b: 'x&y' }), 'a=1%202&b=x%26y');
  });
});
