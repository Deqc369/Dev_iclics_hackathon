import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { deserializeAddress, type BuiltTx } from "@meshsdk/core";

import {
  NatilleraContract,
  type NatilleraState,
  type SeedUtxo,
} from "./natillera.js";
import {
  createWalletFromEnv,
  type ChainProvider,
  DEPLOYMENT_FILE,
  type GiftCardEnv,
  loadDeployment as loadSettingsDeployment,
  loadEnv,
  resolveNetwork,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";
import { ProtocolSettings, type SettingsDeployment } from "./settings.js";

// Runnable entry point for the natillera flows. Node-only (it reads the
// environment and persists the seed), so it lives outside the browser-safe
// library entry point — exactly like src/cli.ts, which it mirrors.
//
//   npx tsx src/cli-natillera.ts status
//   npx tsx src/cli-natillera.ts create <members> <order|-> <contribution> <commissionBps>
//   npx tsx src/cli-natillera.ts contribute
//   npx tsx src/cli-natillera.ts collect
//   npx tsx src/cli-natillera.ts reorder <order> <signers>
//   npx tsx src/cli-natillera.ts close
//   npx tsx src/cli-natillera.ts pausar
//   npx tsx src/cli-natillera.ts reanudar
//
// v3: `pausar` / `reanudar` propose and apply `pause_protocol = true|false`
// through the contracts-library Settings bindings (./settings.ts), the same
// instance the gift card uses. While it is `true` no pot is paid out (`Cobrar`
// is rejected by the validator); contributing, reordering, closing and
// cancelling keep working.
//
// `members`, `order` and `signers` are comma-separated verification key hashes;
// the token `me` stands for the wallet's own payment key. `-` as `<order>` means
// the members' order. Secrets come from loadEnv() (the single gitignored
// ../.env), never from the command line.
//
// The state token policy is parameterised by one seed UTxO, so the seed is the
// natillera's identity: `create` records it in natillera.json (public chain
// data, safe to commit) and every later command reads it from there.

/** Where the seed of the created natillera is persisted. */
export const NATILLERA_FILE = "natillera.json";

type NatilleraDeployment = { seedUtxo: SeedUtxo };

function loadDeployment(path = NATILLERA_FILE): NatilleraDeployment | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as NatilleraDeployment;
}

function saveDeployment(deployment: NatilleraDeployment, path = NATILLERA_FILE): void {
  writeFileSync(path, `${JSON.stringify(deployment, null, 2)}\n`);
}

function requireEnv(): GiftCardEnv {
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(
      `Missing required configuration: ${env.missing.join(", ")}. See the .env reference in ../README.md.`,
    );
  }
  return env.env;
}

function walletKeyHash(changeAddress: string): string {
  const { pubKeyHash } = deserializeAddress(changeAddress);
  if (!pubKeyHash) throw new Error("The wallet's change address has no payment key");
  return pubKeyHash;
}

/** Split a comma-separated list of key hashes, resolving `me` to the wallet. */
function keyList(raw: string, me: string): string[] {
  if (raw.trim() === "") return [];
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "")
    .map((item) => (item === "me" ? me : item));
}

/** Sign with the wallet and submit; report the keys a multi-party flow still needs. */
async function signAndSubmit(
  built: BuiltTx,
  provider: ChainProvider,
  address: string,
): Promise<void> {
  await built.sign();
  if (built.missing.length > 0) {
    const keys = built.missing.map((key) => key.keyHash).join(", ");
    throw new Error(
      `The transaction needs ${built.missing.length} more signature(s): ${keys}. ` +
        "Collect them with `built.partialTx` and submit with `addWitnesses`.",
    );
  }
  await built.submit();
  await waitForTx(provider, built.txHash, address);
}

/** Wire the wallet, provider and network to a contract for `seed`. */
async function connect(seed: SeedUtxo) {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  // v3: the natillera is bound to the Settings instance saved by
  // `settings-init`. The hash of that script is a validator parameter, so the
  // natillera and the Settings must be read from the same deployment.
  const settings = requireSettingsDeployment();
  const contract = new NatilleraContract({ provider, network, wallet, seed, settings: { deployment: settings } });
  return { contract, provider, wallet, settings };
}

