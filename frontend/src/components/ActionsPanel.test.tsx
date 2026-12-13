// The actions panel must let a round-1 contribution through.
//
// C2 made a round-1 contribution carry a 32-byte commitment, and the one that
// completes the round also needs the seed to draw the order. The panel asks the
// off-chain library whether the action is allowed before enabling the button, so
// that check has to bring both: without them the main action of the app was
// disabled with a contract error nobody could clear.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { NatilleraState, SeedUtxo } from "@natillera/core";

import { I18nProvider } from "../i18nReact";
import { ActionsPanel } from "./ActionsPanel";

const ANA = "aa".repeat(28);
const BETO = "bb".repeat(28);
const CARO = "cc".repeat(28);
const DAY_MS = 86_400_000;
const SEED: SeedUtxo = { txHash: "dd".repeat(32), outputIndex: 0 };

/** Round 1 open, with the given members already paid. */
function roundOne(contributed: string[] = [], commitments: NatilleraState["commitments"] = []): NatilleraState {
  return {
    organizer: ANA,
    members: [ANA, BETO, CARO],
    order: [],
    contribution: 5_000_000n,
    commissionBps: 0n,
    round: 1n,
    collected: [],
    contributed,
    commitments,
    deadline: BigInt(Date.now() + 30 * DAY_MS),
    roundDuration: BigInt(30 * DAY_MS),
    bond: 5_000_000n,
  };
}

function dump(state: NatilleraState, seed?: SeedUtxo): string {
  const never = async () => {
    throw new Error("the test never runs an action");
  };
  return renderToStaticMarkup(
    <I18nProvider>
      <ActionsPanel
        state={state}
        lovelace={5_000_000n}
        keyHash={ANA}
        seed={seed}
        busy={null}
        onRun={async () => {}}
        actions={{
          contribute: never,
          collect: never,
          reorder: never,
          close: never,
          cancel: never,
        }}
      />
    </I18nProvider>,
  );
}

/** The help sentence is printed only when the button is allowed. */
const CONTRIBUTE_HELP = "Suma exactamente un aporte al pozo";

describe("the actions panel in round 1", () => {
  it("enables Aportar when the library has a commitment and the seed", () => {
    const html = dump(roundOne(), SEED);
    expect(html).toContain(CONTRIBUTE_HELP);
    expect(html).not.toContain("commitment");
  });

  it("explains the missing seed when this contribution completes round 1", () => {
    const html = dump(
      roundOne(
        [BETO, CARO],
        [
          [BETO, "11".repeat(32)],
          [CARO, "22".repeat(32)],
        ],
      ),
    );
    expect(html).not.toContain(CONTRIBUTE_HELP);
    expect(html).toContain("Del contrato:");
    expect(html).toContain("turn order must be drawn");
  });
});
