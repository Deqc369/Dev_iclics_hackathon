# Entrega — qué enviar y dónde

Documento operativo, no de producto. Existe para que la entrega no dependa de la
memoria de nadie.

## 1. Formulario de entrega final (obligatorio)

Se publica en **https://alwaystrue.io/hackathon** y en el Discord. Mientras no
esté abierto, esa página muestra literalmente `FINAL FORM: LINK POSTED HERE WHEN
IT OPENS`. Plazo: **13 de diciembre, 18:00 UTC**.

Valores exactos a pegar:

```
Repository URL:   https://github.com/Deqc369/Dev_iclics_hackathon
Final commit SHA: <el SHA declarado en el mensaje de entrega>
Hosted frontend:  <la URL de Vercel/Netlify, si se publicó — campo opcional>
```

> Sólo se juzga **ese commit**. Cualquier cambio posterior no se toma en cuenta,
> salvo el PDF del pitch (§4).

## 2. Formulario de kickoff

```
https://docs.google.com/forms/d/e/1FAIpQLSegVWui6s4pAWd9X5dt6QIJjARy3jxmbyn_kNFPO9iVyn_aVw/viewform
```

Pide nombre del equipo, nombre y email de cada integrante, y la URL del repo.
Ventana original: 10 de diciembre, 12:00–23:59 UTC. Si no se envió, hay que
preguntar en el Discord: es el mecanismo con el que el organizador sabe qué repo
forkear.

## 3. Registro individual

Cada integrante, por separado, en **Luma** (`https://luma.com/nbz5nwo6`) y en el
**Discord** (`https://discord.gg/DFQgWhMYmy`). El equipo son tres personas: tres
registros.

## 4. Pitch

- Si el equipo entra al shortlist: presentación grabada de ~20 minutos el 15 de
  diciembre.
- Si no: el PDF tiene que estar en el repositorio **antes del 15 de diciembre,
  18:00 UTC**. Es el único cambio posterior a la entrega que se considera.
- Estado actual: `docs/pitch.pdf` ya está versionado.

El deck existe en dos idiomas y sale de una sola fuente:

| Archivo | Qué es |
|---|---|
| `docs/pitch.html` | deck en inglés, escrito a mano, con una clave `data-i18n` por cadena |
| `docs/pitch.i18n.json` | el español de cada clave |
| `docs/pitch.es.html` | **generado** — no se edita a mano |
| `docs/pitch.pdf` · `docs/pitch.es.pdf` | los dos PDF, 9 páginas cada uno |

Para cambiarlo: se edita `docs/pitch.html` y la clave nueva se agrega al JSON;
después `node tools/build-pitch.mjs` reescribe el deck en español y los dos PDF. Si
falta una clave en español, el build **falla** y nombra la clave y la diapositiva:
nunca cae en inglés en silencio. El deck en español se usa en la llamada; el
PDF en inglés queda en el repositorio.

## 5. Después

| Cuándo | Qué |
|---|---|
| 14 dic | Los jueces revisan y arman el shortlist (~20 equipos) |
| 15 dic | Presentaciones del shortlist |
| 20 dic 18:00 UTC | Se anuncian los ganadores |
| 28 dic 12:00 UTC | Verificar y reclamar el premio (KYC por correo desde IOG) |

No hay que enviar ningún correo para entregar. `contact@alwaystrue.io` es sólo
para preguntas.

## Verificación previa (ejecutada)

```
repo público                    HTTP 200 anónimo
SHA declarado en el remoto      HTTP 200
ramas                           sólo main
commits sin pushear             0
README.md · .env.example        versionados
docs/pitch.pdf · spec/          versionados
SECURITY.md · auditoria · demo  versionados
primer commit                   generado por cardano-init
just build · just test          verdes, e2e de devnet incluido en CI
validadores en preprod          v2 documentado con hashes y corrida
```
