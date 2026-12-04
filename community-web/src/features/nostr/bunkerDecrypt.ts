import type { BunkerSigner } from "nostr-tools/nip46";
import type { DecryptKey } from "./seedLink";

export const BUNKER_TIMEOUT_MS = 300_000;

export function createBunkerDecrypt(signer: Pick<BunkerSigner, "nip44Decrypt">, signal: AbortSignal): DecryptKey {
  return async (sender, payload) => {
    signal.throwIfAborted();
    // nip44Decrypt has no cancellation API. Stop waiting so the caller can close the bunker.
    let rejectWait!: (reason: unknown) => void;
    const interrupted = new Promise<never>((_, reject) => { rejectWait = reject; });
    const onAbort = () => rejectWait(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => rejectWait(new Error("bunker_decrypt_timeout")), BUNKER_TIMEOUT_MS);
    try {
      return await Promise.race([interrupted, signer.nip44Decrypt(sender, payload)]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  };
}
