// The natillera's bookkeeping engine: the arithmetic the rulebook
// (docs/agent-administrador.md, §4–§6) configures but the chain does not know
// about. Late fees, loan interest, the amortization schedule and the December
// liquidation are off-chain bookkeeping — the on-chain contract only carries
// members, contribution, commission and turn order.
//
// Three deliberate choices:
//
//  * Money is an integer number of minor units; percentages are integer basis
//    points (100 basis points = 1%). No float ever holds money: every product
//    goes through BigInt and truncating division, so nothing rounds in the
//    bank's favour and the numbers a treasurer checks by hand are the numbers
//    the engine prints.
//  * Nothing here touches the chain. These are pure functions: no I/O, no
//    `node:fs`, safe to import in a browser. Building a transaction is somebody
//    else's job; the chain cannot validate a late fee or a profit share.
//  * Impossible input throws a sentence that names the problem (a negative
//    capital, a rate over 100%, a zero term). It never returns a silent zero
//    that would look like a correct answer.

/** A fixed fine can never exceed the contribution times this factor. */
export const MORA_TOPE_FACTOR = 3;

/** The longest loan term the schedule will build, in months (100 years). */
export const PLAZO_MAXIMO_MESES = 600;

// --- Validation ----------------------------------------------------------

/** One integer, or a sentence naming what is wrong. */
function entero(value: unknown, que: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Error(`${que} debe ser un número entero, sin decimales.`);
  }
  return value;
}

/** One integer that cannot be negative. */
function enteroNoNegativo(value: unknown, que: string): number {
  const numero = entero(value, que);
  if (numero < 0) throw new Error(`${que} no puede ser negativo.`);
  return numero;
}

/** One integer inside an inclusive range, with the reason in Spanish. */
function enteroEnRango(value: unknown, que: string, min: number, max: number): number {
  const numero = entero(value, que);
  if (numero < min || numero > max) {
    throw new Error(`${que} debe quedar entre ${min} y ${max}: ${numero} no es válido.`);
  }
  return numero;
}

/** Exact `a * b / divisor`, truncated, checked against the safe integer range. */
function mulDiv(a: number, b: number, divisor: number): number {
  if (a < 0 || b < 0) throw new Error("La aritmética del libro no acepta cantidades negativas.");
  const result = (BigInt(a) * BigInt(b)) / BigInt(divisor);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("El cálculo excede el rango de dinero que el libro puede representar.");
  }
  return Number(result);
}

/** Exact `a * b`, checked against the safe integer range. */
function multiplicar(a: number, b: number): number {
  const result = BigInt(a) * BigInt(b);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("El cálculo excede el rango de dinero que el libro puede representar.");
  }
  return Number(result);
}

// --- Mora (late fee) -----------------------------------------------------

/**
 * The rulebook's late-fee block, with the exact ids `frontend/src/reglamento.ts`
 * defines. `multaPorcentajeCuota` is in basis points of the contribution.
 */
export type MoraRules = {
  readonly multaPorDia: number;
  readonly multaPorcentajeCuota: number;
  readonly diasDeGracia: number;
};

/** How the fee was computed, so the caller can explain it. */
export type MoraBase = "fija" | "porcentaje" | "ninguna";

/** `{ dias, monto }` plus the cap and the explanation the caller shows. */
export type MoraResult = {
  /** Chargeable days, i.e. everything after the grace period. */
  readonly dias: number;
  readonly monto: number;
  /** The most this fee may ever be: `cuota * MORA_TOPE_FACTOR`. */
  readonly tope: number;
  /** True when `tope` was reached, so the caller can say so. */
  readonly limitada: boolean;
  readonly base: MoraBase;
  /** A sentence when the rulebook configures both kinds of fine, else null. */
  readonly aviso: string | null;
};

/**
 * The late fee for `diasDeAtraso` days on a contribution of `cuota`.
 *
 * The rulebook allows one fine: a fixed amount per day, or a percentage of the
 * contribution. Days inside `diasDeGracia` cost nothing. The fee is capped at
 * `cuota * MORA_TOPE_FACTOR` and the cap is returned.
 *
 * When the rulebook sets both, the fixed amount wins (the rulebook's warning
 * already flags the contradiction) and `aviso` carries the sentence.
 */