/** The Settings deployment this chain's natilleras are gated by. */
function requireSettingsDeployment(): SettingsDeployment {
  const deployment = loadSettingsDeployment();
  if (deployment === null) {
    throw new Error(
      `No Settings instance (${DEPLOYMENT_FILE} missing). Launch one first: ` +
        "npx tsx src/cli.ts settings-init — the natillera validator is parameterised by it.",
    );
  }
  return deployment;
}

function printState(state: NatilleraState, lovelace: bigint): void {
  const memberCount = state.members.length;
  console.log(`organizer:    ${state.organizer}`);
  console.log(`members (${memberCount}):`);
  for (const member of state.members) console.log(`  - ${member}`);
  console.log(`order:`);
  state.order.forEach((member, index) => {
    const taken = state.collected.includes(member) ? " (collected)" : "";
    console.log(`  ${index + 1}. ${member}${taken}`);
  });
  console.log(`contribution: ${state.contribution} lovelace per member per round`);
  console.log(`commission:   ${state.commissionBps} basis points`);
  console.log(`round:        ${state.round} of ${memberCount}`);
  console.log(`contributed:  ${state.contributed.length}/${memberCount} this round`);
  console.log(`collected:    ${state.collected.length}/${memberCount}`);
  console.log(`pot locked:   ${lovelace} lovelace`);
  const payee = state.round >= 1n && state.round <= BigInt(memberCount)
    ? state.order[Number(state.round - 1n)]
    : undefined;
  if (payee === undefined) {
    console.log("status:       every round paid; ready to close");
  } else {
    console.log(`this turn:    ${payee}`);
  }
}

async function status(): Promise<void> {
  const deployment = loadDeployment();
  if (deployment === null) {
    throw new Error(
      `No natillera (${NATILLERA_FILE} missing). Create one first: ` +
        "npx tsx src/cli-natillera.ts create <members> <order|-> <contribution> <commissionBps>",
    );
  }
  const { contract, wallet } = await connect(deployment.seedUtxo);
  const { state, lovelace, utxo } = await contract.readState();
  const scripts = contract.getScripts();
  console.log(`natillera ${scripts.stateTokenUnit}`);
  console.log(`  state UTxO: ${utxo.input.txHash}#${utxo.input.outputIndex}`);
  console.log(`  address:    ${scripts.stateAddress}`);
  console.log(`  settings:   ${scripts.settingsPolicyId}`);
  console.log(`  wallet:     ${await wallet.getChangeAddress()}`);
  printState(state, lovelace);
}

/**
 * Pause (`true`) or resume (`false`) the protocol through the contracts-library
 * Settings instance: propose the new value, wait out the apply delay, apply it.
 * While `pause_protocol` is `true` the natillera validator rejects `Cobrar`, so
 * no pot is paid out; every other redeemer keeps working.
 */
async function setPaused(paused: boolean): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const address = await wallet.getChangeAddress();
  const network = await resolveNetwork(env, provider);
  const settings = new ProtocolSettings({
    provider,
    wallet,
    network,
    deployment: requireSettingsDeployment(),
  });

  const state = await settings.read();
  if (state.paused === paused && state.pending === null) {
    // The Settings validator rejects a proposal that changes nothing.
    console.log(`Already pause_protocol = ${paused}; nothing to do.`);
    return;
  }

  let applyAfter: number;
  if (state.pending?.paused === paused) {
    applyAfter = state.pending.applyAfter;
    console.log(`pause_protocol = ${paused} is already proposed; applying it.`);
  } else {
    const proposal = await settings.proposePaused(paused);
    await proposal.built.sign();
    await proposal.built.submit();
    await waitForTx(provider, proposal.built.txHash, address);
    console.log(`Proposed pause_protocol = ${paused}.`);
    console.log(`  tx: ${proposal.built.txHash}`);
    applyAfter = proposal.applyAfter;
  }

  console.log(`Waiting until ${new Date(applyAfter).toISOString()} to apply it…`);
  await waitUntil(provider, applyAfter);

  const apply = await settings.apply();
  await apply.sign();
  await apply.submit();
  await waitForTx(provider, apply.txHash, address);
  console.log(`Applied: pause_protocol = ${paused}.`);
  console.log(`  tx: ${apply.txHash}`);
}

