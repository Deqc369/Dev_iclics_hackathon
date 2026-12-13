# Guion — llamada de pitch, 20 minutos

Documento de trabajo para el equipo, no para el jurado. Si entrás al shortlist,
tenés 20 minutos grabados y después preguntas. Esto es lo que se dice, en qué
orden, quién lo dice y qué se muestra en pantalla.

**Regla que ordena todo el guion:** cada bloque termina con una prueba, no con
una promesa. El jurado ya vio decenas de "vamos a revolucionar los pagos"; lo
que no vio es un contrato que devuelve la plata cuando alguien deja de pagar.

## Reparto

Tres personas, tres funciones. Si alguno no puede, el guion sigue igual: cada
bloque lo puede decir cualquiera que haya leído su parte.

| Quién | Rol en la llamada | Bloques |
|---|---|---|
| **Daniel** | Conduce, problema y negocio. Es quien responde las preguntas de rentabilidad | 1, 4, 7, preguntas |
| **Valentina** | Producto y demo. Maneja la pantalla; es la voz de la familia que usa la natillera | 2, 5 |
| **Santiago** | Técnica y seguridad. Sólo habla de lo que puede probar | 3, 6 |

Nadie interrumpe. Si alguien se traba, el que conduce toma la palabra con una
frase de enlace: *"y justamente por eso el contrato hace X"*.

## El guion, minuto a minuto

### 0:00 – 0:40 · La frase que abre

**Dice Daniel.** Con la portada del deck en pantalla. No empieces con el nombre
del equipo ni con "gracias por la oportunidad".

> "Ocho de cada diez colombianos han estado en una natillera. Funciona con un
> cuaderno y con la palabra de alguien. Nosotros no le quitamos la natillera a
> la familia: le quitamos el cuaderno. La plata vive en un contrato, y el
> contrato no puede desaparecer con la gente."

Pausa de dos segundos. Que entre.

### 0:40 – 4:00 · El problema, con nombre y apellido

**Dice Daniel.** Deck en la diapositiva `01 / The problem`.

Tres cosas, en este orden:

1. **Cómo funciona hoy.** Diez personas, una cuota cada quince días, cada ronda
   una persona se lleva el pozo. El organizador lleva el cuaderno.
2. **Qué falla.** No es la desconfianza abstracta: es que el que cobra primero
   no tiene nada en juego, y que si alguien deja de pagar en la ronda tres, los
   ocho que faltan quedan colgados. El cuaderno resuelve eso **con presión
   social**, y la presión social no funciona por WhatsApp a los dos meses.
3. **Por qué nadie lo ha arreglado.** Porque una natillera de ocho personas no
   le genera un peso a un banco. El costo de coordinación es exactamente lo que
   un contrato elimina.

No digas "mercado de USD X". No lo sabemos y no hace falta: **el producto que
reemplazás ya existe en cada cuadra**.

### 4:00 – 7:00 · Qué construimos

**Dice Valentina.** Deck en `02 / What it is`.

> "Una natillera es un solo objeto en la cadena: un UTxO con el padrón, el orden
> de turnos, la ronda y quién pagó. Cuatro acciones: aportar, cobrar, reordenar
> y cerrar. Y una quinta que casi nadie tiene: cancelar."

Tres frases que hay que decir sí o sí:

- **La plata nunca pasa por manos de una persona.** El organizador no tiene
  ningún camino para tocar el pozo. Su poder es el orden de la cola, y una
  comisión con tope del 10 % que no puede subir después de crear.
- **El sorteo no lo hace el organizador.** Cada socio manda 32 bytes con su
  primera cuota y el orden se calcula **dentro del validador**. Nadie puede
  elegir su turno, y cualquiera puede recalcularlo.
- **Si alguien deja de pagar, el plazo vence y la ronda se cancela.** Cada uno
  recupera lo suyo y se quema el token. Nadie queda con la plata trabada.

### 7:00 – 10:30 · La demo, en vivo o grabada

**La maneja Valentina. Es el bloque que gana o pierde la llamada.** Si el
frontend está publicado, en vivo; si no, `docs/demo/recorrido.mp4` y decís que
es la app real contra preprod.

Secuencia exacta, sin improvisar:

1. **Pegar la lista de socios** — "Ana, Beto, Caro con su cédula y su llave".
   Que se vea la tabla de lo que entendió, cada fila corregible.
2. **La cuota en pesos** — escribís `45.000` y aparece `= 10.00 ADA`. Decís:
   *"la tasa la escribe el usuario; la app no la inventa"*.
3. **Cobrar con la ronda incompleta** — el botón está bloqueado y dice, en
   palabras de la app, que *el orden de los turnos todavía no se sorteó: el
   contrato lo sortea cuando los 3 socios completan la primera ronda*. Leélo en
   voz alta: **eso es el contrato explicando por qué no**.
4. **Un aporte real desde el navegador** — el estado pasa a `1 de 3` y el
   registro guarda el hash `2b9e8db2…0f0d6`. Los tres aportes y el cobro
   necesitan las firmas de los otros socios; se muestran los hashes de la corrida
   documentada en el README, no se finge en cámara.
5. **La salida de C1** — la natillera cerrada del paso 21 (token quemado) prueba
   el final de una corrida completa. La cancelación con plazo vencido está en el
   README con su transacción `87c1354b…`: 22,5 ADA de vuelta a cada aportante y
   el token quemado.

Cerrá el bloque con esta frase, mirando a la cámara:

> "Todo lo que acaban de ver pasó en la red de pruebas de Cardano. Los hashes
> están en el README."

### 10:30 – 13:00 · Por qué es seguro

**Dice Santiago.** Deck en `03 / Why it is safe`.

No vendas seguridad: contá un defecto.

> "Hicimos una auditoría interna con un revisor independiente. Encontró que un
> dato forjado podía pagar un turno y borrar la historia. Lo arreglamos
> revalidando el dato completo en **cada** gasto, y los catorce casos del
> hallazgo son hoy tests que fallan si alguien lo reabre."

Después, los tres números: **111 checks** de Aiken, **15 invariantes**, **154
tests** off-chain. Y la frase que te separa:

> "Tres defectos sólo los encontró la cadena, ninguno un test. Por eso probamos
> en preprod antes de creerle al build verde."

### 13:00 – 15:30 · El negocio

**Dice Daniel.** Deck en `04 / What it costs`.

> "Entrar es gratis. Cobrar es optativo. El organizador elige su comisión al
> crear: 0 % por defecto, con tope de 10 %. La ruta de ingresos es 1–2 % del
> pozo por ronda cuando el grupo la acepta, más un plan de recordatorios y
> seguro de cobrador para grupos que ya operan con plata real."

Y la parte que los jurados de negocio quieren oír, sin adornos:

> "Una natillera promedio mueve entre 5 y 15 millones de pesos al año. Un 1 %
> son 50 a 150 mil pesos por grupo. No es un negocio de márgenes: es un negocio
> de volumen, y el volumen ya existe, sin app."

### 15:30 – 18:00 · Por qué Cardano, y qué sigue

**Dice Daniel, apoyado por Santiago.** Deck en `05 / Why Cardano` y `08 / The ask`.

- **Un UTxO es el club entero.** Un objeto de estado, una ronda, un turno. La
  cuenta no necesita coordinar nada global.
- **Dos clubes son dos UTxOs.** No hacen cola uno detrás del otro.
- **Las fees quedan por debajo de lo que se mueve**, así que aportar 10 ADA
  tiene sentido. Un fee porcentual habría matado las natilleras chicas.
- **Por qué ahora:** `cardano-init` y `ContractsLibrary` bajaron el costo de
  armar esto de meses a días — el mismo motivo por el que este hackathon existe.

Los 90 días: auditoría externa, tres pilotos con grupos reales, y la pausa de
emergencia ya integrada por ContractsLibrary, que hoy es lo único que separa
"demo sólida" de "producto que una familia puede usar sin miedo".

### 18:00 – 20:00 · Cierre

**Una sola frase, sin "gracias".**

> "El cuaderno de la natillera tiene cien años. Lo que faltaba era que alguien
> más que el organizador pudiera leerlo."

## Las cinco preguntas difíciles

| Pregunta | Respuesta |
|---|---|
| **"¿Por qué no lo hace un banco?"** | Porque una natillera de ocho personas no le genera un peso. El banco necesita 200 clientes por sucursal; nosotros necesitamos ocho personas que ya se conocen |
| **"¿Y si la mitad no paga?"** | Ése es el hallazgo C1 de nuestra auditoría y está resuelto: plazo por ronda y redenominador `Cancelar`. Lo probamos en preprod: dos aportaron, el plazo venció, cada uno recuperó lo suyo y el token se quemó |
| **"¿Es legal? ¿No es captación ilegal?"** | Es un acuerdo entre personas que se conocen, sin promesa de rendimiento fijo. La app advierte cuando el grupo pasa de 20 socios y no permite prometer tasas. No custodiamos plata de nadie: el contrato no es una entidad |
| **"¿Esto escala? El fee es muy chico"** | No escala por margen, escala por grupos. Y el costo marginal de un grupo nuevo es una transacción: no hay sucursal, no hay cobrador, no hay mora que perseguir |
| **"¿Qué pasa si hay un bug?"** | Por eso la pausa de emergencia de ContractsLibrary: congela los cobros, nunca los aportes ni la cancelación. Una pausa que atrapa plata es peor que el bug |

Si no sabés una respuesta, la frase es: *"no lo probamos todavía, y preferimos
decirlo antes que inventarlo"*. Eso suma, no resta.

## Lo que no se hace

- **No leer las diapositivas.** El deck es apoyo; si lo leés, el jurado lee
  mientras hablás y deja de escucharte.
- **No decir "revolucionario", "sin fricción", "ecosistema".** Ni una vez.
- **No prometer mainnet ni usuarios.** No los tenemos.
- **No mostrar código** salvo que lo pidan. Si lo piden, mostrá el spec con los
  15 invariantes: es más impresionante que 900 líneas de Aiken.
- **No hablar más de 40 segundos seguidos sin mostrar algo.**

## Chuleta de una página

```
0:00  Ocho de cada diez colombianos... le quitamos el cuaderno
0:40  Problema: el primero que cobra no arriesga nada
4:00  Un UTxO, cuatro acciones, una quinta: cancelar
7:00  DEMO: lista → pesos → cobro bloqueado → aporte real → cerrada
10:30 Auditoría: el bug del dato forjado, I11, 111 checks
13:00 0% para entrar, 1-2% optativo, 50-150 mil por grupo al año
15:30 Un UTxO es el club / dos clubes no hacen cola / fees bajo el monto
18:00 El cuaderno tiene cien años; faltaba que otros pudieran leerlo
```
