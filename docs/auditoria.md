# Auditoría — natillera on-chain

Revisión del contrato desplegado en preprod, del off-chain y de la aplicación, desde
tres sombreros: seguridad de blockchain, integridad financiera y la práctica real de una
natillera colombiana. No es una lista de buenas prácticas: cada hallazgo se refiere a una
línea o a una decisión concreta de este repositorio.

**Alcance.** El código actual es **v3** (token de estado `natillera3` y `Cobrar`
condicionado por contracts-library `Settings`): `on-chain/validators/natillera.ak`,
`on-chain/validators/state_token.ak`, `on-chain/lib/natillera_helpers.ak`,
`off-chain/src/natillera.ts`, `frontend/src/**`, y el despliegue documentado en el README.
El hash de script v1 `521e4fc8…49b6b` sólo aparece aquí como contexto histórico, no es el
hash desplegado hoy.

**Método.** Lectura del código y de los checks del validador en el commit auditado, corrida
real en `cardano-preprod` (creación, tres aportes, tres cobros, cierre), y revisión
independiente previa que ya encontró y cerró un agujero de forja de datum (invariante I11).

**Fecha.** 12 de diciembre de 2026. Este documento es el resultado de la auditoría, no un
plan de marketing: cada hallazgo lleva su estado en la tabla de abajo, que es la fuente de
verdad. Los críticos se cerraron en v2.

---

## Estado tras la implementación

Esta sección se agregó después de la revisión, para que el documento no envejezca mintiendo. Cada hallazgo tiene ahora un estado y, cuando se cerró, la evidencia.

| Hallazgo | Estado | Evidencia |
|---|---|---|
| **C1** impago que traba el pozo | **Cerrado en v2** | `deadline` por ronda y redenominador `Cancelar` con `validity_range`. Probado en preprod: crear, aportar 2 de 3, vencer el plazo, cancelar → 22,5 ADA a cada aportante, token quemado (`87c1354b…`). El tercero nunca pagó y el pozo no quedó trabado |
| **C2** sorteo no verificable | **Cerrado en v2** | compromiso-revelación dentro del validador: cada socio aporta 32 bytes con su primera cuota y el orden se calcula al completarse la ronda 1. Función de orden documentada y con vectores fijos en tests de ambos lados |
| **A1** mayoría mueve turnos | **Cerrado en v2** | `Reordenar` sólo en la ventana en que el orden existe (ronda 1 completa, nada cobrado), y firma de todo socio cuya posición cambie |
| **A2** dos verdades del padrón | **Cerrado (spec)** | invariante I15: `members` es el padrón; el número del libro es recordatorio de captura y nunca configuración |
| **A3** sin colateral | **Cerrado en v2** | `bond` por socio, pagado con la primera cuota, devuelto en `Cerrar`; quien no paga la ronda abierta lo pierde en el reparto de `Cancelar` |
| **A4** la llave viajaba en el bundle | **Cerrado** | `tools/provider-proxy.mjs` + `just proxy`: la llave queda en la máquina, el navegador usa `VITE_PROVIDER_PROXY`. Verificado: GET 200, POST 405, ruta fuera de forma 403 |
| **M1** firma de demostración en producción | **Cerrado** | el build de producción **falla** si `VITE_DEMO_MNEMONIC` está definida, comprobado con el mensaje real |
| **M2** reglamento sólo local | **Cerrado** | link compartible `#natillera=<base64url>` con el reglamento y la lista, validado al abrirlo con reporte por campo y por fila |
| **M3** sin motor contable | **Cerrado** | `off-chain/src/book.ts`: mora con gracia y tope, amortización con interés truncado, abonos mora→interés→capital, liquidación con las dos reglas de reparto y conservación aseverada. 38 tests |
| **M4** sin auditoría por usuario | **Cerrado** | registro local por acción (quién, qué, cuándo, por qué), visible y exportable, con la aclaración de que es libro y no cadena. Verificado en el navegador: tras cargar el estado, la clave `natillera.audit.v1` existe con 400 bytes y el panel muestra 1 entrada. La primera verificación había dado 0 porque se hizo sobre una página anterior a la recarga con el cableado |
| **M5** un solo firmante | **Aceptado** | es una consecuencia del modelo eUTxO: cada socio firma lo suyo. El tesorero que recoge la plata no tiene forma de firmar por otro, y eso es correcto, no un defecto |
| **M6** sin versionado | **Cerrado en v2** | el asset name del token de estado es `natillera2` en v2; la v3 lo sube a `natillera3` y el spec lleva la tabla de versiones y migración |
| **B1** polvo del cierre al organizador | **Cerrado en v2** | `Cerrar` paga a cada socio su bono y sólo el resto al organizador |
| **B2** comisión inmutable | **Aceptado** | decisión de seguridad deliberada |
| **B3** token no transferible | **Aceptado** | con M6 el camino es una natillera nueva y una tabla de migración |
| **Pausa de emergencia (fase 2)** | **Cerrada en v3** | `Cobrar` lee `pause_protocol` de una referencia a contracts-library `Settings` y falla cerrado; aportar y cancelar siguen funcionando con la pausa puesta. Probado en preprod: aportes 3/3, pausa, cobro rechazado por el script (`c858a5ee…`), reanudar, cobro aceptado (`074ae2e4…`) |
| **B4** sin alertas | **Pendiente** | el plazo de la ronda ya vive en el datum, así que un job puede leerlo y avisar; no se implementó |
| **B5** interfaz mezclada | **Cerrado** | un diccionario de 455 claves por idioma, español por defecto, con selector persistido; un test exige que los dos diccionarios tengan exactamente las mismas claves |

