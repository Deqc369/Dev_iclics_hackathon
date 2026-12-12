// The Spanish wording of the alert report.
//
// `alertas.ts` decides; this file only speaks. Keeping the sentences here — pure,
// no chain, no `console`, no environment — is what lets the report be tested at
// all: the CLI in `alertas-cli.ts` becomes a reader that prints lines and exits,
// and every sentence it can print is pinned by `alertas-report.test.ts`.
//
// The vocabulary is the one the rest of the project uses: ronda, aporte, pozo,
// plazo, socio, natillera. Usted, not voseo.

import { type Alert, hayUrgente } from "./alertas.js";

/**
 * A duration as plain Spanish: days once there is one, hours inside the last
 * day, and "menos de 1 hora" when there is almost no room left. The sign is
 * carried by the sentence ("vence en" / "venció hace"), never by the number.
 */
export function duracion(days: number, hours: number): string {
  const dias = Math.abs(days);
  if (dias >= 1) return dias === 1 ? "1 día" : `${dias} días`;
  const horas = Math.abs(hours);
  if (horas >= 1) return horas === 1 ? "1 hora" : `${horas} horas`;
  return "menos de 1 hora";
}

/**
 * One fact, worded. `urgente:` and `aviso:` prefix the two severities that ask
 * for attention, so a reader scanning the output sees them before the sentence.
 */
export function linea(alert: Alert): string {
  const prefijo =
    alert.severity === "urgent" ? "urgente: " : alert.severity === "warn" ? "aviso: " : "";
  switch (alert.code) {
    case "roundOpen":
      return `ronda ${alert.round} de ${alert.members} · aportaron ${alert.paid}/${alert.members}`;
    case "roundIncomplete":
      return (
        `faltan ${alert.missing} aportes; el pozo de esta ronda será de ` +
        `${alert.pot} lovelace`
      );
    case "noContributions":
      return `${prefijo}nadie aportó todavía`;
    case "deadlineAhead":
      return (
        `${prefijo}el plazo de esta ronda vence en ` +
        duracion(alert.daysLeft ?? 0, alert.hoursLeft ?? 0)
      );
    case "deadlineExpired":
      return (
        `${prefijo}el plazo de esta ronda venció hace ` +
        duracion(alert.daysLeft ?? 0, alert.hoursLeft ?? 0)
      );
    case "roundComplete":
      return "la ronda está completa: se puede cobrar";
    case "natilleraComplete":
      return (
        `la natillera está completa: se puede cerrar ` +
        `(${alert.held} lovelace en el validador)`
      );
    case "natilleraClosed":
      return "la natillera está cerrada";
  }
}

/** Every fact as one line, in the order `evaluarAlertas` returned them. */
export function formatearAlertas(alerts: readonly Alert[]): string[] {
  return alerts.map(linea);
}

/** The closing line: says whether the exit code is 1, and why. */
export function resumen(alerts: readonly Alert[]): string {
  return hayUrgente(alerts)
    ? "hay algo urgente: revise el plazo de la ronda abierta."
    : "sin alertas urgentes.";
}