export function mora(regla: MoraRules, diasDeAtraso: number, cuota: number): MoraResult {
  const dias = enteroNoNegativo(diasDeAtraso, "Los días de atraso");
  const cuotaValida = entero(cuota, "La cuota");
  if (cuotaValida <= 0) throw new Error("La cuota debe ser mayor que cero para calcular la mora.");
  const multaPorDia = enteroNoNegativo(regla.multaPorDia, "La multa por día");
  const porcentaje = enteroEnRango(
    regla.multaPorcentajeCuota,
    "El porcentaje de la multa",
    0,
    10_000,
  );
  const gracia = enteroNoNegativo(regla.diasDeGracia, "Los días de gracia");

  const diasCobrables = Math.max(0, dias - gracia);
  const tope = multiplicar(cuotaValida, MORA_TOPE_FACTOR);

  if (diasCobrables === 0) {
    return {
      dias: 0,
      monto: 0,
      tope,
      limitada: false,
      base: "ninguna",
      aviso: null,
    };
  }

  // The fixed fine wins when both are set; the rulebook's own warning asks the
  // family which one applies and this engine does not guess twice.
  const aviso =
    multaPorDia > 0 && porcentaje > 0
      ? "El reglamento fija multa por día y porcentaje de la cuota a la vez: se aplica la " +
        "multa fija y se ignora el porcentaje. Confirme cuál acordó la asamblea."
      : null;

  let base: MoraBase = "ninguna";
  let bruto = 0;
  if (multaPorDia > 0) {
    base = "fija";
    bruto = multiplicar(multaPorDia, diasCobrables);
  } else if (porcentaje > 0) {
    base = "porcentaje";
    // Per-day percentage of the contribution, truncated per day, not at the end:
    // the borrower is never charged a fraction of a minor unit.
    const porDia = mulDiv(cuotaValida, porcentaje, 10_000);
    bruto = multiplicar(porDia, diasCobrables);
  }

  const limitada = bruto > tope;
  return {
    dias: diasCobrables,
    monto: limitada ? tope : bruto,
    tope,
    limitada,
    base,
    aviso,
  };
}

// --- Amortization --------------------------------------------------------

export type AmortizacionInput = {
  readonly capital: number;
  /** Monthly interest in basis points; 10000 = 100%, the legal ceiling here. */
  readonly tasaMensualBps: number;
  readonly plazoMeses: number;
};

export type FilaAmortizacion = {
  readonly mes: number;
  readonly saldoInicial: number;
  readonly interes: number;
  readonly abonoCapital: number;
  readonly cuota: number;
  readonly saldoFinal: number;
};

/** Interest on one outstanding balance, truncated (never rounded up). */
function interesDe(saldo: number, tasaMensualBps: number): number {
  return mulDiv(saldo, tasaMensualBps, 10_000);
}

/**
 * The balance left after `plazoMeses` payments of `cuota`, paying each month's
 * truncated interest first. Used to search the payment; 0 or less means the
 * loan clears inside the term.
 */
function saldoConCuota(
  capital: number,
  tasaMensualBps: number,
  plazoMeses: number,
  cuota: number,
): number {
  let saldo = capital;
  for (let mes = 0; mes < plazoMeses; mes += 1) {
    if (saldo <= 0) return saldo;
    const interes = interesDe(saldo, tasaMensualBps);
    saldo -= cuota - interes;
  }
  return saldo;
}

/**
 * The smallest constant payment that clears the capital inside the term. A
 * payment of `capital + first month's interest` always clears in one month, so
 * that is the upper bound of the binary search.
 */
