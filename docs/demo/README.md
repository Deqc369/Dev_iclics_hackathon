# Recorrido E2E — cómo verlo

Tres formas, la misma grabación. Esta versión es la de la interfaz actual: cabecera con marca, selector de idioma y de tema por iconos, alerta de plazo leída del datum y natillera v2.

- **`recorrido.mp4`** — 24 segundos, seis pasos, una captura por paso. Se puede adelantar y retroceder con cualquier reproductor.
- **`index.html`** — el mismo recorrido con barra de progreso, capítulos clicables y flechas ← →. Abrelo con doble clic: no necesita servidor.
- **`frames/`** — las capturas sueltas, si querés citar una en un README o en el pitch.

Cada paso trae un título y una línea que explica **qué demuestra**, no qué se ve.

## Qué se grabó y en qué red

Todo contra **`cardano-preprod`**, con transacciones reales. La natillera de la grabación:

| | |
|---|---|
| Estado | `addr_test1wp0q28g2fn8rk5zknszduem68nflda9ntf3umz8n7q4jpps3nrljg` |
| Policy del token de estado | `5317b7d9afcfa191390fe84e3b687917deeb4c3b950a86d0206e91856e6174696c6c657261` |
| Creación (desde la app) | `f67d1bafedff16ed172c502c5a1661083006df2231f1457072fd7b6b9f00b957` |
| Estado de esa natillera | `addr_test1wp0q28g2fn8rk5zknszduem68nflda9ntf3umz8n7q4jpps3nrljg` |
| Aporte (app) | `1e8849f6081c5fdb3000764245c323c6b4327066f2eac228cb5f0e18d1eff38d` y `68e372b67f5338c2dc47c0deecd73da37a5e786b4b21a807f7a582d6efa6a94f` |
| Cobro (app) | avanza a la ronda 2, pozo de 5 ADA de renta restante |

## Lo que la grabación **no** prueba, dicho sin adornos

1. **Crear, aportar y cobrar se hicieron desde el navegador**, con transacciones reales en preprod. La creación pasó por el gate nuevo: la app se negó a declarar éxito mientras el estado no se pudiera leer, y el paso 10 lo muestra. Ese es el comportamiento buscado —un falso positivo silencioso costó una hora de trabajo—, con un costo de experiencia en proveedores lentos: hay que cargar el estado unos segundos después.
2. **Las otras 21 reglas del reglamento no están en la cadena.** Mora, préstamos, tasas, reparto y liquidación son libro contable: la app los configura, los advierte y los guarda, pero el contrato no los mira. Los pasos 4 y 5 lo muestran tal cual.
3. **La firma de demostración no es una billetera.** Firma con una llave guardada en la configuración de la página, así que cualquiera que la lea puede usarla; se niega a trabajar en mainnet. Un despliegue real usa CIP-30.
4. **No hay escena de cierre.** Cerrar exige tres rondas completas; el cierre está cubierto por los tests y por la corrida anterior en preprod, que es la natillera cerrada del último paso.

## Cómo se regeneró

Las capturas salen de la aplicación en `localhost:5173` con el servidor de desarrollo; el video se armó con `ffmpeg` a partir de las imágenes, cuatro segundos por paso. El manifiesto (`manifest.json`) es lo único que hay que tocar para reordenar, renombrar o agregar un paso: el reproductor se construye desde él.
