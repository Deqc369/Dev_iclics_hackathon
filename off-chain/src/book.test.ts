import { describe, expect, it } from "vitest";

import {
  aplicarAbono,
  estadoDeCuenta,
  formatearEstadoDeCuenta,
  formatearLiquidacion,
  formatearMiles,
  liquidacion,
  MORA_TOPE_FACTOR,
  type MoraRules,
  type Movimiento,
  mora,
  tablaAmortizacion,
} from "./book.js";

// Offline tests for the bookkeeping engine: no chain, no wallet, no I/O. Money
// is integer minor units and rates are integer basis points, so every expected
// value below is exact arithmetic, not a floating-point approximation.

const SIN_MORA: MoraRules = {
  multaPorDia: 0,
  multaPorcentajeCuota: 0,
  diasDeGracia: 0,
};

describe("mora", () => {
  it("cobra la multa fija por cada día de atraso después de la gracia", () => {
    const result = mora(
      { multaPorDia: 2_000, multaPorcentajeCuota: 0, diasDeGracia: 3 },
      10,
      50_000,
    );
    expect(result).toMatchObject({
      dias: 7,
      monto: 14_000,
      base: "fija",
      limitada: false,
      aviso: null,
    });
    expect(result.tope).toBe(50_000 * MORA_TOPE_FACTOR);
  });

  it("no cobra nada dentro de los días de gracia", () => {
    const result = mora(
      { multaPorDia: 2_000, multaPorcentajeCuota: 0, diasDeGracia: 3 },
      3,
      50_000,
    );
    expect(result).toEqual({
      dias: 0,
      monto: 0,
      tope: 50_000 * MORA_TOPE_FACTOR,
      limitada: false,
      base: "ninguna",
      aviso: null,
    });
  });

  it("cobra el porcentaje de la cuota por día con división truncada", () => {
    // 99999 * 333 / 10000 = 3329.9667 → 3329. A naive round would charge
    // 3330: the extra minor unit is exactly the rounding we refuse.
    const result = mora(
      { multaPorDia: 0, multaPorcentajeCuota: 333, diasDeGracia: 0 },
      1,
      99_999,
    );
    expect(result.monto).toBe(3_329);
    expect(result.base).toBe("porcentaje");
  });

  it("aplica el porcentaje por día y lo trunca por día, no al final", () => {
    // 1001 * 1000 / 10000 = 100.1 → 100 per day; 5 days = 500.
    const result = mora(
      { multaPorDia: 0, multaPorcentajeCuota: 1_000, diasDeGracia: 0 },
      5,
      1_001,
    );
    expect(result.monto).toBe(500);
  });

  it("cuando el reglamento fija las dos multas, gana la fija y lo avisa", () => {
    const result = mora(
      { multaPorDia: 100, multaPorcentajeCuota: 1_000, diasDeGracia: 0 },
      4,
      50_000,
    );
    expect(result.monto).toBe(400);
    expect(result.base).toBe("fija");
    expect(result.aviso).toContain("multa fija");
    expect(result.aviso).toContain("porcentaje");
  });

  it("nunca cobra más que la cuota multiplicada por el tope documentado", () => {
    const result = mora(
      { multaPorDia: 20_000, multaPorcentajeCuota: 0, diasDeGracia: 0 },
      10,
      50_000,
    );
    expect(result.monto).toBe(50_000 * MORA_TOPE_FACTOR);
    expect(result.monto).toBe(result.tope);
    expect(result.limitada).toBe(true);
  });

  it("no cobra nada cuando no hay regla de mora", () => {
    expect(mora(SIN_MORA, 30, 50_000)).toMatchObject({
      dias: 30,
      monto: 0,
      base: "ninguna",
    });
  });

  it("rechaza días de atraso negativos en vez de devolver un cero callado", () => {
    expect(() => mora(SIN_MORA, -1, 50_000)).toThrow(/días de atraso/);
  });

  it("rechaza una cuota que no es un entero positivo", () => {
    expect(() => mora(SIN_MORA, 1, 0)).toThrow(/cuota/);
    expect(() => mora(SIN_MORA, 1, 50_000.5)).toThrow(/cuota/);
  });

  it("rechaza una multa diaria o un porcentaje imposibles", () => {
    expect(() => mora({ ...SIN_MORA, multaPorDia: -1 }, 1, 50_000)).toThrow(/multa/);
    expect(() => mora({ ...SIN_MORA, multaPorcentajeCuota: 10_001 }, 1, 50_000)).toThrow(
      /porcentaje/,
    );
    expect(() => mora({ ...SIN_MORA, diasDeGracia: -1 }, 1, 50_000)).toThrow(/gracia/);
  });
});

