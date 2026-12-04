import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { generateSecretKey, getPublicKey, nip44 } from "nostr-tools";
import { deriveFromMnemonic } from "../account/seedRecovery";

export type SeedLink = { sender: string; wrappedKey: string; encryptedSeed: string };
export type DecryptKey = (sender: string, wrappedKey: string) => Promise<string>;

// The signer only handles a random wrapping key, including when using a bunker.
export function encryptSeedLink(mnemonic: string, recipient: string): SeedLink {
  const senderKey = generateSecretKey();
  const backupKey = generateSecretKey();
  const shared = nip44.v2.utils.getConversationKey(senderKey, recipient);
  try {
    return {
      sender: getPublicKey(senderKey),
      wrappedKey: nip44.v2.encrypt(bytesToHex(backupKey), shared),
      encryptedSeed: nip44.v2.encrypt(mnemonic, backupKey),
    };
  } finally {
    shared.fill(0);
    senderKey.fill(0);
    backupKey.fill(0);
  }
}

export async function openSeedLink(link: SeedLink, decrypt: DecryptKey) {
  const key = hexToBytes(await decrypt(link.sender, link.wrappedKey));
  try {
    return deriveFromMnemonic(nip44.v2.decrypt(link.encryptedSeed, key));
  } finally {
    key.fill(0);
  }
}