function cuotaQueAmortiza(
  capital: number,
  tasaMensualBps: number,
  plazoMeses: number,
): number {
  let bajo = 1;
  let alto = multiplicar(1, capital) + interesDe(capital, tasaMensualBps);
  while (bajo < alto) {
    const medio = Math.floor((bajo + alto) / 2);
    if (saldoConCuota(capital, tasaMensualBps, plazoMeses, medio) <= 0) alto = medio;
    else bajo = medio + 1;
  }
  return bajo;
}

/**
 * The loan schedule: one row per month, interest on the outstanding balance
 * truncated, a constant payment, and a last row that absorbs the rounding
 * remainder so `saldoFinal` is exactly zero and the abonos sum exactly to the
 * capital.
 *
 * Interest is charged on the balance before the payment, which is the ordinary
 * reading of "interés sobre saldo". A rate of 0 is a valid interest-free loan.
 */
export function tablaAmortizacion(input: AmortizacionInput): FilaAmortizacion[] {
  const capital = entero(input.capital, "El capital");
  if (capital <= 0) throw new Error("El capital debe ser mayor que cero.");
  const tasa = enteroEnRango(input.tasaMensualBps, "La tasa mensual en puntos básicos", 0, 10_000);
  const plazo = enteroEnRango(input.plazoMeses, "El plazo en meses", 1, PLAZO_MAXIMO_MESES);

  const cuota = cuotaQueAmortiza(capital, tasa, plazo);
  const filas: FilaAmortizacion[] = [];
  let saldo = capital;

  for (let mes = 1; mes <= plazo; mes += 1) {
    const saldoInicial = saldo;
    const interes = interesDe(saldoInicial, tasa);
    // The last row pays whatever capital is left: it absorbs the remainder of
    // the truncating division, so the schedule closes at exactly zero.
    const abonoCapital =
      mes === plazo ? saldoInicial : Math.min(cuota - interes, saldoInicial);
    if (abonoCapital < 0) {
      throw new Error(
        "La tabla no cierra: la tasa y el plazo dejan una cuota que no cubre los intereses.",
      );
    }
    saldo = saldoInicial - abonoCapital;
    filas.push({
      mes,
      saldoInicial,
      interes,
      abonoCapital,
      cuota: interes + abonoCapital,
      saldoFinal: saldo,
    });
  }

  return filas;
}

// --- Payment split -------------------------------------------------------

export type AbonoInput = {
  readonly saldo: number;
  readonly interesPendiente: number;
  readonly moraPendiente: number;
  readonly monto: number;
};

export type AbonoResult = {
  readonly mora: number;
  readonly interes: number;
  readonly capital: number;
  /** What the payment had left after covering everything (never negative). */
  readonly sobrante: number;
  readonly moraPendienteRestante: number;
  readonly interesPendienteRestante: number;
  readonly saldoRestante: number;
};

/**
 * Split a payment in the order the rulebook mandates: late fees, then interest,
 * then capital. A payment that cannot cover the three stops where the money
 * runs out and reports what is still pending, so nothing is silently forgiven.
 */
export function aplicarAbono(input: AbonoInput): AbonoResult {
  const saldo = enteroNoNegativo(input.saldo, "El saldo");
  const interesPendiente = enteroNoNegativo(input.interesPendiente, "El interés pendiente");
  const moraPendiente = enteroNoNegativo(input.moraPendiente, "La mora pendiente");
  const monto = enteroNoNegativo(input.monto, "El pago");

  let restante = monto;
  const aMora = Math.min(restante, moraPendiente);
  restante -= aMora;
  const aInteres = Math.min(restante, interesPendiente);
  restante -= aInteres;
  const aCapital = Math.min(restante, saldo);
  restante -= aCapital;

  return {
    mora: aMora,
    interes: aInteres,
    capital: aCapital,
    sobrante: restante,
    moraPendienteRestante: moraPendiente - aMora,
    interesPendienteRestante: interesPendiente - aInteres,
    saldoRestante: saldo - aCapital,
  };
}

// --- December liquidation ------------------------------------------------

/** The two profit-sharing rules the rulebook allows. */
export type RepartoRegla = "equitativo" | "proporcional_ahorro";

