import type { Event, EventTemplate } from "nostr-tools";
import { deriveFromMnemonic, type DerivedAccount } from "../account/seedRecovery";
import { fetchNostrAuthChallenge, NOSTR_AUTH_EVENT_KIND, NOSTR_LINK_EVENT_KIND, postNostrAuthVerify } from "./nostrAuthApi";
import { encryptSeedLink, openSeedLink, type DecryptKey } from "./seedLink";

export type NostrSigner = {
  getPublicKey(): Promise<string>;
  signEvent(event: EventTemplate): Promise<Event>;
  decrypt: DecryptKey;
};

function buildAuthTemplate(challengeId: string): EventTemplate {
  return {
    kind: NOSTR_AUTH_EVENT_KIND,
    created_at: Math.floor(Date.now() / 1000),
    tags: [["challenge", challengeId]],
    content: "",
  };
}

function seedForLink(linkAccount: DerivedAccount, words: string): string {
  let derived: DerivedAccount;
  try {
    derived = deriveFromMnemonic(linkAccount.mnemonic || words);
  } catch {
    throw new Error("wrong_seed");
  }
  if (derived.ownerId !== linkAccount.ownerId || derived.rsvpToken !== linkAccount.rsvpToken) {
    throw new Error("wrong_seed");
  }
  return derived.mnemonic;
}

export async function authenticateNostr({
  apiBaseUrl, signer, linkAccount, words, signal, standalone = false,
}: {
  apiBaseUrl: string;
  signer: NostrSigner;
  linkAccount: DerivedAccount | null;
  words: string;
  signal: AbortSignal;
  standalone?: boolean;
}): Promise<DerivedAccount> {
  const mnemonic = linkAccount ? seedForLink(linkAccount, words) : "";
  signal.throwIfAborted();
  const recipient = linkAccount ? await signer.getPublicKey() : null;
  const envelope = recipient ? encryptSeedLink(mnemonic, recipient) : null;
  // Check decryption support before publishing the immutable backup.
  if (envelope) await openSeedLink(envelope, signer.decrypt);
  signal.throwIfAborted();
  const ch = await fetchNostrAuthChallenge(apiBaseUrl);
  if (ch.kind !== NOSTR_AUTH_EVENT_KIND) throw new Error("server_challenge_kind_mismatch");
  signal.throwIfAborted();
  const tpl = buildAuthTemplate(ch.challengeId);
  if (envelope) {
    tpl.kind = NOSTR_LINK_EVENT_KIND;
    tpl.content = JSON.stringify(envelope);
  }
  const signed = await signer.signEvent(tpl);
  if ((recipient && signed.pubkey !== recipient) || signed.kind !== tpl.kind || signed.content !== tpl.content) {
    throw new Error("signer_changed");
  }
  signal.throwIfAborted();
  const v = await postNostrAuthVerify(apiBaseUrl, signed);
  signal.throwIfAborted();
  if (linkAccount && envelope) {
    if (!v.seedLink) throw new Error("invalid_verify_payload");
    // A retry or competing request returns the already stored envelope.
    if (v.seedLink.wrappedKey !== envelope.wrappedKey ||
        v.seedLink.sender !== envelope.sender || v.seedLink.encryptedSeed !== envelope.encryptedSeed) {
      const previous = await openSeedLink(v.seedLink, signer.decrypt);
      if (previous.mnemonic !== mnemonic) throw new Error("seed_link_conflict");
    }
    signal.throwIfAborted();
    return { ...linkAccount, nostrPubkeyBech32: v.npub };
  }
  if (v.seedLink && !standalone) {
    const account = await openSeedLink(v.seedLink, signer.decrypt);
    signal.throwIfAborted();
    return { ...account, mnemonic: "", seedBackedUpConfirmed: true, nostrPubkeyBech32: v.npub };
  }
  return {
    mnemonic: v.mnemonic, ownerId: v.ownerId, rsvpToken: v.rsvpToken,
    authMethod: "nostr", nostrPubkeyBech32: v.npub, seedBackedUpConfirmed: false,
  };
}
