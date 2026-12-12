import { describe, expect, it } from "vitest";

import { hexToBytes, SubmitApiSubmitter } from "./submitapi.js";

const TX_ID = "a".repeat(64);
const SIGNED = "84a400d901028182582024252a78e1d13f74ceeb97018ca857f4ef72b092554096ccde6e42c2850395af00";

type Call = { url: string; init: RequestInit };

function fakeFetch(response: { status?: number; body: string }) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const status = response.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => response.body,
    } as Response;
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const submitter = (fetchImpl: typeof fetch) =>
  new SubmitApiSubmitter({
    url: "https://cardano-preview.submitapi-m1.demeter.run/",
    apiKey: "resource-key",
    fetchImpl,
  });

describe("hexToBytes", () => {
  it("decodes CBOR hex, tolerating a 0x prefix and whitespace", () => {
    expect(Array.from(hexToBytes(" 0x84a4\n"))).toEqual([0x84, 0xa4]);
  });

  it("rejects anything that is not whole-byte hex", () => {
    expect(() => hexToBytes("")).toThrow(/hex-encoded/);
    expect(() => hexToBytes("84a")).toThrow(/hex-encoded/);
    expect(() => hexToBytes("zz")).toThrow(/hex-encoded/);
  });
});

describe("SubmitApiSubmitter", () => {
  it("posts the raw transaction bytes to /api/submit/tx with the resource key", async () => {
    const { fetchImpl, calls } = fakeFetch({ body: JSON.stringify({ txId: TX_ID }) });
    const txId = await submitter(fetchImpl).submitTx(SIGNED);

    expect(txId).toBe(TX_ID);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://cardano-preview.submitapi-m1.demeter.run/api/submit/tx");
    const headers = calls[0].init.headers as Record<string, string>;
    // The Submit API authenticates with this exact header; anything else is a 401.
    expect(headers["dmtr-api-key"]).toBe("resource-key");
    expect(headers["Content-Type"]).toBe("application/cbor");
    // Bytes, not the hex string: the API decodes the body as CBOR.
    const body = calls[0].init.body as Uint8Array;
    expect(body).toBeInstanceOf(Uint8Array);
    expect(Array.from(body.slice(0, 4))).toEqual([0x84, 0xa4, 0x00, 0xd9]);
  });

  it("surfaces the node's rejection with its status and body", async () => {
    const { fetchImpl } = fakeFetch({
      status: 400,
      body: '{"contents":{"contents":["DecoderErrorDeserialiseFailure \\"Shelley Tx\\" ..."]}}',
    });
    await expect(submitter(fetchImpl).submitTx(SIGNED)).rejects.toThrow(
      /HTTP 400[\s\S]*DecoderErrorDeserialiseFailure/,
    );
  });

  it("accepts a bare tx id when the node omits the JSON wrapper", async () => {
    const { fetchImpl } = fakeFetch({ body: `${TX_ID}\n` });
    await expect(submitter(fetchImpl).submitTx(SIGNED)).resolves.toBe(TX_ID);
  });

  it("fails loudly when the response carries no tx id", async () => {
    const { fetchImpl } = fakeFetch({ body: "<html>gateway</html>" });
    await expect(submitter(fetchImpl).submitTx(SIGNED)).rejects.toThrow(/could not read a tx id/);
  });
});