describe("tablaAmortizacion", () => {
  it("genera una fila por mes, intereses sobre saldo y saldo final exacto", () => {
    const tabla = tablaAmortizacion({ capital: 1_000_000, tasaMensualBps: 250, plazoMeses: 12 });

    expect(tabla).toHaveLength(12);
    expect(tabla[0]?.mes).toBe(1);
    expect(tabla[11]?.mes).toBe(12);
    expect(tabla[0]?.saldoInicial).toBe(1_000_000);
    expect(tabla[0]?.interes).toBe(25_000);
    expect(tabla[11]?.saldoFinal).toBe(0);

    for (let index = 1; index < tabla.length; index += 1) {
      expect(tabla[index]?.saldoInicial).toBe(tabla[index - 1]?.saldoFinal);
    }
    for (const fila of tabla) {
      expect(fila.cuota).toBe(fila.interes + fila.abonoCapital);
      expect(fila.saldoFinal).toBe(fila.saldoInicial - fila.abonoCapital);
      expect(fila.saldoFinal).toBeGreaterThanOrEqual(0);
    }
  });

  it("suma exactamente el capital para varias tasas y plazos", () => {
    const casos = [
      { capital: 1_000_000, tasaMensualBps: 250, plazoMeses: 12 },
      { capital: 500_000, tasaMensualBps: 0, plazoMeses: 36 },
      { capital: 100_000, tasaMensualBps: 300, plazoMeses: 1 },
      { capital: 123_457, tasaMensualBps: 175, plazoMeses: 36 },
      { capital: 7, tasaMensualBps: 1_000, plazoMeses: 7 },
    ];
    for (const caso of casos) {
      const tabla = tablaAmortizacion(caso);
      const abonos = tabla.reduce((sum, fila) => sum + fila.abonoCapital, 0);
      expect(abonos, JSON.stringify(caso)).toBe(caso.capital);
      expect(tabla).toHaveLength(caso.plazoMeses);
      expect(tabla[tabla.length - 1]?.saldoFinal).toBe(0);
      expect(tabla[tabla.length - 1]?.abonoCapital).toBe(
        tabla[tabla.length - 1]?.saldoInicial,
      );
    }
  });

  it("solo la última fila absorbe el residuo del redondeo", () => {
    // 500000 / 36 = 13888.888…: la cuota constante es 13889 y la última fila
    // paga el capital que queda, que es menor.
    const tabla = tablaAmortizacion({ capital: 500_000, tasaMensualBps: 0, plazoMeses: 36 });
    const cuotas = tabla.map((fila) => fila.cuota);
    expect(new Set(cuotas.slice(0, -1)).size).toBe(1);
    expect(cuotas[0]).toBe(13_889);
    expect(cuotas[cuotas.length - 1]).toBe(13_885);
  });

  it("trunca el interés y nunca lo redondea a favor del prestamista", () => {
    // 9999 * 1 / 10000 = 0.9999 → 0. Con techo (ceil) serían 1.
    const tabla = tablaAmortizacion({ capital: 9_999, tasaMensualBps: 1, plazoMeses: 1 });
    expect(tabla[0]?.interes).toBe(0);
    expect(tabla[0]?.cuota).toBe(9_999);
  });

  it("un préstamo de un mes cobra el interés del saldo completo", () => {
    const tabla = tablaAmortizacion({ capital: 100_000, tasaMensualBps: 300, plazoMeses: 1 });
    expect(tabla).toEqual([
      {
        mes: 1,
        saldoInicial: 100_000,
        interes: 3_000,
        abonoCapital: 100_000,
        cuota: 103_000,
        saldoFinal: 0,
      },
    ]);
  });

  it("rechaza capital negativo o cero, tasa sobre 100% y plazo cero", () => {
    expect(() =>
      tablaAmortizacion({ capital: 0, tasaMensualBps: 100, plazoMeses: 1 }),
    ).toThrow(/capital/);
    expect(() =>
      tablaAmortizacion({ capital: -1, tasaMensualBps: 100, plazoMeses: 1 }),
    ).toThrow(/capital/);
    expect(() =>
      tablaAmortizacion({ capital: 1_000, tasaMensualBps: 10_001, plazoMeses: 1 }),
    ).toThrow(/tasa/);
    expect(() =>
      tablaAmortizacion({ capital: 1_000, tasaMensualBps: 100, plazoMeses: 0 }),
    ).toThrow(/plazo/);
  });
});