export type MiembroLiquidacion = {
  readonly nombre: string;
  /** Capital saved during the year, integer minor units. */
  readonly aportes: number;
  /** Up to date with the contributions: only these share the profit. */
  readonly alDia: boolean;
  /** Left before the close: capital only, no profit and no interest. */
  readonly retiradoAnticipado?: boolean;
  /**
   * What the member still owes (loans plus pending late fees). It is deducted
   * from their payout; it is *not* part of `carteraVencida`, which is the
   * lending book retained by the fund.
   */
  readonly deuda: number;
};

export type Reparto = {
  readonly regla: RepartoRegla;
  readonly miembros: readonly MiembroLiquidacion[];
};

export type LiquidacionInput = {
  /** Total contributions collected during the year. */
  readonly aportes: number;
  readonly interesesCobrados: number;
  readonly morasCobradas: number;
  readonly gastos: number;
  /** Loans still outstanding that the liquidation cannot pay out. */
  readonly carteraVencida: number;
  readonly reparto: Reparto;
};

export type PagoLiquidacion = {
  readonly nombre: string;
  readonly aportes: number;
  readonly utilidad: number;
  readonly deuda: number;
  /** How much of the debt the payout covered. */
  readonly deudaAplicada: number;
  /** Debt left over after the whole entitlement was applied. */
  readonly deudaInsoluta: number;
  readonly pago: number;
  readonly retiradoAnticipado: boolean;
};

/** The same row while it is being filled in; the public type is read-only. */
type PagoMutable = { -readonly [K in keyof PagoLiquidacion]: PagoLiquidacion[K] };

export type LiquidacionResult = {
  readonly regla: RepartoRegla;
  /** Contributions plus income minus expenses: everything the year produced. */
  readonly fondo: number;
  readonly aportes: number;
  readonly interesesCobrados: number;
  readonly morasCobradas: number;
  readonly gastos: number;
  /** What can be handed out today: `fondo - carteraVencida`. */
  readonly disponible: number;
  readonly capital: number;
  readonly utilidades: number;
  readonly utilidadesRepartidas: number;
  readonly carteraVencida: number;
  /**
   * What the fund keeps: the retained lending book plus the debt recovered by
   * docking it from a member's payout.
   */
  readonly carteraVencidaRetenida: number;
  readonly recuperadoDeDeudas: number;
  readonly totalPagado: number;
  readonly pagos: readonly PagoLiquidacion[];
};

/**
 * The December projection: how much is distributable and what each member gets.
 *
 * Capital is returned to every member (early leavers included). Profit is split
 * between the members who stayed and are up to date, either equally or in
 * proportion to their savings. A member who left early gets capital only, never
 * profit or interest, and a member's debt is deducted from their payout.
 *
 * Conservation is asserted, not hoped for: `totalPagado + carteraVencidaRetenida
 * === fondo`. The leftover of a truncating split goes to the last eligible
 * member, so no minor unit disappears.
 */