Además, y porque lo pidió el dueño: **tema claro, oscuro y seguir al sistema**, persistido, con contraste 4.5:1 medido por un test en las dos paletas.

### Lo que la implementación dejó a la vista

Tres defectos que ningún test unitario vio y que sólo aparecieron construyendo transacciones reales contra preprod. Se documentan porque son la mejor evidencia de por qué esta auditoría insiste en probar en cadena:

1. **La tupla del compromiso se codificaba como `Constr 0`** cuando el blueprint dice que una tupla de Aiken es datos de tipo lista. Habría roto el primer aporte de cada socio.
2. **`contributed` se comparaba por posición** en la revalidación del datum, mientras el builder apila al final: el segundo aportante de una ronda era rechazado por el script. El primero pasaba porque la lista estaba vacía.
3. **Una dirección bech32 donde va un key hash** llegaba hasta Mesh y moría con un `INVALID_DATA` opaco, en vez de decir qué miembro estaba mal.

Los tres están arreglados y fijados con tests, incluido uno que usa al propio Mesh como oráculo en vez de comparar el codificador contra su propio decodificador.

### Deuda de testnet, declarada

Cuatro natilleras de intentos fallidos quedaron bajo scripts superados: 25 tADA cada una en preprod, inmovilizadas por hash de script viejo. En una red de prueba no vale nada y no afecta al entregable, pero se dice: quien audite el balance de esa dirección verá lovelace que no se puede gastar.

## Resumen

| Severidad | Cantidad | Estado |
|---|---|---|
| Crítica | 2 | **cerradas en v2** (C1, C2) |
| Alta | 4 | cerradas (A1, A2, A3, A4) |
| Media | 6 | cerradas salvo M5, que se acepta por el modelo eUTxO |
| Baja | 5 | 4 cerradas; **B4 es el único hallazgo pendiente** (B2 y B3 se aceptan) |

La conclusión corta: en la v1, el contrato cumplía lo que promete para un grupo que paga y
no tenía defensa para el caso en que alguien deja de pagar. **La v2 cerró ese caso (C1: plazo
por ronda y `Cancelar`)**, y el estado de la tabla de arriba es el que manda: hoy no queda
ningún hallazgo crítico abierto, sólo B4 (alertas).

---

## Críticos

### C1 — Un socio que deja de aportar bloquea el pozo para siempre

`on-chain/validators/natillera.ak`, `collect()`: exige
`length(current.contributed) == length(current.members)` y que **cada** miembro esté en la
lista. `Cerrar` exige `round > length(members)`. No hay redenominación, ni expulsión, ni
tiempo límite, ni camino de salida.

Consecuencia: si un socio no aporta una ronda, esa ronda nunca se cobra, las siguientes
nunca empiezan, `Cerrar` nunca es alcanzable y **el pozo queda bloqueado indefinidamente**.
No es un riesgo teórico: basta con que una persona se quede sin trabajo, se enferme o se
enoje. Es exactamente el escenario que la natillera tradicional resuelve con presión social,
y el contrato lo eliminó sin reemplazarlo.

Diseño propuesto (no implementado — ver *Por qué no está arreglado*):

