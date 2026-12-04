import { afterEach, expect, it, vi } from "vitest";
import { BUNKER_TIMEOUT_MS, createBunkerDecrypt } from "./bunkerDecrypt";

afterEach(() => vi.useRealTimers());

it.each(["abort", "timeout"] as const)("releases a pending bunker decryption on %s", async (cause) => {
  vi.useFakeTimers();
  const controller = new AbortController();
  let rejectLate!: (reason: Error) => void;
  const pending = new Promise<string>((_, reject) => { rejectLate = reject; });
  const decrypt = createBunkerDecrypt({ nip44Decrypt: () => pending }, controller.signal);
  const result = decrypt("sender", "ciphertext");
  if (cause === "abort") controller.abort(new Error("modal closed"));
  else vi.advanceTimersByTime(BUNKER_TIMEOUT_MS);
  await expect(result).rejects.toThrow(cause === "abort" ? "modal closed" : "bunker_decrypt_timeout");
  expect(vi.getTimerCount()).toBe(0);
  rejectLate(new Error("late bunker response"));
});

it("cleans up after success and skips requests after cancellation", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const signer = { nip44Decrypt: vi.fn().mockResolvedValue("key") };
  const decrypt = createBunkerDecrypt(signer, controller.signal);
  await expect(decrypt("sender", "ciphertext")).resolves.toBe("key");
  expect(vi.getTimerCount()).toBe(0);
  controller.abort();
  await expect(decrypt("sender", "ciphertext")).rejects.toBe(controller.signal.reason);
  expect(signer.nip44Decrypt).toHaveBeenCalledTimes(1);
});