export function liquidacion(input: LiquidacionInput): LiquidacionResult {
  const aportes = enteroNoNegativo(input.aportes, "Los aportes");
  const intereses = enteroNoNegativo(input.interesesCobrados, "Los intereses cobrados");
  const moras = enteroNoNegativo(input.morasCobradas, "Las moras cobradas");
  const gastos = enteroNoNegativo(input.gastos, "Los gastos");
  const cartera = enteroNoNegativo(input.carteraVencida, "La cartera vencida");
  const regla = input.reparto.regla;
  if (regla !== "equitativo" && regla !== "proporcional_ahorro") {
    throw new Error(
      `El reparto "${String(regla)}" no es una regla del reglamento: use "equitativo" o ` +
        '"proporcional_ahorro".',
    );
  }
  const miembros = input.reparto.miembros;
  if (miembros.length === 0) {
    throw new Error("La liquidación necesita al menos un socio.");
  }

  // `elegibles` is built from the same entries as `pagos`, so eligibility and
  // the payout list cannot drift apart (unlike a name lookup, it also works
  // with two socios who happen to share a name).
  const elegibles: PagoMutable[] = [];
  const pagos: PagoMutable[] = miembros.map((miembro) => {
    const nombre = miembro.nombre.trim();
    if (nombre === "") throw new Error("Cada socio de la liquidación necesita un nombre.");
    const aportesMiembro = enteroNoNegativo(miembro.aportes, `Los aportes de ${nombre}`);
    const deuda = enteroNoNegativo(miembro.deuda, `La deuda de ${nombre}`);
    const retiradoAnticipado = miembro.retiradoAnticipado === true;
    const pago: PagoMutable = {
      nombre,
      aportes: aportesMiembro,
      utilidad: 0,
      deuda,
      deudaAplicada: 0,
      deudaInsoluta: 0,
      pago: 0,
      retiradoAnticipado,
    };
    if (miembro.alDia && !retiradoAnticipado) elegibles.push(pago);
    return pago;
  });

  const capital = pagos.reduce((sum, pago) => sum + pago.aportes, 0);
  if (capital !== aportes) {
    throw new Error(
      `Los aportes del fondo (${aportes}) no cuadran con la suma de los aportes de los socios ` +
        `(${capital}). Revise el libro antes de liquidar.`,
    );
  }

  const fondo = aportes + intereses + moras - gastos;
  const disponible = fondo - cartera;
  if (disponible < capital) {
    throw new Error(
      `La cartera vencida (${cartera}) y los gastos no dejan devolver el capital aportado ` +
        `(${capital}): el fondo solo tiene ${disponible} para repartir.`,
    );
  }
  const utilidades = disponible - capital;

  // Only members who stayed and are up to date share the profit.
  let utilidadesRepartidas = 0;
  if (utilidades > 0 && elegibles.length > 0) {
    if (regla === "equitativo") {
      const base = Math.trunc(utilidades / elegibles.length);
      for (const pago of elegibles) pago.utilidad = base;
    } else {
      const pesoTotal = elegibles.reduce((sum, pago) => sum + pago.aportes, 0);
      if (pesoTotal === 0) {
        throw new Error(
          "El reparto proporcional al ahorro necesita socios con ahorro: todos los que " +
            "cumplieron tienen aportes en cero.",
        );
      }
      for (const pago of elegibles) {
        pago.utilidad = mulDiv(utilidades, pago.aportes, pesoTotal);
      }
    }
    // The truncating split leaves at most one minor unit per member; the last
    // eligible member takes the remainder so the sum is exactly the profit pool.
    const repartido = elegibles.reduce((sum, pago) => sum + pago.utilidad, 0);
    const ultimo = elegibles[elegibles.length - 1];
    if (ultimo !== undefined) ultimo.utilidad += utilidades - repartido;
    utilidadesRepartidas = elegibles.reduce((sum, pago) => sum + pago.utilidad, 0);
  } else if (utilidades > 0) {
    // Nobody qualifies: the profit stays in the fund (it is reported, not lost).
    utilidadesRepartidas = 0;
  }

  let recuperadoDeDeudas = 0;
  for (const pago of pagos) {
    const derecho = pago.aportes + pago.utilidad;
    const aplicado = Math.min(pago.deuda, derecho);
    pago.deudaAplicada = aplicado;
    pago.deudaInsoluta = pago.deuda - aplicado;
    pago.pago = derecho - aplicado;
    recuperadoDeDeudas += aplicado;
  }

  const totalPagado = pagos.reduce((sum, pago) => sum + pago.pago, 0);
  const carteraVencidaRetenida = cartera + recuperadoDeDeudas;

  // The invariant the rulebook's close depends on. If this ever fails, a member
  // would be paid with money that does not exist, so it is an assertion.
  if (totalPagado + carteraVencidaRetenida !== fondo) {
    throw new Error(
      `La liquidación no conserva el fondo: pagos ${totalPagado} + retenido ` +
        `${carteraVencidaRetenida} no es ${fondo}.`,
    );
  }

  return {
    regla,
    fondo,
    aportes,
    interesesCobrados: intereses,
    morasCobradas: moras,
    gastos,
    disponible,
    capital,
    utilidades,
    utilidadesRepartidas,
    carteraVencida: cartera,
    carteraVencidaRetenida,
    recuperadoDeDeudas,
    totalPagado,
    pagos,
  };
}