async function create(
  membersRaw: string,
  orderRaw: string,
  contributionRaw: string,
  commissionRaw: string,
): Promise<void> {
  if (loadDeployment() !== null) {
    throw new Error(
      `${NATILLERA_FILE} already exists: this seed already seeded a natillera. ` +
        `Delete it only if that natillera was never created on chain.`,
    );
  }
  const contribution = BigInt(contributionRaw);
  const commissionBps = BigInt(commissionRaw);

  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const address = await wallet.getChangeAddress();
  const me = walletKeyHash(address);
  const members = keyList(membersRaw, me);
  const order = orderRaw.trim() === "-" ? members : keyList(orderRaw, me);

  // On a local devnet, fund the wallet from the faucet so a fresh key has
  // funds and collateral. No-op (and unnecessary) on a public network.
  if (await topupOnDevnet(provider, address, "10000")) {
    console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);
  }

  // The seed is a UTxO the wallet can spend: the mint policy is one-shot on it.
  const utxos = await wallet.getUtxos();
  const seed = utxos[0];
  if (seed === undefined) throw new Error("No UTxOs found in wallet; fund it first.");
  const seedUtxo: SeedUtxo = { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex };

  const network = await resolveNetwork(env, provider);
  const contract = new NatilleraContract({
    provider,
    network,
    wallet,
    seed: seedUtxo,
    settings: { deployment: requireSettingsDeployment() },
  });
  const built = await contract.create({ members, order, contribution, commissionBps });

  await signAndSubmit(built, provider, address);
  saveDeployment({ seedUtxo });

  const scripts = contract.getScripts();
  console.log(`Natillera created with ${members.length} members.`);
  console.log(`  tx:        ${built.txHash}`);
  console.log(`  state:     ${scripts.stateAddress}`);
  console.log(`  token:     ${scripts.stateTokenUnit}`);
  console.log(`  seed:      ${seedUtxo.txHash}#${seedUtxo.outputIndex}`);
  console.log(`  saved to ${NATILLERA_FILE}.`);
}

async function flow(
  command: "contribute" | "collect" | "close" | "reorder",
  orderRaw = "",
  signersRaw = "",
): Promise<void> {
  const deployment = loadDeployment();
  if (deployment === null) {
    throw new Error(`No natillera (${NATILLERA_FILE} missing). Create one first.`);
  }
  const { contract, provider, wallet } = await connect(deployment.seedUtxo);
  const address = await wallet.getChangeAddress();
  const me = walletKeyHash(address);

  let built: BuiltTx;
  if (command === "contribute") {
    built = await contract.contribute();
  } else if (command === "collect") {
    built = await contract.collect();
  } else if (command === "close") {
    built = await contract.close();
  } else {
    const newOrder = keyList(orderRaw, me);
    const approvers = keyList(signersRaw, me);
    built = await contract.reorder(newOrder, approvers);
  }

  await signAndSubmit(built, provider, address);
  console.log(`Submitted the ${command} transaction.`);
  console.log(`  tx:  ${built.txHash}`);
  console.log("Read the new state with:  npx tsx src/cli-natillera.ts status");
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case undefined:
    case "status":
      await status();
      break;
    case "pausar":
      await setPaused(true);
      break;
    case "reanudar":
      await setPaused(false);
      break;
    case "create":
      if (args.length < 4) {
        throw new Error(
          "usage: create <members,comma,separated> <order|-> <contributionLovelace> <commissionBps>",
        );
      }
      await create(args[0]!, args[1]!, args[2]!, args[3]!);
      break;
    case "contribute":
      await flow("contribute");
      break;
    case "collect":
      await flow("collect");
      break;
    case "reorder":
      if (args.length < 1) {
        throw new Error("usage: reorder <order,comma,separated> [signers,comma,separated]");
      }
      await flow("reorder", args[0]!, args[1] ?? "");
      break;
    case "close":
      await flow("close");
      break;
    default:
      throw new Error(
        `Unknown command "${command}". ` +
          "Use: status | create | contribute | collect | reorder | close | pausar | reanudar",
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
