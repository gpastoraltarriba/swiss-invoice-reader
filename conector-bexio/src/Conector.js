// Conector bexio de Facturas en orden.
// Una sola web (este script publicado como aplicación web) con UNA dirección de retorno
// registrada en bexio. Cada cliente autoriza una vez; aquí se guarda su acceso y se suben
// sus facturas a su bandeja de entrada (Posteingang).
//
// Propiedades del script (Configuración del proyecto → Propiedades del script):
//   BEXIO_CLIENT_ID, BEXIO_CLIENT_SECRET  → de la app en developer.bexio.com
//   REDIRECT_URI (opcional)               → la URL /exec de esta web, si getUrl() no la da bien
// Cada cliente se guarda como C_<id> = {hash de su clave, tokens}. La clave en sí solo la tiene
// la hoja del cliente.

function props_() {
  return PropertiesService.getScriptProperties();
}

function redirectUri_() {
  return props_().getProperty('REDIRECT_URI') || ScriptApp.getService().getUrl();
}

function leerCliente_(id) {
  var raw = props_().getProperty('C_' + id);
  return raw ? JSON.parse(raw) : null;
}

function guardarCliente_(id, registro) {
  props_().setProperty('C_' + id, JSON.stringify(registro));
}

function sha256Hex_(texto) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(texto), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function pagina_(titulo, cuerpoHtml) {
  return HtmlService.createHtmlOutput(
    '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<div style="font-family:system-ui,Segoe UI,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#1c2836;line-height:1.5">' +
    '<p style="color:#6f5433;font-weight:600;margin:0">Facturas en orden</p>' +
    '<h1 style="color:#102033;font-size:1.5rem">' + escaparHtml(titulo) + '</h1>' + cuerpoHtml + '</div>'
  ).setTitle(titulo);
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    if (p.code || p.error) return volverDeBexio_(p);
    if (p.accion === 'autorizar') return empezarAutorizacion_(p);
    return pagina_('Conector bexio', '<p>Este enlace solo sirve para conectar bexio con Facturas en orden. Pide a tu contacto el enlace de autorización.</p>');
  } catch (err) {
    console.error(err);
    return pagina_('Algo ha fallado', '<p>No se ha podido completar. Vuelve a abrir el enlace o escribe a tu contacto de Facturas en orden.</p>');
  }
}

function empezarAutorizacion_(p) {
  if (!esIdCliente(p.cliente) || !esHashHex(p.h)) {
    return pagina_('Enlace no válido', '<p>El enlace está incompleto. Pide uno nuevo.</p>');
  }
  var clientId = props_().getProperty('BEXIO_CLIENT_ID');
  if (!clientId) return pagina_('Conector sin configurar', '<p>Falta BEXIO_CLIENT_ID en el conector.</p>');
  var previo = leerCliente_(p.cliente);
  if (previo && previo.hash && !igualesSeguro(previo.hash, p.h)) {
    return pagina_('Enlace no válido', '<p>Este enlace no corresponde a este cliente. Pide uno nuevo.</p>');
  }
  var estado = Utilities.getUuid().replace(/-/g, '');
  CacheService.getScriptCache().put('estado_' + estado, JSON.stringify({ cliente: p.cliente, h: p.h }), 1800);
  var url = urlAutorizacionBexio(clientId, redirectUri_(), estado);
  return pagina_('Conectar con bexio',
    '<p>Vas a dar permiso a <strong>Facturas en orden</strong> para dejar tus facturas en la bandeja de entrada (Posteingang) de tu bexio. No puede ver ni cambiar nada más.</p>' +
    '<p><a href="' + escaparHtml(url) + '" target="_top" style="display:inline-block;background:#102033;color:#fff;padding:.75rem 1.25rem;border-radius:.5rem;text-decoration:none;font-weight:600">Entrar en bexio y autorizar</a></p>' +
    '<p style="font-size:.9rem;color:#3e4c5e">Puedes quitar el permiso cuando quieras desde tu cuenta de bexio.</p>');
}