describe("aplicarAbono", () => {
  it("reparte en el orden mora → intereses → capital", () => {
    const result = aplicarAbono({
      saldo: 100_000,
      interesPendiente: 2_000,
      moraPendiente: 5_000,
      monto: 50_000,
    });
    expect(result).toEqual({
      mora: 5_000,
      interes: 2_000,
      capital: 43_000,
      sobrante: 0,
      moraPendienteRestante: 0,
      interesPendienteRestante: 0,
      saldoRestante: 57_000,
    });
  });

  it("un pago menor que la mora pendiente se va entero a la mora", () => {
    const result = aplicarAbono({
      saldo: 100_000,
      interesPendiente: 2_000,
      moraPendiente: 5_000,
      monto: 3_000,
    });
    expect(result).toMatchObject({
      mora: 3_000,
      interes: 0,
      capital: 0,
      sobrante: 0,
      moraPendienteRestante: 2_000,
      interesPendienteRestante: 2_000,
      saldoRestante: 100_000,
    });
  });

  it("cubre exactamente la mora y se detiene ahí", () => {
    const result = aplicarAbono({
      saldo: 100_000,
      interesPendiente: 2_000,
      moraPendiente: 5_000,
      monto: 5_000,
    });
    expect(result).toMatchObject({ mora: 5_000, interes: 0, capital: 0, saldoRestante: 100_000 });
  });

  it("devuelve el sobrante cuando el pago cubre todo", () => {
    const result = aplicarAbono({
      saldo: 100_000,
      interesPendiente: 2_000,
      moraPendiente: 5_000,
      monto: 200_000,
    });
    expect(result).toEqual({
      mora: 5_000,
      interes: 2_000,
      capital: 100_000,
      sobrante: 93_000,
      moraPendienteRestante: 0,
      interesPendienteRestante: 0,
      saldoRestante: 0,
    });
  });

  it("un pago de cero no mueve nada", () => {
    const result = aplicarAbono({
      saldo: 100_000,
      interesPendiente: 2_000,
      moraPendiente: 5_000,
      monto: 0,
    });
    expect(result).toMatchObject({
      mora: 0,
      interes: 0,
      capital: 0,
      sobrante: 0,
      moraPendienteRestante: 5_000,
      saldoRestante: 100_000,
    });
  });

  it("rechaza un monto o un saldo imposibles", () => {
    expect(() =>
      aplicarAbono({ saldo: 1_000, interesPendiente: 0, moraPendiente: 0, monto: -1 }),
    ).toThrow(/pago/);
    expect(() =>
      aplicarAbono({ saldo: -1, interesPendiente: 0, moraPendiente: 0, monto: 1 }),
    ).toThrow(/saldo/);
  });
});