// --- Account statement ---------------------------------------------------

export type MovimientoTipo = "aporte" | "prestamo" | "abono" | "mora";

export type Movimiento = {
  readonly fecha: string;
  readonly tipo: MovimientoTipo;
  readonly monto: number;
  readonly nota?: string;
};

export type EstadoDeCuenta = {
  readonly miembro: string;
  readonly aportes: number;
  readonly prestamos: number;
  readonly abonos: number;
  readonly moras: number;
  /**
   * What the member has in the fund: contributions plus payments made, minus
   * loans received and late fees charged.
   */
  readonly balance: number;
  readonly movimientos: readonly Movimiento[];
};

const MOVIMIENTOS: readonly MovimientoTipo[] = ["aporte", "prestamo", "abono", "mora"];

/**
 * One member's statement from the year's movements: contributions, loans,
 * payments, late fees and the resulting balance. Movements keep the order they
 * arrived in, so the statement reads like the treasurer wrote it.
 */
export function estadoDeCuenta(
  miembro: string,
  movimientos: readonly Movimiento[],
): EstadoDeCuenta {
  const nombre = miembro.trim();
  if (nombre === "") throw new Error("El estado de cuenta necesita el nombre del socio.");

  let aportes = 0;
  let prestamos = 0;
  let abonos = 0;
  let moras = 0;

  for (const movimiento of movimientos) {
    if (!MOVIMIENTOS.includes(movimiento.tipo)) {
      throw new Error(
        `El libro no conoce el movimiento "${String(movimiento.tipo)}": use aporte, ` +
          "prestamo, abono o mora.",
      );
    }
    const monto = enteroNoNegativo(movimiento.monto, "El monto de cada movimiento");
    switch (movimiento.tipo) {
      case "aporte":
        aportes += monto;
        break;
      case "prestamo":
        prestamos += monto;
        break;
      case "abono":
        abonos += monto;
        break;
      case "mora":
        moras += monto;
        break;
    }
  }

  return {
    miembro: nombre,
    aportes,
    prestamos,
    abonos,
    moras,
    balance: aportes + abonos - prestamos - moras,
    movimientos: [...movimientos],
  };
}

// --- Text reports --------------------------------------------------------

const COLCHON = "  ";

