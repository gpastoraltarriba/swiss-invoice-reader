# Guía de instalación

Esta guía es para dejarlo funcionando en una cuenta de Google, sin programar. Calcula un rato la primera vez: crear la hoja, pegar tres archivos, poner la clave y aceptar los permisos. Cuando ya está, duplicarlo para otro cliente es hacer una copia y repetir solo la clave y `setup`.

Hay dos caminos. El normal es copiar y pegar. Al final está el de clasp, por si ya usas la terminal.

## 1. Qué necesitas

- Una cuenta de Google. Lo más limpio, para la demo y para cada cliente, es una cuenta de Gmail **solo para facturas**. Así el script no revuelve el correo personal.
- Una clave gratis de Gemini (el paso 3).
- Las facturas de prueba, en la carpeta `samples/` de este proyecto. Son inventadas. Ponen bien claro que no hay que pagarlas.

## 2. La cuenta que recibe las facturas

1. Entra en Gmail con la cuenta que va a recibir las facturas.
2. Cuando quieras probar, reenvía (o envía) un correo a **esa misma cuenta** con un PDF de `samples/` adjunto. Tiene que quedarse en la bandeja de entrada, no archivado.

El script solo mira la bandeja, solo correos con adjunto, y solo los que aún no tengan la etiqueta `facturas-procesadas`.

## 3. Crear la clave de Gemini

