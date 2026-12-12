// The state panel really renders, banner included.
//
// A server render of the real component (no browser, no wallet, no provider) with
// a fixture datum whose deadline already passed: it proves the JSON the app builds
// from a datum reaches the page as a warning a person can read. The dump is
// printed so a reviewer can read the banner instead of trusting that it is there.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { NatilleraState } from "@natillera/core";

import { I18nProvider } from "../i18nReact";
import { StatePanel } from "./StatePanel";

const ANA = "aa".repeat(28);
const BETO = "bb".repeat(28);
const CARO = "cc".repeat(28);

const DAY_MS = 86_400_000;

/** Round 2 of 3, one member paid, and the deadline passed two days ago. */
function estadoVencido(): NatilleraState {
  return {
    organizer: ANA,
    members: [ANA, BETO, CARO],
    order: [ANA, BETO, CARO],
    contribution: 50_000_000n,
    commissionBps: 500n,
    round: 2n,
    collected: [ANA],
    contributed: [BETO],
    deadline: BigInt(Date.now() - 2 * DAY_MS),
    roundDuration: 30n * BigInt(DAY_MS),
    commitments: [],
    bond: 50_000_000n,
  };
}

/**
 * Round 2 of 3, nobody paid yet, deadline five days out. The extra hour keeps the
 * fixture at "5 días" even though the component reads a slightly later clock.
 */
function estadoAbierto(): NatilleraState {
  const deadline = Date.now() + 5 * DAY_MS + 3_600_000;
  return { ...estadoVencido(), contributed: [], deadline: BigInt(deadline) };
}

function dump(state: NatilleraState): string {
  return renderToStaticMarkup(
    <I18nProvider>
      <StatePanel loaded={{ state, lovelace: 50_000_000n }} keyHash={null} />
    </I18nProvider>,
  );
}

/** The banner block only, so the dump shows the sentence under test. */
function banner(html: string): string {
  const start = html.indexOf('<div class="banner');
  const end = html.indexOf("</div>", start);
  return start < 0 || end < 0 ? "" : html.slice(start, end + 6);
}

describe("the state panel", () => {
  it("warns that an open round expired, and how to recover the money", () => {
    const html = dump(estadoVencido());
    const block = banner(html);
    process.stdout.write(`\n[vencido] ${block}\n`);
    expect(block).toContain('class="banner warn"');
    expect(block).toContain("venció hace 2 días");
    expect(block).toContain("cualquier socio que haya aportado puede cancelarla");
    // The banner sits above the facts, not somewhere below them.
    expect(html.indexOf('class="facts"')).toBeGreaterThan(html.indexOf("banner warn"));
  });

  it("only informs how long the round has left while the deadline is ahead", () => {
    const html = dump(estadoAbierto());
    const block = banner(html);
    process.stdout.write(`\n[abierto] ${block}\n`);
    expect(block).toContain('class="banner"');
    expect(block).not.toContain("banner warn");
    expect(block).toContain("vence en 5 días");
  });
});
