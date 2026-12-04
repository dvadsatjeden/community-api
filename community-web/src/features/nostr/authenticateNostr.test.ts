import { afterEach, expect, it, vi } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey, nip19, nip44, type Event } from "nostr-tools";
import { deriveFromMnemonic, generateMnemonic } from "../account/seedRecovery";
import { authenticateNostr } from "./authenticateNostr";
import { NOSTR_AUTH_EVENT_KIND, NOSTR_LINK_EVENT_KIND } from "./nostrAuthApi";
import type { SeedLink } from "./seedLink";

afterEach(() => vi.unstubAllGlobals());

it("opens the linked seed account by default on a fresh Nostr login without entering words", async () => {
  const words = generateMnemonic();
  const seed = deriveFromMnemonic(words);
  const local = { ...seed, mnemonic: "", seedBackedUpConfirmed: true };
  const secret = generateSecretKey();
  const pubkey = getPublicKey(secret);
  const npub = nip19.npubEncode(pubkey);
  const native = { ...deriveFromMnemonic(generateMnemonic()), nostrPubkeyHex: pubkey, npub };
  let saved: SeedLink | undefined;
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (!init) return Response.json({ challengeId: "test", kind: NOSTR_AUTH_EVENT_KIND });
    const { event } = JSON.parse(String(init.body)) as { event: Event };
    if (event.kind === NOSTR_LINK_EVENT_KIND) saved ??= JSON.parse(event.content);
    expect(init.body).not.toContain(words);
    expect(init.body).not.toContain(seed.rsvpToken);
    expect(init.body).not.toContain(nip19.nsecEncode(secret));
    return Response.json({ ...native, seedLink: saved });
  });
  vi.stubGlobal("fetch", fetch);
  const options = {
    apiBaseUrl: "https://api.invalid", signal: new AbortController().signal,
    signer: {
      getPublicKey: async () => pubkey,
      signEvent: async (tpl: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(tpl, secret),
      decrypt: async (sender: string, payload: string) =>
        nip44.v2.decrypt(payload, nip44.v2.utils.getConversationKey(secret, sender)),
    },
  };
  await expect(authenticateNostr({ ...options, linkAccount: local, words: generateMnemonic() })).rejects.toThrow("wrong_seed");
  expect(fetch).not.toHaveBeenCalled();
  const login = () => authenticateNostr({ ...options, linkAccount: null, words: "" });
  expect(await login()).toMatchObject({ ownerId: native.ownerId, authMethod: "nostr" });
  for (let i = 0; i < 2; i++) {
    expect(await authenticateNostr({ ...options, linkAccount: local, words })).toEqual({ ...local, nostrPubkeyBech32: npub });
  }
  expect(await login()).toEqual({ ...local, nostrPubkeyBech32: npub });
  await expect(authenticateNostr({
    ...options, linkAccount: null, words: "",
    signer: { ...options.signer, decrypt: async () => { throw new Error("decryption denied"); } },
  })).rejects.toThrow("decryption denied");
  expect(await authenticateNostr({ ...options, linkAccount: null, words: "", standalone: true }))
    .toMatchObject({ ownerId: native.ownerId, authMethod: "nostr" });
  await expect(authenticateNostr({ ...options, linkAccount: deriveFromMnemonic(generateMnemonic()), words: "" }))
    .rejects.toThrow("seed_link_conflict");
});
