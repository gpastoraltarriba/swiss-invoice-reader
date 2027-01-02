# Facturas en orden

Llega una factura a una cuenta de Gmail (una foto o un PDF). Cada pocos minutos, un script de Google la lee, la guarda en Drive y añade una fila en una hoja de cálculo. Si algo no cuadra, la fila queda marcada para que la mires tú.

No hay servidor tuyo ni un servicio de pago obligatorio. Todo corre dentro de la cuenta de Google que elijas. Quien lee la factura es Gemini, el modelo de Google.

La hoja, los menús y esta documentación están en español. Las facturas pueden estar en alemán, italiano, español, portugués, francés o inglés: es lo habitual en Suiza (MWST, IVA, TVA).

## Qué hace, en orden

1. Busca en la bandeja de entrada correos con adjuntos que todavía no tengan la etiqueta `facturas-procesadas`.
2. Se salta las imágenes diminutas (logos y firmas del correo). Se queda con PDF, JPG, PNG, WEBP y HEIC.
3. Envía el archivo a Gemini y le pide los datos en JSON: proveedor, fecha, número, neto, tipos de MWST, impuesto, total, fecha de vencimiento o plazo de pago, si ya está pagada, moneda, idioma y una confianza de 0 a 1.
4. Comprueba él solo si la fila hay que revisarla. Las reglas están más abajo y son las mismas que ejecutan los tests.
5. Guarda el archivo en Drive, en una subcarpeta `AAAA-MM`, con un nombre como `2026-11-05_Muller_Holz_AG_2026-0142.pdf`.
6. Añade una fila. Si hay que revisarla, marca la casilla y la fila se pone roja, con todos los motivos juntos.
7. Si lo has pedido, te manda un correo con el resumen.
8. Cada mañana, a las 8:00, avisa por correo de las facturas sin pagar que vencen en los próximos días (3, de serie) y, una vez más, de las que ya han vencido. Deja de avisar en cuanto marcas la casilla «Pagada».

Si Gemini falla por estar saturado (error 429 o 5xx), espera y lo reintenta. Si sigue sin poder, deja el correo sin etiqueta para probarlo en la siguiente pasada. Si el fallo es definitivo, igual guarda el archivo, escribe la fila con el motivo y etiqueta el correo como error para no intentarlo en bucle.

## Cómo está montado

No hay una web ni una base de datos aparte.

- **Gmail** recibe las facturas. Lo más limpio es una cuenta solo para esto: reenvías allí cada factura.
- **Apps Script** es el programa. Vive pegado a la hoja de cálculo y se despierta solo cada 5 minutos.
- **Gemini** lee la foto o el PDF. La clave va en las propiedades del script (`GEMINI_API_KEY`), nunca en el código.
- **Drive** guarda el archivo.
- **La hoja** es el listado, la configuración y un registro de lo que va pasando.

La parte que decide si una fila se revisa (números suizos, duplicados, tipos de MWST) está en `src/Logica.gs`. No llama a Google. Por eso se puede probar en el ordenador, sin clave y sin cuenta.

`src/Servicios.gs` habla con Gmail, Drive, la hoja y Gemini. `src/Menu.gs` es el menú «Facturas en orden» y la instalación (`setup`).

## La columna Revisar

Una fila se marca, y se pone roja, si pasa **cualquiera** de estas cosas. Si pasan varias, el motivo las lista todas:

- El neto más el MWST no da el total (de serie, con 5 céntimos de margen).
- Hay un tipo de MWST que no es 8,1 %, 2,6 % ni 3,8 %. El 0 % también se marca, aunque a veces sea una exención de verdad.
- Ya existe la misma factura: mismo proveedor (da igual mayúsculas, espacios y sufijos como AG, GmbH, SA o Sagl), mismo número y mismo total.
- Puede haber llegado una versión corregida: mismo proveedor y número que una fila anterior, pero otro total. El motivo cita el total anterior para que una persona quite la fila que sobra.
- Falta la fecha o el proveedor.
- La fecha de la factura no cae en el mismo mes que la fecha del correo.
- La confianza de Gemini está por debajo de 0,7, o la nota dice que algo no está claro.
- La moneda no es CHF ni EUR, o directamente no se pudo leer el archivo.