describe("liquidacion", () => {
  const miembrosBase = [
    { nombre: "Ana", aportes: 900_000, alDia: true, deuda: 0 },
    { nombre: "Beto", aportes: 300_000, alDia: true, deuda: 0 },
    { nombre: "Caro", aportes: 600_000, alDia: false, deuda: 0 },
    { nombre: "Dani", aportes: 600_000, alDia: true, retiradoAnticipado: true, deuda: 0 },
  ];

  const fondoBase = {
    aportes: 2_400_000,
    interesesCobrados: 400_000,
    morasCobradas: 60_000,
    gastos: 100_000,
    carteraVencida: 200_000,
  };

  it("reparte equitativo entre los que cumplieron y conserva el fondo", () => {
    const result = liquidacion({
      ...fondoBase,
      reparto: { regla: "equitativo", miembros: miembrosBase },
    });

    expect(result.fondo).toBe(2_760_000);
    expect(result.disponible).toBe(2_560_000);
    expect(result.capital).toBe(2_400_000);
    expect(result.utilidades).toBe(160_000);
    expect(result.utilidadesRepartidas).toBe(160_000);

    const pago = (nombre: string) => result.pagos.find((entry) => entry.nombre === nombre);
    expect(pago("Ana")).toMatchObject({ utilidad: 80_000, pago: 980_000 });
    expect(pago("Beto")).toMatchObject({ utilidad: 80_000, pago: 380_000 });
    expect(pago("Caro")).toMatchObject({ utilidad: 0, pago: 600_000 });
    expect(pago("Dani")).toMatchObject({
      utilidad: 0,
      pago: 600_000,
      retiradoAnticipado: true,
    });

    expect(result.totalPagado).toBe(2_560_000);
    expect(result.carteraVencidaRetenida).toBe(200_000);
    expect(result.totalPagado + result.carteraVencidaRetenida).toBe(result.fondo);
  });

  it("reparte proporcional al ahorro sobre la misma entrada", () => {
    const result = liquidacion({
      ...fondoBase,
      reparto: { regla: "proporcional_ahorro", miembros: miembrosBase },
    });

    const pago = (nombre: string) => result.pagos.find((entry) => entry.nombre === nombre);
    // Pesos: Ana 900000 y Beto 300000 de 1200000 → 3/4 y 1/4 de 160000.
    expect(pago("Ana")).toMatchObject({ utilidad: 120_000, pago: 1_020_000 });
    expect(pago("Beto")).toMatchObject({ utilidad: 40_000, pago: 340_000 });
    expect(pago("Caro")?.utilidad).toBe(0);
    expect(pago("Dani")?.utilidad).toBe(0);
    expect(result.totalPagado + result.carteraVencidaRetenida).toBe(result.fondo);
  });

  it("el residuo del reparto cae en el último socio, nunca se pierde", () => {
    // 100 de utilidad entre tres socios al día con el mismo ahorro: 33, 33 y 34.
    // Una implementación con flotantes reparte 33,33,33 y pierde una unidad.
    const result = liquidacion({
      aportes: 300,
      interesesCobrados: 100,
      morasCobradas: 0,
      gastos: 0,
      carteraVencida: 0,
      reparto: {
        regla: "equitativo",
        miembros: [
          { nombre: "Ana", aportes: 100, alDia: true, deuda: 0 },
          { nombre: "Beto", aportes: 100, alDia: true, deuda: 0 },
          { nombre: "Caro", aportes: 100, alDia: true, deuda: 0 },
        ],
      },
    });
    expect(result.pagos.map((entry) => entry.utilidad)).toEqual([33, 33, 34]);
    expect(result.totalPagado).toBe(400);
    expect(result.totalPagado + result.carteraVencidaRetenida).toBe(result.fondo);
  });

  it("un socio con préstamo mayor que su ahorro no recibe nada y queda debiendo", () => {
    const result = liquidacion({
      aportes: 1_000_000,
      interesesCobrados: 100_000,
      morasCobradas: 0,
      gastos: 0,
      carteraVencida: 100_000,
      reparto: {
        regla: "equitativo",
        miembros: [
          { nombre: "Ana", aportes: 500_000, alDia: true, deuda: 800_000 },
          { nombre: "Beto", aportes: 500_000, alDia: true, deuda: 0 },
        ],
      },
    });

    const ana = result.pagos[0];
    expect(ana).toMatchObject({
      aportes: 500_000,
      deuda: 800_000,
      deudaAplicada: 500_000,
      deudaInsoluta: 300_000,
      utilidad: 0,
      pago: 0,
    });
    expect(result.pagos[1]?.pago).toBe(500_000);
    expect(result.totalPagado).toBe(500_000);
    expect(result.recuperadoDeDeudas).toBe(500_000);
    expect(result.carteraVencidaRetenida).toBe(600_000);
    expect(result.totalPagado + result.carteraVencidaRetenida).toBe(result.fondo);
  });

  it("un socio que se retira antes recibe su capital menos deudas, sin utilidades", () => {
    const result = liquidacion({
      aportes: 1_000_000,
      interesesCobrados: 200_000,
      morasCobradas: 0,
      gastos: 0,
      carteraVencida: 0,
      reparto: {
        regla: "equitativo",
        miembros: [
          { nombre: "Ana", aportes: 500_000, alDia: true, deuda: 0 },
          { nombre: "Beto", aportes: 500_000, alDia: true, retiradoAnticipado: true, deuda: 50_000 },
        ],
      },
    });
    const beto = result.pagos[1];
    expect(beto).toMatchObject({ utilidad: 0, deudaAplicada: 50_000, pago: 450_000 });
    expect(result.pagos[0]?.utilidad).toBe(200_000);
    expect(result.totalPagado + result.carteraVencidaRetenida).toBe(result.fondo);
  });

  it("un socio en mora no participa del reparto equitativo", () => {
    const result = liquidacion({
      aportes: 1_000_000,
      interesesCobrados: 90_000,
      morasCobradas: 10_000,
      gastos: 0,
      carteraVencida: 0,
      reparto: {
        regla: "equitativo",
        miembros: [
          { nombre: "Ana", aportes: 500_000, alDia: false, deuda: 0 },
          { nombre: "Beto", aportes: 500_000, alDia: true, deuda: 0 },
        ],
      },
    });
    expect(result.pagos.map((entry) => entry.utilidad)).toEqual([0, 100_000]);
  });

  it("falla en cerrado cuando los aportes no cuadran con los socios", () => {
    expect(() =>
      liquidacion({
        aportes: 1_000_000,
        interesesCobrados: 0,
        morasCobradas: 0,
        gastos: 0,
        carteraVencida: 0,
        reparto: {
          regla: "equitativo",
          miembros: [{ nombre: "Ana", aportes: 400_000, alDia: true, deuda: 0 }],
        },
      }),
    ).toThrow(/aportes/);
  });

  it("falla en cerrado cuando la cartera no deja capital para devolver", () => {
    expect(() =>
      liquidacion({
        aportes: 1_000_000,
        interesesCobrados: 0,
        morasCobradas: 0,
        gastos: 0,
        carteraVencida: 1_200_000,
        reparto: {
          regla: "equitativo",
          miembros: [{ nombre: "Ana", aportes: 1_000_000, alDia: true, deuda: 0 }],
        },
      }),
    ).toThrow(/cartera/);
  });

  it("rechaza un gasto negativo y una regla de reparto desconocida", () => {
    expect(() =>
      liquidacion({
        aportes: 100,
        interesesCobrados: 0,
        morasCobradas: 0,
        gastos: -1,
        carteraVencida: 0,
        reparto: {
          regla: "equitativo",
          miembros: [{ nombre: "Ana", aportes: 100, alDia: true, deuda: 0 }],
        },
      }),
    ).toThrow(/gastos/);
    expect(() =>
      liquidacion({
        aportes: 100,
        interesesCobrados: 0,
        morasCobradas: 0,
        gastos: 0,
        carteraVencida: 0,
        reparto: {
          // @ts-expect-error: probamos una regla que el reglamento no permite.
          regla: "sorteo",
          miembros: [{ nombre: "Ana", aportes: 100, alDia: true, deuda: 0 }],
        },
      }),
    ).toThrow(/reparto/);
  });
});