1. Abre [Google AI Studio, claves de API](https://aistudio.google.com/apikey) con la misma cuenta, o con la cuenta en la que quieras que cuente el uso.
2. Crea una clave.
3. Cópiala y guárdala en un sitio tuyo (un gestor de contraseñas vale). **No la pegues en el código, no la mandes por chat y no la subas a ningún repositorio.**
4. Si algún día se te escapa, bórrala en esa misma página y crea otra. Luego cambia el valor de `GEMINI_API_KEY` (paso 6).

Qué implica el plan gratis y cuándo conviene activar la facturación está en el README, sección «Cuánto cuesta, y qué pasa con los datos». Léelo antes de mandar facturas reales de un cliente. La decisión es tuya.

## 4. Crear la hoja y pegar el código

1. Entra en [Google Sheets](https://sheets.google.com) con la cuenta del paso 2.
2. Crea una hoja en blanco. Ponle un nombre, por ejemplo «Facturas demo».
3. Menú **Extensiones → Apps Script**. Se abre el editor. Verás un archivo `Código.gs` vacío.
4. Borra ese archivo (los tres puntos junto al nombre → Eliminar). Si no te deja porque es el único, vacíalo y renómbralo a `Menu`.
5. Crea tres archivos de script (el botón **+** → Script) y pégalos **enteros**, incluido el final de `Logica`:

   | En este proyecto | Nombre en el editor (sin .gs) |
   | --- | --- |
   | `src/Logica.gs` | `Logica` |
   | `src/Servicios.gs` | `Servicios` |
   | `src/Menu.gs` | `Menu` |

   El final de `Logica.gs` (`module.exports`) es para los tests del ordenador. En Google no hace nada. Pégalo igual, no lo recortes.

6. Abre el engranaje, **Configuración del proyecto**. Marca **Mostrar el archivo de manifiesto «appsscript.json» en el editor**.
7. Vuelve al editor, abre `appsscript.json` y sustituye todo por el contenido de `src/appsscript.json`. No quites la lista de permisos: si falta uno, una función fallará más tarde.
8. Guarda (el icono del disquete, o Ctrl+S / Cmd+S).

La zona horaria del archivo es `Europe/Zurich`, que es la que usa la comparación «mismo mes que la recepción». Si quieres la hora de España, cambia esa línea a `Europe/Madrid`. Solo se nota si un correo llega justo a caballo de dos meses.

## 5. Guardar la clave donde el script la lee

1. En el editor, engranaje → **Configuración del proyecto**.
2. Baja hasta **Propiedades del script**.
3. **Añadir propiedad de script**.
4. Propiedad: `GEMINI_API_KEY` (exactamente así, en mayúsculas).
5. Valor: la clave que copiaste. Sin comillas y sin espacios delante o detrás.
6. Guarda las propiedades.

Si la etiqueta del botón está en inglés («Script properties»), es el mismo sitio.

## 6. Ejecutar setup y aceptar permisos

1. Arriba, en el desplegable de funciones, elige **`setup`**. No ejecutes las otras desde aquí: el resto se usa desde el menú de la hoja.
2. Pulsa **Ejecutar**.
3. Google pide permisos. Pulsa **Revisar permisos**, elige tu cuenta.
4. Verás un aviso del estilo **«Google no ha verificado esta aplicación»**. Es normal: el script es tuyo y Google no lo ha revisado (no revisan los scripts privados). Pulsa **Avanzado** y luego **Ir a … (no seguro)**. No es una tienda de terceros. Eres tú autorizando tu propio programa.
5. Acepta. Le estás dejando hacer esto, y solo esto:
   - escribir en esta hoja;
   - leer los correos con adjuntos y ponerles etiquetas (no los borra);
   - crear una carpeta en Drive y guardar ahí los archivos;
   - llamar a Gemini (el «servicio externo»);
   - enviarte un correo de aviso, si rellenas esa dirección;
   - crear el activador de cada 5 minutos.

Al terminar, una ventana (o el registro de ejecución, si la lanzaste desde el editor) dice que la hoja, la carpeta, las etiquetas y el activador están listos. Si falta la clave, lo dice también.

Qué ha creado:

- La pestaña **Facturas**, con los títulos, los formatos, la casilla Revisar y el color rojo.
- La pestaña **Config**, con los números que puedes cambiar.
- La pestaña **Registro**, donde anota lo que va pasando.
- Una carpeta de Drive llamada «Facturas recibidas».
- Dos etiquetas de Gmail: `facturas-procesadas` y `facturas-error`.
- Un activador que llama a `procesarBandeja` cada 5 minutos.

6. Cierra el editor y **recarga la hoja de cálculo**. Arriba debe aparecer el menú **Facturas en orden**.

Si el menú no sale, recarga otra vez. El menú se pinta al abrir la hoja, no al guardar el script.

## 7. Probar con una factura de ejemplo

Las de `samples/` están fechadas en **noviembre de 2026**.

- Si las pruebas en noviembre de 2026, una lectura buena de Müller, Rossi, García o Silva no debería marcarse. La de Keller sí: el total está mal a propósito (pone 999,00 en vez de 540,50).
- Si las pruebas en otro mes, también se marcará el mes. Es la regla, no un fallo. Para ver solo el error de Keller, pon en Config «Comprobar el mes» = `NO`.

Pasos:

1. Desde otro correo, o desde el mismo, envía un mensaje a la cuenta del paso 2 con **un** PDF adjunto. Empieza por `factura-de-mueller-holz.pdf` y, en otro correo, por `factura-de-keller-error.pdf`.
2. Confirma que el mensaje está en la bandeja de entrada.
3. En la hoja: **Facturas en orden → Procesar ahora**. No hace falta esperar a los 5 minutos.
4. En unos segundos aparece una fila. El enlace «Ver archivo» abre el PDF en Drive. La carpeta está en Drive → «Facturas recibidas» → `2026-11` (o el mes de la factura).

En Gmail, el hilo pasa a tener la etiqueta `facturas-procesadas`. Si la lectura falló, también `facturas-error`.

Cuando ya hayas mirado una fila roja y esté bien, quita la marca de la casilla **Revisar**. El rojo se va. El texto de Motivo se queda, para que sepas por qué se marcó.

## 8. Dejarlo solo

`setup` ya instaló el activador. Cada 5 minutos mira si hay correo nuevo. Google a veces lo lanza un poco más tarde: no es un reloj exacto.

Para verlo: en el editor, menú de la izquierda, el icono del reloj **Activadores**. Tiene que haber tres: `procesarBandeja` cada 5 minutos, `resumenMensualAutomatico` el día 1 de cada mes y `avisosPagoAutomatico` cada día hacia las 8:00 (avisos de facturas que vencen).

Desde el menú de la hoja puedes instalarlo otra vez o quitarlo. Instalarlo de nuevo no crea dos: borra el anterior y pone uno.

## 9. Duplicarlo para otro cliente

La copia de una hoja de Google **se lleva el script**, pero **no se lleva la clave** ni el contador de uso. Cada cliente necesita su clave (puede ser la misma clave tuya, si eres tú quien paga Gemini y aceptas lo que dicen las condiciones) y su propio `setup`.

Hazlo en este orden:

1. En la hoja que ya funciona: **Archivo → Hacer una copia**. Ponle el nombre del cliente.
2. Ábrela. Ve a la pestaña **Config** y, **antes** de ejecutar setup, cambia:
   - **Nombre de la carpeta**, para que no se mezclen los PDF.
   - **Etiqueta procesadas** y **Etiqueta error**, por ejemplo `facturas-procesadas-acme` y `facturas-error-acme`.
   - **Búsqueda de Gmail**, para que esta copia solo vea el correo de este cliente, y para que el `-label:` use el nombre nuevo. Ejemplo: `in:inbox has:attachment -label:facturas-procesadas-acme`.
   - **Correo de avisos**, si quieres que los avisos lleguen a otra persona.
3. **Extensiones → Apps Script** de *esta copia*. Engranaje → Propiedades del script → añade otra vez `GEMINI_API_KEY`. La copia nace sin clave.
4. Desplegable → `setup` → Ejecutar. Acepta permisos si los pide (es un proyecto nuevo).
5. `setup` ve que el id de la hoja no es el de la original, vacía el id de la carpeta y crea una carpeta nueva. Recarga la hoja y prueba con una factura.

Si te saltas el paso 2, las dos copias comparten etiquetas y búsqueda, y la primera que corra se queda los correos de las dos. Por eso el orden importa.

**Una cuenta por cliente** es lo sencillo: reenvías las facturas de ese cliente a su Gmail y no hay que inventar búsquedas.

**Varios clientes en la misma cuenta de Gmail** también se puede, con cuidado:

- Usa una dirección con signo más, que Gmail entrega en la misma bandeja. Por ejemplo `facturas+acme@gmail.com` y `facturas+norte@gmail.com`.
- En cada copia, la búsqueda debe acotar el destinatario **y** su etiqueta. Ejemplo: `in:inbox to:facturas+acme@gmail.com has:attachment -label:facturas-procesadas-acme`.
- Las etiquetas son de la cuenta, no de la hoja. Si dos hojas usan la misma etiqueta, se pisan.

## 10. Si prefieres clasp

Solo si ya te mueves en la terminal. El camino de copiar y pegar es suficiente.

1. Instala [clasp](https://github.com/google/clasp): `npm install -g @google/clasp`.
2. `clasp login` y entra con la cuenta de las facturas.
3. Copia el ejemplo y rellena los ids (el id del script está en el editor, engranaje → Configuración del proyecto; el id de la hoja está en la URL, entre `/d/` y `/edit`):

   ```bash
   cp .clasp.json.example .clasp.json
   ```

   `.clasp.json` está en `.gitignore` a propósito: lleva ids de tu cuenta. No lo subas.

4. Desde la carpeta del proyecto: `clasp push`. Sube solo `src/` (Logica, Servicios, Menu y el manifiesto).

Para crear el script ya unido a una hoja nueva:

```bash
clasp create --type sheets --title "Facturas en orden" --parentId ID_DE_LA_HOJA --rootDir src
clasp push
```

Después hay que poner `GEMINI_API_KEY` en las propiedades (el paso 5 no lo hace clasp) y ejecutar `setup` una vez desde el editor.

## 11. Si algo no va

Mira siempre dos sitios:

- La pestaña **Registro** de la hoja.
- En el editor, **Ejecuciones** (el icono de la lista, a la izquierda). Ahí está el texto de cada pasada. La clave no se escribe en ese registro.

| Qué ves | Qué hacer |
| --- | --- |
| No aparece el menú | Recarga la hoja. Tiene que ser la hoja a la que pegaste el script, no otra. |
| «Google no ha verificado esta aplicación» | Avanzado → Ir a … (no seguro). Es tu script. |
| «Falta GEMINI_API_KEY» | Paso 5. El nombre de la propiedad tiene que ser exacto. Vuelve a ejecutar `setup` o Procesar ahora. |
| Procesar ahora dice que no hay correos | El mensaje tiene que estar en la bandeja, con el PDF adjunto, y sin la etiqueta de procesadas. Mira también el spam. Un correo archivado no entra. |
| La fila no aparece y en Registro hay un 429 | Gemini ha dicho «demasiadas peticiones». El correo se queda sin etiqueta y se reintenta. Baja «Máximo por pasada» o espera. El tope de tu cuenta se ve en AI Studio. |
| La fila está, con un error de tipo de archivo, y el adjunto es HEIC | El script lo envía como HEIC, que Gemini suele aceptar, pero Apps Script no puede convertirlo a JPG. Si Gemini lo rechaza, reenvía la foto como JPEG o el PDF. En el iPhone, al reenviar, elige un formato compatible. |
| El motivo dice que el archivo pesa demasiado | Se ha guardado en Drive y no se ha enviado. El tope de serie es 7 MB. Reenvíala más pequeña, o sube «Tamaño máximo (MB)» en Config (no pases de unos 15: un archivo enorme puede tumbar la ejecución). |
| Una foto de la factura no sale, pero sí el logo | Las imágenes de menos de 25 KB se ignoran (firmas y logos). Una foto real pesa mucho más. Si una foto pequeña de verdad se cuela en ese corte, baja «Tamaño mínimo de imagen». |
| La fila buena sale roja por el mes | La factura no está en el mismo mes que el correo. En las de ejemplo, si no estás en noviembre de 2026, es lo esperado. Pon «Comprobar el mes» en `NO` o deja la marca hasta que la revises. |
| Keller sale roja | Está bien. El total del PDF es 999 a propósito. |
| El rojo no se pinta | Ejecuta `setup` otra vez. La regla mira la columna M (Revisar). Al quitar la casilla, el rojo se quita. |
| Quiero volver a leer un correo | En Gmail quita la etiqueta `facturas-procesadas` de ese hilo y borra su fila en la hoja. Luego Procesar ahora. Si no borras la fila, el script ve que ese adjunto ya está y no lo repite. |
| Sospecho un duplicado falso | Compara proveedor, número y total con la fila anterior. «Müller Holz AG» y «Muller Holz GmbH» cuentan como el mismo nombre. Si son dos facturas distintas, el número o el total tienen que diferir. |
| La copia del cliente escribe en la carpeta vieja | En Config de la copia, borra «Id de la carpeta», cambia el nombre de la carpeta y ejecuta `setup`. |
| El activador no aparece | Menú → Instalar activador. O `setup` otra vez. |
| Una pasada se corta a los 6 minutos | Apps Script tiene ese tope. Deja «Máximo por pasada» en 5. |
| «Cupo diario agotado» en Registro | Hoy ya se han hecho las llamadas de «Máximo por día». El resto espera a mañana. Sube el número solo si en AI Studio ves que tu cuenta lo permite. |

Para cambiar un número (umbral, tolerancia, tipos de MWST, tope, correo de avisos) edita la columna Valor de Config. No hace falta volver a pegar el código. La próxima pasada ya usa el valor nuevo.
