import type { ISubmitter } from "@meshsdk/core";

/**
 * Submitter for a Demeter Submit API resource (a `cardano-submit-api` node).
 *
 * Why this exists: a Demeter resource is scoped to one service. A Submit API
 * key can broadcast a signed transaction but cannot index UTxOs, so it cannot
 * replace the Blockfrost-compatible provider this project uses as its fetcher.
 * It replaces only the *submission* half:
 *
 *   fetcher    <- Blockfrost-compatible Demeter resource (`...blockfrost-m1...`)
 *   submitter  <- this class, against the Submit API resource
 *
 * Endpoint contract (verified against Demeter):
 *   POST <url>/api/submit/tx
 *   dmtr-api-key: <key>
 *   Content-Type: application/cbor
 *   body: the signed transaction bytes
 *   -> 200 {"txId": "<hash>"}, 4xx with a Cardano decoder/validation error
 */
export type SubmitApiOptions = {
  /** Resource base URL, e.g. https://cardano-preview.submitapi-m1.demeter.run */
  url: string;
  /** The resource key, sent in the `dmtr-api-key` header. */
  apiKey: string;
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
};

/** Hex string -> bytes, without pulling in a dependency. */
export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/, "");
  if (clean.length === 0 || clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new Error("submitapi: expected a hex-encoded transaction");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export class SubmitApiSubmitter implements ISubmitter {
  private readonly endpoint: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: SubmitApiOptions) {
    this.endpoint = `${options.url.replace(/\/+$/, "")}/api/submit/tx`;
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /**
   * Submit a signed transaction. `tx` is the CBOR hex MeshWallet hands to a
   * submitter; the Submit API wants raw bytes, not hex.
   */
  async submitTx(tx: string): Promise<string> {
    const res = await this.fetchImpl(this.endpoint, {
      method: "POST",
      headers: {
        "dmtr-api-key": this.apiKey,
        "Content-Type": "application/cbor",
      },
      body: hexToBytes(tx),
    });

    const body = await res.text();
    if (!res.ok) {
      throw new Error(
        `submitapi: HTTP ${res.status} from the Submit API — ${body.trim() || "no body"}`,
      );
    }

    // cardano-submit-api answers with JSON {"txId": "..."}; tolerate a bare hash.
    try {
      const parsed = JSON.parse(body) as { txId?: string };
      if (parsed.txId) return parsed.txId;
    } catch {
      // not JSON — fall through
    }
    const bare = body.trim();
    if (/^[0-9a-fA-F]{64}$/.test(bare)) return bare;
    throw new Error(`submitapi: could not read a tx id from the response: ${bare}`);
  }
}
