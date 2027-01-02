# Plantilla de la hoja

`setup` crea tres pestañas: **Facturas**, **Config** y **Registro**. Puedes cambiar los valores de Config. No cambies los títulos de Facturas: el script busca cada dato por su columna.

## Pestaña Facturas

Una fila por factura. Si el PDF trae varios tipos de MWST, siguen siendo una sola fila: los tipos van juntos en la columna G.

| Columna | Título | Qué es |
| --- | --- | --- |
| A | Fecha de recepción | Fecha y hora del correo, no la de la factura. |
| B | Remitente | Quien envió el correo. |
| C | Proveedor | Quien emitió la factura, tal como lo leyó Gemini. |
| D | Fecha | Fecha de la factura. |
| E | Nº factura | Número de factura. |
| F | Neto | Base imponible, sin el impuesto. |
| G | Tipo MWST | Cada tipo, con su base y su impuesto si hay varios. Ejemplo: `8,1 % (neto 100,00, MWST 8,10); 2,6 % (neto 50,00, MWST 1,30)`. |
| H | MWST | Impuesto total. |
| I | Total | Total a pagar. |
| J | Moneda | CHF o EUR. Otra moneda deja la fila para revisar. |
| K | Confianza | De 0 a 1. Lo pone Gemini. Por debajo de 0,70 (o el umbral de Config) se marca. |
| L | Enlace al archivo | «Ver archivo» abre el PDF o la foto en Drive. |
| M | Revisar | Casilla. Marcada = hay que mirarla. Al quitarla, la fila deja de estar roja. |
| N | Motivo | Todas las razones que se cumplen, una por línea. Se queda aunque quites la casilla. |
| O | Idioma | Código que detectó Gemini: de, it, es, pt, fr o en. |
| P | Id interno | Oculta. Sirve para no cargar dos veces el mismo adjunto. No la borres ni la rellenes a mano. |
| Q | Vence | Día en que hay que pagarla. Gemini lo lee de la fecha de pago («Zahlbar bis», «scadenza»…) o lo calcula con el plazo («innert 30 Tagen»). Vacío si no aparece. Puedes escribirlo tú. |
| R | Pagada | Casilla. Viene marcada en tickets y recibos ya pagados. Márcala cuando pagues una factura y dejamos de avisarte. |
| S | Aviso de pago | Oculta. Guarda qué aviso se mandó ya (`proxima` o `vencida` y la fecha) para no repetirlo. |

La fila de títulos va fija. Neto, MWST y Total llevan formato de número con dos decimales (el aspecto, coma o punto, lo pone el idioma de la hoja: Archivo → Configuración). La confianza lleva dos decimales. Hay un filtro en la fila 1 para quedarte solo con las que tienen Revisar marcado.

La fila se pinta de rojo cuando la casilla Revisar está marcada. Lo hace una regla de formato condicional sobre `$M2` y, por si esa regla no aplica en tu idioma de hoja, también el propio script al escribir la fila y al marcar o desmarcar la casilla.

### Cuándo se marca Revisar

Se marcan **todas** las que cumplan, no solo la primera:

1. **No cuadra la suma.** Neto + MWST no da el total. El margen de serie es 0,05 (5 céntimos). Si falta uno de los tres importes, también se marca, porque no se puede comprobar.
2. **Tipo de MWST raro.** Cada tipo tiene que estar en la lista de Config (de serie 8,1, 2,6 y 3,8). El 0 % se marca siempre, con un texto que dice que puede ser una exención real o un fallo de lectura.
3. **Duplicado.** Ya hay una fila con el mismo proveedor, el mismo número y el mismo total (con el mismo margen de céntimos). El nombre se compara en minúsculas, sin acentos, sin espacios de más y sin la forma social del final: AG, GmbH, SA, S.A., Sagl, Sàrl, Lda, GmbH & Co. KG y otras parecidas. «Müller Holz AG» y «Muller Holz GmbH» cuentan como el mismo proveedor. Si falta el número, no se trata como duplicado. Si coinciden el proveedor y el número pero el total es otro, la fila sale como **posible corrección** y el motivo cita el total anterior: borra o corrige la fila que ya no vale para no contarla dos veces en el resumen.
4. **Falta la fecha o el proveedor.**
5. **Mes distinto.** La fecha de la factura no cae en el mismo mes que la fecha del correo. Se puede apagar con «Comprobar el mes» = NO. La zona horaria del proyecto es Europe/Zurich.
6. **Poca confianza o nota de duda.** Confianza por debajo del umbral (0,7), o una nota de Gemini que dice que algo no se lee o no está claro (también en alemán, italiano, portugués, francés o inglés). Una nota vacía, o una que dice que todo está bien, no marca por esto.
7. **Moneda.** No es CHF ni EUR, o no se ha detectado. Se aceptan formas como `Fr.`, `SFr.` o `€`.
8. **No se pudo leer.** Igual se añade la fila, con el enlace si el archivo llegó a Drive, y el motivo explica el fallo (clave ausente, archivo demasiado grande, Gemini rechazó el tipo, etc.).