- Campo `deadline` en el datum: un límite por ronda, fijado al crear.
- Redenominador `Cancelar` habilitado cuando `now > deadline` y la ronda no está completa:
  devuelve a cada aportante **su** aporte exacto (no el pozo), quema el token de estado y
  cierra. Nadie gana, nadie pierde más de lo que puso.
- Alternativa más suave: `Reemplazar { saliente, entrante }` con firma del saliente y del
  organizador, y el saliente recibe de vuelta su capital; el entrante hereda el turno.

Costo: cambio de validador (nuevo script hash), `spec`, off-chain, tests y redespliegue.

### C2 — El sorteo de turnos es off-chain y por lo tanto no es verificable

`frontend/src/members.ts`, `crypto.getRandomValues`: el orden se sortea en el navegador del
organizador y viaja como parámetro en la creación.

Consecuencia: el organizador puede sortear en privado hasta obtener el orden que le
conviene, y presentar el resultado como azar. Los demás no tienen forma de comprobarlo. Es
el punto donde la natillera on-chain todavía depende de la buena fe de una persona — es
decir, exactamente lo que el proyecto dice eliminar.

Diseño propuesto: compromiso-revelación. Al crear, se guarda
`compromiso = hash(semilla_del_organizador || n)`; cada socio aporta su propia semilla en su
primer aporte; al completarse la ronda 1 el orden se calcula como
`hash(todas_las_semillas || compromiso)` dentro del validador, y la transacción que lo
calcula lo escribe en el datum. Nadie puede elegir el resultado y cualquiera puede
recalcularlo.

---

## Altos

### A1 — El organizador con mayoría puede mover turnos futuros

`reorder()`: exige la firma del organizador más `2 * approvals > member_count`. Los turnos ya
cobrados quedan clavados, pero los futuros se pueden permutar.

Consecuencia: con un grupo de 3, dos firmas bastan. El organizador y un aliado pueden
adelantar el turno de un tercero y retrasar el de otro sin su consentimiento. En una
natillera familiar eso es una decisión social, no una regla; en el contrato es una
capacidad sin límite.

Mitigación propuesta: permitir el reordenamiento sólo **antes** de la primera ronda, o
exigir unanimidad, o exigir que el miembro movido firme.

### A2 — `Número de socios` es un parámetro del libro, no de la cadena

`members` en el datum es la lista real de llaves. El campo `socios` del reglamento es una
expectativa y la app avisa cuando no coincide, pero **el reglamento no puede cambiar el
contrato**. Un usuario que configura 10 socios y crea con 3 queda con dos verdades.

Mitigación propuesta: derivar el campo del largo de `members` al leer, y usarlo sólo como
recordatorio en la captura, nunca como configuración.

### A3 — Sin colateral: el primero que cobra no tiene nada en juego

No hay depósito de garantía. Quien recibe el pozo en la ronda 1 puede desaparecer y su
exposición es cero; los demás quedan con la C1 encima.

Mitigación propuesta: depósito obligatorio por miembro, devuelto en `Cerrar` sólo a quien
haya aportado todas las rondas. Es la versión on-chain del "que se comprometa con algo".

### A4 — La aplicación depende de una llave de lectura que queda pública

`VITE_PROVIDER_KEY` viaja dentro del bundle. Hoy es una llave de un recurso gratuito de
Demeter, con límite de tasa; si alguien la abusa, la lectura de la demo se cae.

Mitigación propuesta: proxy mínimo de lectura (una función serverless que firme la llamada al
proveedor) y que el navegador nunca vea la llave. Mientras no exista, la llave debe ser un
recurso desechable y no la del CLI.

---

## Medios

### M1 — La firma de demostración es una llave en el bundle
`VITE_DEMO_MNEMONIC` permite firmar desde la página. Se niega a mainnet, avisa que cualquiera
que lea la página puede usarla, y sólo aparece cuando no hay billetera CIP-30. Es aceptable
para una demo y **no debe existir en producción**: el build de producción debería fallar si
la variable está presente.

### M2 — El reglamento vive en `localStorage`
Un solo navegador, un solo dispositivo. La familia no comparte el documento; el export
manual es la única salida. Mitigación: anclar el JSON en un almacenamiento compartido
(IPFS con CID en el datum, o el backend propio) y firmarlo con la llave del organizador.

### M3 — No hay motor de mora, amortización ni liquidación
El reglamento configura multa por día, tasa y reparto; nada de eso se calcula. Un tesorero
que use la app hoy tiene que llevar las cuentas en una hoja aparte. **Implementado en esta
sesión** como motor puro (ver `docs/` y `off-chain/src/book.ts`): mora, tabla de
amortización y proyección de liquidación, con tests.

