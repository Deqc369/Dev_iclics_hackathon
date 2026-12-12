// What the page keeps where, said out loud.
//
// The rulebook has 24 parameters, and the contract enforces 3 of them. Saying
// that only in the README would be a footnote nobody reads, so it is a block in
// the app, next to the rulebook it is talking about.

/** The compact, honest split: what the chain reads and what only the book does. */
export function ChainBookPanel() {
  return (
    <section className="card" aria-labelledby="chain-book-heading">
      <header className="card-head">
        <h2 id="chain-book-heading">Qué queda en la cadena y qué queda en el libro</h2>
        <p className="muted">
          La cadena hace cumplir tres parámetros del reglamento. Todo lo demás vive en este
          navegador y la cadena no lo lee ni lo puede hacer cumplir.
        </p>
      </header>

      <div className="row">
        <div className="grow">
          <h3 className="roster-title">En la cadena (lo verifica el contrato)</h3>
          <ul className="issues">
            <li className="issue">
              <strong>Socios</strong> — las llaves <code>members</code>: quién está y quién
              puede firmar. Sin llave no hay voto ni turno en la cadena.
            </li>
            <li className="issue">
              <strong>Cuota</strong> — <code>contribution</code>: lo que aporta cada socio en
              cada ronda. Debe ser mayor que cero.
            </li>
            <li className="issue">
              <strong>Comisión del organizador</strong> — <code>commission_bps</code>: con
              tope de 10% del pozo, fija desde la creación.
            </li>
          </ul>
        </div>
        <div className="grow">
          <h3 className="roster-title">En el libro (este navegador, este reglamento)</h3>
          <ul className="issues">
            <li className="issue">
              Los otros <strong>21 parámetros</strong>: mora, préstamos, tasas, fechas,
              reparto, modalidad y días de gracia.
            </li>
            <li className="issue">
              Los <strong>nombres, cédulas y teléfonos</strong> de los socios, y la tasa de
              cambio que ustedes declaran.
            </li>
            <li className="issue">
              Si algo del libro se incumple, se arregla entre ustedes: el contrato no lo mira.
            </li>
          </ul>
        </div>
      </div>

      <p className="muted small">
        El orden de los turnos también va en la cadena, en el dato del contrato: es la única
        regla de turno que el contrato verifica en cada cobro.
      </p>
    </section>
  );
}
