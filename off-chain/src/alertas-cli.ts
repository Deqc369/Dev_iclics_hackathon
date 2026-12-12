// The alert report: what needs attention in a natillera, printed as plain
// Spanish, one line per fact.
//
// This file decides nothing and words nothing. `alertas.ts` reads the datum and
// returns the facts; `alertas-report.ts` turns them into sentences; here they are
// only printed, next to the natillera they belong to. That split is what lets the
// decision and the copy be tested without a provider — the part that needs the
// chain is exactly the part that has no judgement in it.
//
//   npx tsx src/alertas-cli.ts                      # the one in natillera.json
//   npx tsx src/alertas-cli.ts <txHash#index> ...   # and/or these seeds
//
// Exit code 1 when there is something urgent (a round whose deadline passed, or
// a natillera that could not be read); 0 otherwise. That is what makes it usable
// from a cron job or a `just` recipe: the code is the signal, the lines are the
// message.
//
// Run it with `just -f off-chain/Justfile alertas` from the repository root.

import { existsSync, readFileSync } from "node:fs";

import { type Alert, evaluarAlertas, hayUrgente } from "./alertas.js";
import { formatearAlertas, resumen } from "./alertas-report.js";
import { NatilleraContract, type SeedUtxo } from "./natillera.js";
import {
  createWalletFromEnv,
  type GiftCardEnv,
  loadEnv,
  resolveNetwork,
} from "./node.js";

/** Where the natillera of reference is recorded (same file as the other CLIs). */
export const NATILLERA_FILE = "natillera.json";

/**
 * The natillera was closed: `findStateUtxo()` refuses with this sentence when no
 * UTxO holds the state token any more, because `Cerrar` burned it. That is a
 * closed club, not a broken read, so the report says so instead of failing.
 * Matching the sentence is the price of not adding a second chain read.
 */
const CLOSED_PREFIX = "No natillera state UTxO found";

type Deployment = { seedUtxo: SeedUtxo };

function loadDeployment(path = NATILLERA_FILE): Deployment | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as Deployment;
}

function requireEnv(): GiftCardEnv {
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(
      `Missing required configuration: ${env.missing.join(", ")}. ` +
        "See the .env reference in ../README.md.",
    );
  }
  return env.env;
}

/** `txHash#index` → a seed. Anything else is refused with the shape it needs. */
function parseSeed(raw: string): SeedUtxo {
  const [txHash, index, ...rest] = raw.split("#");
  if (txHash === undefined || index === undefined || rest.length > 0 || !/^\d+$/.test(index)) {
    throw new Error(
      `A seed is written txHash#outputIndex (64 hex characters, then a number); got "${raw}".`,
    );
  }
  return { txHash, outputIndex: Number(index) };
}

/** Two seeds naming the same natillera are one natillera. */
function uniqueSeeds(seeds: readonly SeedUtxo[]): SeedUtxo[] {
  const seen = new Set<string>();
  return seeds.filter((seed) => {
    const key = `${seed.txHash}#${seed.outputIndex}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The alerts of one natillera, read from the chain. `null` when it is closed. */
async function alertsOf(
  seed: SeedUtxo,
  env: GiftCardEnv,
  now: number,
): Promise<{ alerts: Alert[]; unit: string }> {
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const contract = new NatilleraContract({ provider, network, wallet, seed });
  const unit = contract.getScripts().stateTokenUnit;
  try {
    const { state, lovelace } = await contract.readState();
    return { alerts: evaluarAlertas(state, lovelace, now), unit };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.startsWith(CLOSED_PREFIX)) {
      return { alerts: evaluarAlertas(null, 0n, now), unit };
    }
    throw err;
  }
}

async function main(): Promise<number> {
  const now = Date.now();
  const deployment = loadDeployment();
  const fromArgs = process.argv.slice(2).map(parseSeed);
  const seeds = uniqueSeeds([...(deployment ? [deployment.seedUtxo] : []), ...fromArgs]);

  if (seeds.length === 0) {
    throw new Error(
      `No natillera: ${NATILLERA_FILE} is missing and no seed was given. ` +
        "Create one first, or pass its seed: npx tsx src/alertas-cli.ts <txHash#index>",
    );
  }

  const env = requireEnv();
  const todas: Alert[] = [];
  for (const seed of seeds) {
    const { alerts, unit } = await alertsOf(seed, env, now);
    console.log(`natillera ${unit}`);
    console.log(`  seed: ${seed.txHash}#${seed.outputIndex}`);
    for (const line of formatearAlertas(alerts)) console.log(`  ${line}`);
    todas.push(...alerts);
  }

  console.log(resumen(todas));
  return hayUrgente(todas) ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
