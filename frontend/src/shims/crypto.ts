// Browser shim for the Node `crypto` builtin.
//
// Mesh's browser bundle still reaches for `crypto` in two places: `nanoid` (a
// random id) and the CIP-1852 key-derivation helper (`pbkdf2Sync`). The first
// has a Web Crypto equivalent; the second is how a mnemonic becomes a private
// key, which a CIP-30 page never does — the wallet holds the keys and signs.
//
// So this module answers with the Web Crypto API where it can and throws a
// readable error where it cannot. Nothing here is a protocol decision; it only
// keeps the Node-only branches of the dependency out of the browser bundle.

type RandomFillTarget = ArrayBufferView;
type RandomValuesTarget = Int8Array | Uint8Array | Uint8ClampedArray;

function webCrypto(): Crypto {
  const available = globalThis.crypto;
  if (!available || typeof available.getRandomValues !== "function") {
    throw new Error(
      "This browser does not expose the Web Crypto API, so Mesh cannot generate " +
        "random values. Use a current browser over https (or localhost).",
    );
  }
  return available;
}

/** `crypto.randomBytes` — the Web Crypto equivalent. */
export function randomBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  webCrypto().getRandomValues(bytes);
  return bytes;
}

/** `crypto.randomFillSync` — fills the given buffer from Web Crypto. */
export function randomFillSync<T extends RandomFillTarget>(buffer: T): T {
  const view = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  webCrypto().getRandomValues(view);
  return buffer;
}

/** `crypto.getRandomValues` — re-exported so a namespace import still works. */
export function getRandomValues<T extends RandomValuesTarget>(array: T): T {
  webCrypto().getRandomValues(array);
  return array;
}

/** Node-only key derivation: never available in the browser, by design. */
export function pbkdf2Sync(): never {
  throw new Error(
    "pbkdf2Sync is a Node API and is not available in the browser. This page " +
      "signs through a CIP-30 wallet, so it never derives a key from a mnemonic.",
  );
}

const cryptoShim = { getRandomValues, pbkdf2Sync, randomBytes, randomFillSync };

export default cryptoShim;
