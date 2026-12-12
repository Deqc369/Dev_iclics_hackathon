// CLI for the bookkeeping engine: print the December liquidation for a small
// fixture, plus the numbers behind it, so the arithmetic can be seen working.
// No chain, no wallet, no network. `book.ts` stays pure; only this file talks to
// the console.
//
// Run it with `just -f off-chain/Justfile libro` from the repository root.

import {
  aplicarAbono,
  estadoDeCuenta,
  formatearEstadoDeCuenta,
  formatearLiquidacion,
  formatearMiles,
  type MiembroLiquidacion,
  liquidacion,
  mora,
  type RepartoRegla,
  tablaAmortizacion,
} from "./book.js";

const CUOTA = 50_000;
const MIEMBROS: MiembroLiquidacion[] = [
  { nombre: "Ana", aportes: 900_000, alDia: true, deuda: 0 },
  { nombre: "Beto", aportes: 300_000, alDia: true, deuda: 120_000 },
  { nombre: "Caro", aportes: 600_000, alDia: false, deuda: 0 },
  { nombre: "Dani", aportes: 600_000, alDia: true, retiradoAnticipado: true, deuda: 0 },
];

const REGLA: RepartoRegla = "proporcional_ahorro";

function linea(titulo: string): void {
  console.log("");
  console.log(titulo);
}

function main(): void {
  const multa = mora({ multaPorDia: 2_000, multaPorcentajeCuota: 0, diasDeGracia: 3 }, 12, CUOTA);
  linea("Mora de una cuota con 12 días de atraso y 3 de gracia");
  console.log(
    `  Días cobrables: ${multa.dias} · multa: ${formatearMiles(multa.monto)} ` +
      `(tope ${formatearMiles(multa.tope)}${multa.limitada ? ", limitada" : ""})`,
  );

  const tabla = tablaAmortizacion({ capital: 600_000, tasaMensualBps: 250, plazoMeses: 6 });
  linea("Tabla de amortización de un préstamo de 600.000 al 2,5% mensual a 6 meses");
  console.log("  Mes   Saldo inicial   Interés   Abono capital      Cuota  Saldo final");
  for (const fila of tabla) {
    console.log(
      `  ${String(fila.mes).padStart(3)}` +
        `  ${formatearMiles(fila.saldoInicial).padStart(13)}` +
        `  ${formatearMiles(fila.interes).padStart(9)}` +
        `  ${formatearMiles(fila.abonoCapital).padStart(13)}` +
        `  ${formatearMiles(fila.cuota).padStart(9)}` +
        `  ${formatearMiles(fila.saldoFinal).padStart(11)}`,
    );
  }

  const abono = aplicarAbono({
    saldo: 300_000,
    interesPendiente: 7_500,
    moraPendiente: 4_000,
    monto: 100_000,
  });
  linea("Un abono de 100.000 sobre un saldo de 300.000 con mora e intereses");
  console.log(
    `  Mora ${formatearMiles(abono.mora)} · intereses ${formatearMiles(abono.interes)} · ` +
      `capital ${formatearMiles(abono.capital)} · saldo ${formatearMiles(abono.saldoRestante)}`,
  );

  linea(`Liquidación de diciembre (reparto ${REGLA})`);
  console.log(
    formatearLiquidacion(
      liquidacion({
        aportes: 2_400_000,
        interesesCobrados: 400_000,
        morasCobradas: 60_000,
        gastos: 100_000,
        carteraVencida: 200_000,
        reparto: { regla: REGLA, miembros: MIEMBROS },
      }),
    ),
  );

  linea("Estado de cuenta de Beto");
  console.log(
    formatearEstadoDeCuenta(
      estadoDeCuenta("Beto", [
        { fecha: "2026-02-15", tipo: "aporte", monto: 300_000, nota: "Cuota 1" },
        { fecha: "2026-09-15", tipo: "prestamo", monto: 120_000, nota: "Préstamo" },
      ]),
    ),
  );
}

try {
  main();
} catch (error) {
  // Fail closed, in Spanish: a broken fixture prints the reason and exits
  // non-zero instead of showing a plausible but wrong report.
  console.error(`No pude armar el libro: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
