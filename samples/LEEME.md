# Facturas de prueba

Las cinco son **inventadas**. No existen las empresas, el IBAN es falso y no hay que pagar nada. Cada PDF lo dice en la primera línea.

Sirven para reenviarlas a la cuenta de Gmail y ver qué hace el script. Están fechadas en noviembre de 2026. Si las pruebas en otro mes, la columna Revisar también avisará del mes: es la regla «mismo mes que la recepción». La de Keller, además, trae el total mal a propósito.

| Archivo | Idioma | Qué lleva | Qué debería pasar si Gemini la lee bien y estás en noviembre de 2026 |
| --- | --- | --- | --- |
| `factura-de-mueller-holz.pdf` | Alemán | Müller Holz AG, nº 2026-0142, neto 1.000,00, MWST 8,1 % = 81,00, total 1.081,00 CHF | Sin marcar |
| `factura-it-rossi-tessuti.pdf` | Italiano | Rossi Tessuti Sagl, nº FT-88, imponible 250,00, IVA 2,6 % = 6,50, totale 256,50 CHF | Sin marcar |
| `factura-es-garcia-suministros.pdf` | Español | García Suministros SA, nº F-2026-77, base 450,00, IVA 8,1 % = 36,45, total 486,45 CHF | Sin marcar |
| `factura-pt-silva-cafe.pdf` | Portugués | Silva Café Lda, nº PT-19, dos tipos: 100,00 al 8,1 % y 50,00 al 2,6 %. Líquido 150,00, impuesto 9,40, total 159,40 CHF | Sin marcar. En Tipo MWST tienen que verse los dos tipos |
| `factura-de-keller-error.pdf` | Alemán | Keller Druck GmbH, nº KD-500, neto 500,00, MWST 8,1 % = 40,50, pero el total pone 999,00 en vez de 540,50 | Marcada, porque la suma no cuadra |

Para generarlas otra vez: `node scripts/generar-muestras.js`.