describe("estadoDeCuenta", () => {
  const movimientos: Movimiento[] = [
    { fecha: "2026-02-15", tipo: "aporte", monto: 500_000, nota: "Cuota 1" },
    { fecha: "2026-03-15", tipo: "aporte", monto: 500_000, nota: "Cuota 2" },
    { fecha: "2026-04-01", tipo: "prestamo", monto: 300_000, nota: "Préstamo" },
    { fecha: "2026-05-01", tipo: "abono", monto: 100_000, nota: "Abono" },
    { fecha: "2026-06-01", tipo: "mora", monto: 2_000, nota: "Mora" },
  ];

  it("suma aportes, préstamos, abonos y moras en un balance", () => {
    const estado = estadoDeCuenta("Ana", movimientos);
    expect(estado).toMatchObject({
      miembro: "Ana",
      aportes: 1_000_000,
      prestamos: 300_000,
      abonos: 100_000,
      moras: 2_000,
      balance: 798_000,
    });
    expect(estado.movimientos).toHaveLength(movimientos.length);
  });

  it("un miembro sin movimientos queda en cero", () => {
    expect(estadoDeCuenta("Beto", [])).toMatchObject({
      aportes: 0,
      prestamos: 0,
      abonos: 0,
      moras: 0,
      balance: 0,
    });
  });

  it("rechaza un tipo de movimiento que el libro no conoce", () => {
    expect(() =>
      // @ts-expect-error: probamos un tipo fuera del libro.
      estadoDeCuenta("Ana", [{ fecha: "2026-02-15", tipo: "rifa", monto: 1 }]),
    ).toThrow(/rifa/);
  });

  it("rechaza un monto negativo en un movimiento", () => {
    expect(() =>
      estadoDeCuenta("Ana", [{ fecha: "2026-02-15", tipo: "aporte", monto: -1 }]),
    ).toThrow(/monto/);
  });
});