Los números y la lista de tipos se cambian en la pestaña Config. El detalle de cada columna está en [PLANTILLA.md](PLANTILLA.md).

## Cuánto cuesta, y qué pasa con los datos

Gmail, Drive, la hoja y Apps Script no se pagan para este uso.

Gemini tiene un **plan gratis** con un tope de peticiones. Ese tope cambia y no es el mismo en todas las cuentas: míralo en [Google AI Studio](https://aistudio.google.com/apikey), en los límites del proyecto, y en la [página de límites](https://ai.google.dev/gemini-api/docs/rate-limits). El script, de serie, manda como mucho 5 facturas cada 5 minutos y 60 al día, con 4 segundos entre una y otra, y reintenta si Google responde «demasiadas peticiones». Si tu cuenta permite menos, baja «Máximo por pasada» y «Máximo por día» en Config.

Sobre los datos, lee las condiciones vigentes y decide tú. No es un consejo legal. El texto que importa está en las [condiciones adicionales de la API de Gemini](https://ai.google.dev/gemini-api/terms) (apartado de cómo Google usa tus datos) y en los [precios](https://ai.google.dev/gemini-api/docs/pricing).

En resumen, tal como están escritas ahora:

- En el plan gratis, fuera del Espacio Económico Europeo, Suiza y Reino Unido, Google puede usar lo que envías (la factura y la respuesta) para mejorar sus productos. Una persona de Google también puede llegar a verlo para revisar la calidad. No mandes por esa vía datos que no quieras que salgan de tus manos.
- Si la cuenta está en España, en Suiza o en el Reino Unido, esas mismas condiciones dicen que se aplican las reglas del servicio de pago aunque el cupo sea gratis: Google no usa esos contenidos para mejorar sus productos. Aun así, dicen también que, si pones esta herramienta a disposición de otras personas en España, Suiza o el Reino Unido, tienes que usar el servicio de pago.
- En el servicio de pago, Google no usa las facturas para mejorar sus productos. El precio publicado de `gemini-2.5-flash` es del orden de 0,30 USD por millón de tokens de entrada y 2,50 USD por millón de salida. Una factura normal se queda por debajo de 1 céntimo. El script pide a Gemini que no «piense» de más (presupuesto 0) para que la llamada sea corta. El precio puede cambiar: míralo en la página de precios antes de activar la facturación.

Activar la facturación es decisión tuya. Para una prueba con las facturas inventadas de `samples/` el plan gratis basta. Para facturas reales de un cliente, activa la facturación.

## Probar la lógica en el ordenador

Hace falta Node 18 o más nuevo. No instala nada y no llama a Gemini.

```bash
node --test
```

Eso cubre los formatos de importe suizo y europeo (`1'234.50`, `1.234,50`), cada regla de Revisar, los duplicados y una respuesta de Gemini simulada.

Para volver a generar los PDF de ejemplo:

```bash
node scripts/generar-muestras.js
```

## Archivos

| Archivo | Para qué |
| --- | --- |
| `src/Logica.gs` | Números, fechas, duplicados, reglas de Revisar y la forma del JSON. Sin Google. |
| `src/Servicios.gs` | Gmail, Drive, la hoja y la llamada a Gemini. |
| `src/Menu.gs` | Menú, `setup` y el activador de 5 minutos. |
| `src/appsscript.json` | Zona horaria, permisos y runtime. |
| `.clasp.json.example` | Plantilla de clasp, sin identificadores reales. |
| `test/` | Tests con `node:test`. |
| `samples/` | Cinco facturas PDF inventadas. |
| `GUIA-INSTALACION.md` | Instalación paso a paso, también para duplicarla por cliente. |
| `PLANTILLA.md` | Columnas de la hoja y pestaña Config. |

Cómo instalarlo en una cuenta de Google: [GUIA-INSTALACION.md](GUIA-INSTALACION.md).