/** `1234567` → `"1.234.567"`, the way a Colombian reads an amount. */
export function formatearMiles(monto: number): string {
  const numero = entero(monto, "El monto a imprimir");
  const negativo = numero < 0;
  const texto = String(Math.abs(numero)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return negativo ? `-${texto}` : texto;
}

/** One table column: a heading and whether its cells are numbers. */
type Columna = { readonly titulo: string; readonly numerica: boolean };

/** A table with aligned columns; numbers right-aligned, text left-aligned. */
function tabla(columnas: readonly Columna[], filas: readonly (readonly string[])[]): string[] {
  const anchos = columnas.map((columna, index) => {
    let ancho = columna.titulo.length;
    for (const fila of filas) {
      const celda = fila[index] ?? "";
      if (celda.length > ancho) ancho = celda.length;
    }
    return ancho;
  });
  const linea = (celdas: readonly string[]): string =>
    celdas
      .map((celda, index) => {
        const ancho = anchos[index] ?? 0;
        return columnas[index]?.numerica === true ? celda.padStart(ancho) : celda.padEnd(ancho);
      })
      .join(COLCHON)
      .trimEnd();
  return [linea(columnas.map((columna) => columna.titulo)), ...filas.map(linea)];
}

/** A two-column summary block (label, amount). */
function resumen(filas: readonly (readonly [string, number])[]): string[] {
  const [encabezados, ...cuerpo] = tabla(
    [
      { titulo: "Concepto", numerica: false },
      { titulo: "Monto", numerica: true },
    ],
    filas.map(([concepto, monto]) => [concepto, formatearMiles(monto)]),
  );
  return [encabezados ?? "", ...cuerpo];
}

const ETIQUETA_REPARTO: Readonly<Record<RepartoRegla, string>> = {
  equitativo: "equitativo entre los que cumplieron",
  proporcional_ahorro: "proporcional al ahorro",
};

/**
 * The December liquidation as text: the fund, what is retained, and a table of
 * who gets what, with thousands separators and aligned columns.
 */
export function formatearLiquidacion(resultado: LiquidacionResult): string {
  const lineas: string[] = [
    `Liquidación de diciembre — reparto ${ETIQUETA_REPARTO[resultado.regla]}`,
    "",
    ...resumen([
      ["Aportes", resultado.aportes],
      ["Intereses cobrados", resultado.interesesCobrados],
      ["Moras cobradas", resultado.morasCobradas],
      ["Gastos", -resultado.gastos],
      ["Fondo del año", resultado.fondo],
      ["Cartera vencida retenida", resultado.carteraVencidaRetenida],
      ["Disponible para repartir", resultado.disponible],
      ["Utilidades repartidas", resultado.utilidadesRepartidas],
      ["Total pagado", resultado.totalPagado],
    ]),
    "",
  ];

  lineas.push(
    ...tabla(
      [
        { titulo: "Socio", numerica: false },
        { titulo: "Aportes", numerica: true },
        { titulo: "Utilidad", numerica: true },
        { titulo: "Deuda", numerica: true },
        { titulo: "Pago", numerica: true },
      ],
      [
        ...resultado.pagos.map((pago) => [
          pago.nombre,
          formatearMiles(pago.aportes),
          formatearMiles(pago.utilidad),
          formatearMiles(pago.deuda),
          formatearMiles(pago.pago),
        ]),
        [
          "Total",
          formatearMiles(resultado.capital),
          formatearMiles(resultado.utilidadesRepartidas),
          formatearMiles(resultado.pagos.reduce((sum, pago) => sum + pago.deuda, 0)),
          formatearMiles(resultado.totalPagado),
        ],
      ],
    ),
  );

  const retirados = resultado.pagos.filter((pago) => pago.retiradoAnticipado);
  if (retirados.length > 0) {
    lineas.push(
      "",
      "  Retiro anticipado (capital menos deudas, sin utilidades ni intereses): " +
        retirados.map((pago) => pago.nombre).join(", ") + ".",
    );
  }
  const insolutos = resultado.pagos.filter((pago) => pago.deudaInsoluta > 0);
  if (insolutos.length > 0) {
    lineas.push(
      "  Deuda insoluta que queda por cobrar: " +
        insolutos
          .map((pago) => `${pago.nombre} ${formatearMiles(pago.deudaInsoluta)}`)
          .join(", ") +
        ".",
    );
  }

  return lineas.join("\n");
}

/** One member's account statement as text. */
export function formatearEstadoDeCuenta(estado: EstadoDeCuenta): string {
  const lineas: string[] = [`Estado de cuenta — ${estado.miembro}`, ""];

  if (estado.movimientos.length === 0) {
    lineas.push("  Sin movimientos registrados.");
  } else {
    lineas.push(
      ...tabla(
        [
          { titulo: "Fecha", numerica: false },
          { titulo: "Tipo", numerica: false },
          { titulo: "Monto", numerica: true },
          { titulo: "Nota", numerica: false },
        ],
        estado.movimientos.map((movimiento) => [
          movimiento.fecha,
          movimiento.tipo,
          formatearMiles(movimiento.monto),
          movimiento.nota ?? "",
        ]),
      ),
    );
  }

  lineas.push(
    "",
    ...resumen([
      ["Aportes", estado.aportes],
      ["Préstamos", estado.prestamos],
      ["Abonos", estado.abonos],
      ["Moras", estado.moras],
      ["Balance", estado.balance],
    ]),
  );

  return lineas.join("\n");
}