describe("formato", () => {
  it("escribe los miles con punto, como se leen en Colombia", () => {
    expect(formatearMiles(1_020_000)).toBe("1.020.000");
    expect(formatearMiles(0)).toBe("0");
    expect(formatearMiles(-2_500)).toBe("-2.500");
  });

  it("imprime la liquidación en español, con columnas alineadas y totales", () => {
    const texto = formatearLiquidacion(
      liquidacion({
        aportes: 2_400_000,
        interesesCobrados: 400_000,
        morasCobradas: 60_000,
        gastos: 100_000,
        carteraVencida: 200_000,
        reparto: {
          regla: "equitativo",
          miembros: [
            { nombre: "Ana", aportes: 900_000, alDia: true, deuda: 0 },
            { nombre: "Beto", aportes: 300_000, alDia: true, deuda: 0 },
            { nombre: "Caro", aportes: 600_000, alDia: false, deuda: 0 },
            { nombre: "Dani", aportes: 600_000, alDia: true, retiradoAnticipado: true, deuda: 0 },
          ],
        },
      }),
    );
    expect(texto).toContain("Liquidación de diciembre");
    expect(texto).toContain("Fondo del año");
    expect(texto).toContain("2.760.000");
    expect(texto).toContain("980.000");
    expect(texto).toContain("Total");
    const filas = texto.split("\n").filter((linea) => linea.startsWith("Ana"));
    expect(filas).toHaveLength(1);
    // Los montos de una misma columna terminan en la misma posición.
    const lineasTabla = texto
      .split("\n")
      .filter((linea) => /^(Ana|Beto|Caro|Dani|Total) {2,}/.test(linea));
    const largos = new Set(lineasTabla.map((linea) => linea.length));
    expect(largos.size).toBe(1);
  });

  it("imprime el estado de cuenta en español, con columnas alineadas", () => {
    const texto = formatearEstadoDeCuenta(
      estadoDeCuenta("Ana", [
        { fecha: "2026-02-15", tipo: "aporte", monto: 1_000_000, nota: "Cuota 1" },
        { fecha: "2026-02-16", tipo: "mora", monto: 2_000, nota: "Mora" },
      ]),
    );
    expect(texto).toContain("Estado de cuenta");
    expect(texto).toContain("Ana");
    expect(texto).toContain("1.000.000");
    expect(texto).toContain("Balance");
    const lineas = texto.split("\n").filter((linea) => /^2026-/.test(linea));
    expect(lineas).toHaveLength(2);
    // La columna de montos está alineada a la derecha: los dos montos terminan
    // en la misma posición.
    const fines = [
      (lineas[0]?.indexOf("1.000.000") ?? -1) + "1.000.000".length,
      (lineas[1]?.indexOf("2.000") ?? -1) + "2.000".length,
    ];
    expect(fines[0]).toBeGreaterThan(0);
    expect(new Set(fines).size).toBe(1);
  });
});