function volverDeBexio_(p) {
  if (p.error) {
    return pagina_('No se ha conectado', '<p>bexio no ha dado el permiso (' + escaparHtml(p.error) + '). Puedes volver a abrir el enlace cuando quieras.</p>');
  }
  var cache = CacheService.getScriptCache();
  var guardado = cache.get('estado_' + p.state);
  if (!guardado) return pagina_('Enlace caducado', '<p>Han pasado más de 30 minutos. Vuelve a abrir el enlace de autorización.</p>');
  cache.remove('estado_' + p.state);
  var est = JSON.parse(guardado);

  var props = props_();
  var res = UrlFetchApp.fetch(BEXIO_TOKEN_URL, {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    payload: cuerpoFormulario({
      grant_type: 'authorization_code',
      code: p.code,
      redirect_uri: redirectUri_(),
      client_id: props.getProperty('BEXIO_CLIENT_ID'),
      client_secret: props.getProperty('BEXIO_CLIENT_SECRET')
    }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    console.error('token ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
    return pagina_('No se ha conectado', '<p>bexio no ha aceptado la autorización (' + res.getResponseCode() + '). Vuelve a abrir el enlace; si se repite, avisa a tu contacto.</p>');
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var registro = registroTrasToken({ hash: est.h }, JSON.parse(res.getContentText()), Date.now());
    registro.conectadoMs = Date.now();
    guardarCliente_(est.cliente, registro);
  } finally {
    lock.releaseLock();
  }
  return pagina_('bexio conectado', '<p>Listo. A partir de ahora tus facturas llegarán también a la bandeja de entrada (Posteingang) de bexio. Ya puedes cerrar esta pestaña.</p>');
}

// Devuelve un access token válido, renovándolo con el refresh token si hace falta.
function accessToken_(id) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var registro = leerCliente_(id);
    if (!registro || !registro.refreshToken) throw new Error('no_conectado');
    if (tokenVigente(registro, Date.now())) return registro.accessToken;
    var props = props_();
    var res = UrlFetchApp.fetch(BEXIO_TOKEN_URL, {
      method: 'post',
      contentType: 'application/x-www-form-urlencoded',
      payload: cuerpoFormulario({
        grant_type: 'refresh_token',
        refresh_token: registro.refreshToken,
        client_id: props.getProperty('BEXIO_CLIENT_ID'),
        client_secret: props.getProperty('BEXIO_CLIENT_SECRET')
      }),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) {
      console.error('refresh ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
      throw new Error(res.getResponseCode() === 400 ? 'autorizacion_caducada' : 'bexio_' + res.getResponseCode());
    }
    registro = registroTrasToken(registro, JSON.parse(res.getContentText()), Date.now());
    guardarCliente_(id, registro);
    return registro.accessToken;
  } finally {
    lock.releaseLock();
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Peticiones de las hojas: {accion, cliente, clave, ...}
function doPost(e) {
  var datos;
  try {
    datos = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'json' });
  }
  if (!esIdCliente(datos.cliente) || !datos.clave) return json_({ ok: false, error: 'parametros' });
  var registro = leerCliente_(datos.cliente);
  if (!registro || !igualesSeguro(registro.hash, sha256Hex_(datos.clave))) {
    return json_({ ok: false, error: 'no_conectado' });
  }
  try {
    if (datos.accion === 'estado') {
      return json_({ ok: true, conectado: !!registro.refreshToken, desde: registro.conectadoMs || null });
    }
    if (datos.accion === 'subir') {
      var blob = Utilities.newBlob(Utilities.base64Decode(datos.base64), datos.mime || 'application/octet-stream', datos.nombre || 'factura');
      var res = UrlFetchApp.fetch('https://api.bexio.com/3.0/files', {
        method: 'post',
        headers: { Authorization: 'Bearer ' + accessToken_(datos.cliente), Accept: 'application/json' },
        payload: { file: blob },
        muteHttpExceptions: true
      });
      var codigo = res.getResponseCode();
      if (codigo < 200 || codigo >= 300) return json_({ ok: false, error: 'bexio_' + codigo, detalle: res.getContentText().slice(0, 300) });
      var r = JSON.parse(res.getContentText());
      var archivo = Array.isArray(r) ? r[0] : r;
      return json_({ ok: true, id: archivo && archivo.id != null ? String(archivo.id) : '' });
    }
    if (datos.accion === 'desconectar') {
      props_().deleteProperty('C_' + datos.cliente);
      return json_({ ok: true });
    }
    return json_({ ok: false, error: 'accion' });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

// Ejecútala una vez desde el editor para dar permisos y ver la URL que hay que registrar en bexio.
function prepararConector() {
  var url = redirectUri_();
  Logger.log('Dirección de retorno para developer.bexio.com: ' + url);
  Logger.log('BEXIO_CLIENT_ID: ' + (props_().getProperty('BEXIO_CLIENT_ID') ? 'guardado' : 'FALTA'));
  Logger.log('BEXIO_CLIENT_SECRET: ' + (props_().getProperty('BEXIO_CLIENT_SECRET') ? 'guardado' : 'FALTA'));
  UrlFetchApp.fetch('https://auth.bexio.com/realms/bexio/.well-known/openid-configuration');
}