### M4 — Sin auditoría de acciones
No hay registro por usuario y acción. Para una natillera con revisor, la trazabilidad es la
mitad del valor. Mitigación: en el libro, cada asiento con fecha, actor y motivo.

### M5 — Un solo firmante en la interfaz
Cada socio necesita su propia billetera y su turno para aportar. La app no facilita que el
tesorero registre el pago de otro (que es como funciona una natillera real: alguien recoge la
plata). Con el modelo on-chain actual eso es correcto —cada uno firma lo suyo— pero deja
afuera el caso de uso más común.

### M6 — Sin ruta de actualización ni migración
El script es inmutable: un cambio de validador significa una dirección nueva y una natillera
nueva. No hay historia de migración ni forma de "seguir" una natillera versionada.
Mitigación: versión en el asset name del token de estado y una tabla de migraciones en el
libro.

---

## Bajos

### B1 — `Cerrar` es permissionless y paga el polvo al organizador
Correcto y deliberado: cualquiera puede finalizar. Conviene, igual, que el remanente vaya al
organizador con un tope explícito.

### B2 — `commission_bps` inmutable
Una vez creada, la comisión no cambia. Es una decisión de seguridad, no un olvido: un
organizador que puede subir su comisión tiene un incentivo por diseño. Queda dicho para que
nadie lo lea como falta de flexibilidad.

### B3 — El token de estado no se puede transferir
El `Mint` exige dirección de script y el spend exige continuidad, lo que está bien. Pero no
hay forma de mover una natillera a otro validador (ver M6).

### B4 — Sin alertas ni observabilidad
Si una natillera queda en la ronda 2 sin aportes, nadie se entera. Un job que lea el estado y
avise por correo o Telegram es media hora de trabajo y multiplica la utilidad percibida.

### B5 — El texto de la interfaz mezcla inglés y español
La captura del reglamento está en español; las tarjetas de wallet, seed y acciones siguen en
inglés. Es una inconsistencia de producto, no de seguridad.

---

## Lo que ya está bien, y conviene defender

Para que la auditoría no se lea como una lista de culpas:

- **El pozo no pasa por manos de nadie.** El organizador no tiene ningún camino para mover
  los aportes; su capacidad es el orden de la cola y una comisión con tope del 10%.
- **El cambio exacto.** `Cobrar` paga exactamente `cuota × miembros − comisión` y deja el
  cambio atado al script, con la renta que el datum necesita. Esto se descubrió contra la
  cadena, no en un test.
- **I11 — revalidación completa del datum en cada gasto.** Cerró un agujero real: un datum
  forjado podía pagar un turno y borrar la historia. Los 14 testigos del hallazgo son tests
  que fallan si alguien lo reabre.
- **Token de estado one-shot** por gasto del seed, y **sin duplicados** en el padrón.
- **Todo lo que el contrato no hace, el libro lo dice.** La pantalla declara cuáles tres
  parámetros están en la cadena y cuáles 21 no. Es la propiedad más valiosa del sistema: no
  promete lo que no verifica.

---

## Por qué C1 y C2 no se arreglaron en la v1 (y qué cambió)

Se dejaron sin tocar en la v1 por disciplina de entrega, no por olvido. Los dos exigían tocar el validador y cambiar el
validador cambia el script hash, lo que cambia la dirección de estado y **deja huérfanas las
natilleras ya creadas**. Con un despliegue vivo y una entrega a horas, introducir un
redespliegue que no haya sido probado contra la cadena es el peor riesgo disponible.

La ruta correcta, en orden:

1. Congelar el diseño de C1 (deadline + redenominador `Cancelar`) y escribir los tests de
   invariante **antes** del código.
2. Implementar en una rama, con una natillera de prueba nueva y tres rondas simuladas
   incluyendo el impago deliberado.
3. Redesplegar como **versión 2**, con el asset name del token incluyendo la versión (M6), y
   mantener la v1 funcionando hasta que la v2 pase la corrida completa en preprod.

Eso es un día de trabajo con su prueba en cadena, no una tarde — y es exactamente lo que se hizo después: la v2 está implementada, con los checks de Aiken del commit auditado y la corrida de cancelación probada en preprod; la v3 añade la pausa de contracts-library. La v1 sigue desplegada y sus natilleras siguen siendo válidas para el script con que nacieron; la app apunta a la v3.