## Pestaña Config

Dos columnas que importan: **Clave** y **Valor**. La tercera explica para qué sirve y `setup` la reescribe si actualizas el código. No borres las claves. Si vacías un valor, se usa el de serie.

| Clave | Valor de serie | Efecto |
| --- | --- | --- |
| Umbral de confianza | 0,7 | Por debajo de este número (de 0 a 1) se marca la fila. |
| Tolerancia de importe | 0,05 | Céntimos de diferencia que todavía cuadran. |
| Tipos MWST permitidos | 8.1, 2.6, 3.8 | Separados por comas. También vale `8,1; 2,6; 3,8`. El 0 % se marca aunque lo añadas. |
| Nombre de la carpeta | Facturas recibidas | Carpeta de Drive. Si le cambias el nombre, borra «Id de la carpeta» y ejecuta `setup`. |
| Correo de avisos | (vacío) | Si lo rellenas, te escribe cuando una pasada deje filas para revisar. |
| Avisar por correo | SI | SI o NO. |
| Avisar de vencimientos | SI | Cada mañana a las 8:00 manda al «Correo de avisos» las facturas sin pagar que vencen pronto o han vencido. |
| Días de aviso antes del pago | 3 | Antelación del primer aviso. Luego hay un segundo aviso el día después de vencer si sigue sin marcar «Pagada». |
| Modelo de Gemini | gemini-2.5-flash | No lo cambies si no sabes qué modelo quieres. |
| Máximo por pasada | 5 | Cuántas facturas se envían a Gemini como mucho en cada despertar (cada 5 minutos). |
| Máximo por día | 60 | Tope diario. Lo que no quepa se queda en Gmail y sigue al día siguiente. |
| Pausa entre facturas (ms) | 4000 | Espera entre llamadas. 4000 son 4 segundos. |
| Etiqueta procesadas | facturas-procesadas | Etiqueta de Gmail al terminar un correo. La búsqueda tiene que incluir `-label:` y este mismo nombre. |
| Etiqueta error | facturas-error | Etiqueta extra si alguna factura del correo no se pudo leer. |
| Búsqueda de Gmail | `in:inbox has:attachment -label:facturas-procesadas` | Qué correos se miran. |
| Comprobar el mes | SI | SI o NO. |
| Tamaño mínimo de imagen | 25000 | Por debajo de estos bytes, una imagen se ignora. Un PDF no se ignora por ser pequeño. |
| Tamaño máximo (MB) | 7 | Por encima, se guarda en Drive si se puede y no se envía a Gemini. La fila queda para revisar. |
| Intentos si Gemini falla | 3 | Reintentos ante un 429 o un error 5xx. La espera se dobla cada vez (2 s, 4 s, 8 s). |
| Pensamiento de Gemini | 0 | Déjalo en 0. Si un modelo futuro lo rechaza, pon 128. |
| Id de la carpeta | (lo rellena setup) | No lo borres salvo que quieras otra carpeta. |
| Id de la hoja | (lo rellena setup) | Id de esta hoja. En una copia, `setup` lo actualiza. |

«Revisar configuración», en el menú, enseña los valores que de verdad se están usando y dice si la clave está guardada, sin mostrarla.

## Pestaña Registro

| Columna | Qué es |
| --- | --- |
| Fecha | Cuándo se anotó. |
| Nivel | INFO, AVISO o ERROR. |
| Detalle | Qué pasó, en una frase. |

Una pasada sin facturas nuevas no escribe aquí (solo en el registro de ejecuciones del editor), para no llenar la hoja cada 5 minutos. Los errores, los avisos de cupo y las facturas leídas sí.

Puedes borrar filas viejas del Registro cuando quieras. No borres la fila de títulos.
