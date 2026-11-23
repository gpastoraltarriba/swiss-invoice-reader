'use strict';

// Conector bexio — lógica pura (sin Google), probada con node --test.

var BEXIO_AUTH = 'https://auth.bexio.com/realms/bexio/protocol/openid-connect/auth';
var BEXIO_TOKEN_URL = 'https://auth.bexio.com/realms/bexio/protocol/openid-connect/token';
var BEXIO_SCOPES = 'openid offline_access file';

function esIdCliente(id) {
  return /^[a-f0-9]{32}$/.test(String(id || ''));
}

function esHashHex(h) {
  return /^[a-f0-9]{64}$/.test(String(h || ''));
}

function urlAutorizacionBexio(clientId, redirectUri, estado) {
  var params = {
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: BEXIO_SCOPES,
    state: estado
  };
  return BEXIO_AUTH + '?' + Object.keys(params).map(function (k) {
    return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]);
  }).join('&');
}

function cuerpoFormulario(obj) {
  return Object.keys(obj).map(function (k) {
    return encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]);
  }).join('&');
}

// Guarda lo que devuelve /token. Si bexio no manda un refresh token nuevo, se conserva el anterior.
function registroTrasToken(previo, respuesta, ahoraMs) {
  var r = previo ? JSON.parse(JSON.stringify(previo)) : {};
  r.accessToken = respuesta.access_token;
  r.expiraMs = ahoraMs + Math.max(0, (Number(respuesta.expires_in) || 300) - 60) * 1000;
  if (respuesta.refresh_token) r.refreshToken = respuesta.refresh_token;
  r.actualizadoMs = ahoraMs;
  return r;
}

function tokenVigente(registro, ahoraMs) {
  return !!(registro && registro.accessToken && registro.expiraMs && registro.expiraMs > ahoraMs);
}

// Comparación en tiempo constante de dos cadenas hex.
function igualesSeguro(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (a.length !== b.length || !a.length) return false;
  var dif = 0;
  for (var i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return dif === 0;
}

function escaparHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    esIdCliente: esIdCliente,
    esHashHex: esHashHex,
    urlAutorizacionBexio: urlAutorizacionBexio,
    cuerpoFormulario: cuerpoFormulario,
    registroTrasToken: registroTrasToken,
    tokenVigente: tokenVigente,
    igualesSeguro: igualesSeguro,
    escaparHtml: escaparHtml,
    BEXIO_SCOPES: BEXIO_SCOPES
  };
}
