# Recorrido E2E — cómo verlo

Tres formas, la misma grabación. Esta versión es la de la app **v3**: cabecera con
marca, selector de idioma y de tema por iconos, reglamento en seis pasos, enlace
para compartir, billetera de demostración, estado on-chain y la pausa de
contracts-library.

- **`recorrido.mp4`** — el recorrido completo, grabado del navegador; se puede
  adelantar y retroceder con cualquier reproductor.
- **`index.html`** — el mismo recorrido con barra de progreso, capítulos
  clicables y flechas ← →. Abrelo con doble clic: no necesita servidor.
- **`frames/`** — las 24 capturas sueltas, por si querés citar una en un README
  o en el pitch.

Cada paso trae un título y una línea que explica **qué demuestra**, no qué se ve.
El orden de los pasos está en `manifest.json`; el reproductor se construye desde
ese archivo.

## Qué cubre

| Bloque | Pasos | Qué se prueba |
|---|---|---|
| Marca, idioma y tema | 1–4 | La interfaz completa cambia de idioma (`lang="es"`/`lang="en"`) y de tema, y la preferencia queda guardada |
| Reglamento | 5–12 | Resumen del libro, lista de socios con el error por fila, sorteo de turnos, cuota en pesos con tasa declarada, mora, préstamos, cierre y revisión |
| Compartir | 13 | Enlace `#natillera=<base64url>` con reglamento y roster, más exportar/importar JSON |
| Contrato vs. libro | 14 | Tres parámetros on-chain contra los otros 21 del libro; el orden de turnos sí vive en el datum |
| Billetera | 15–16 | Aviso de la firma de demostración y conexión con el key hash real |
| Estado on-chain | 17 | Ronda, plazo, pozo, quién pagó y quién cobró, con un aporte real en preprod |
| Pausa | 18 | La instancia Settings de contracts-library, leída por su NFT: sin pausa |
| Acciones | 19 | Aportar, cobrar, reordenar, cerrar y cancelar con el motivo que da la librería off-chain |
| Causísticas | 20–21 | Seed inválido explicado y natillera cerrada (token quemado) |
| Crear y auditoría | 22–23 | Formulario de creación lleno desde el libro y el registro local de acciones |

## La natillera de la grabación

Todo contra **`cardano-preprod`**, con datos reales. La natillera v3:

| | |
|---|---|
| Seed UTxO | `8ca7af820f30dd3eb6f0464ee0d2a43bba9a4561b99442257a940af6762fcda3#3` |
| Policy del token de estado | `74b8ff2a99218e3ff6dbd4dea2c863e4facefd4a34c4718e219968f36e6174696c6c65726133` |
| Dirección del estado | `addr_test1wr9jmn2ttjpgkq9a9kzuh92a79k842z6mp5ylzs5yytnvqg6rqatf` |
| Organizador | `902fd74faed8d85d0d70d96dd50b0b0577414ed6fd3acb95c3232da9` |
| Aporte real del organizador | `2b9e8db2df1d977c00e483ee6da493bff5dc7dabde614aa708df8fbf2030f0d6` |
| Socios / cuota / comisión | 3 / 5 ADA por ronda / 0 bps |
| Ronda en la grabación | 1 de 3, con 1 de 3 aportes |

La instancia de Settings que el validador lee antes de pagar un cobro:

| | |
|---|---|
| Policy del NFT | `b293dcb25b036748ef53e09106843d3997b171a14631115f9b97c43c` |
| Asset name | `73657474696e6773` (`settings`) |
| Dirección | `addr_test1wzef8h9jtvpkwj8020sfzp5y85ue0vt359rrzy2lnwtug0qr80w4m` |
| Estado en la grabación | sin pausa |

La natillera cerrada del paso 21 es el seed
`c1943ed1fe96eb47a282180a357680b1f2dbeff6269a039367747c5d70729d92#1`: el token
se quemó y la página lo dice. Es la prueba de una corrida completa.

## Lo que la grabación **no** prueba, dicho sin adornos

1. **Cobrar, cancelar y cerrar no se ejecutan en cámara.** Las tres necesitan
   firmas de otros socios (o el plazo vencido), y esta sesión solo tiene la llave
   del organizador. Están cubiertas por los tests, por la corrida v1 documentada
   en el README y por la natillera cerrada del paso 21.
2. **Crear se muestra listo, no se envía.** El formulario del paso 22 queda con
   las tres llaves del libro y el botón habilitado; la creación real se ejercitó
   en corridas anteriores y su gate (solo declarar éxito cuando el estado ya se
   puede leer) está fijado por tests.
3. **Las otras 21 reglas del reglamento no están en la cadena.** Mora, préstamos,
   tasas, reparto y liquidación son libro contable: la app los configura, los
   advierte y los guarda, pero el contrato no los mira.
4. **La firma de demostración no es una billetera.** Firma con una llave guardada
   en la configuración de la página, así que cualquiera que la lea puede usarla;
   se niega a trabajar en mainnet. Un despliegue real usa CIP-30.
5. **El registro de acciones es local.** Vive en este navegador y nadie fuera de
   él lo verifica; se dice en la propia página.

## Cómo se regeneró

La app se sirvió en `localhost:5173` con el servidor de desarrollo, a 1400×875.
Las capturas salen de la aplicación real y el video es la grabación de esa misma
sesión de navegador. El manifiesto (`manifest.json` y `manifest.js`) es lo único
que hay que tocar para reordenar, renombrar o agregar un paso; el reproductor se
construye desde él.
