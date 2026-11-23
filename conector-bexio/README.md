# Conector bexio

Script independiente de Apps Script, publicado como aplicación web («Ejecutar como: yo», «Acceso: cualquiera»).
Es el único punto registrado en bexio como dirección de retorno OAuth, así sirve para cualquier número de clientes.

- `GET ?accion=autorizar&cliente=<id>&h=<sha256 de la clave>`: página que lleva al cliente a bexio para autorizar.
- `GET ?code=…&state=…`: vuelta de bexio; cambia el código por tokens (`offline_access`) y los guarda en `C_<id>`.
- `POST {accion: 'subir'|'estado'|'desconectar', cliente, clave, …}`: lo llaman las hojas de los clientes.

Propiedades del script: `BEXIO_CLIENT_ID`, `BEXIO_CLIENT_SECRET` y `REDIRECT_URI` (la URL `/exec` de la implementación).
Tras cambiar el código, actualiza la MISMA implementación para no cambiar la URL:
`clasp push` y `clasp create-deployment -i <id de la implementación>`.

Tests: `node --test conector-bexio/test`.
