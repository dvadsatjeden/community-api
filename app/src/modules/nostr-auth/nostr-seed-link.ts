import { readSnapshot, transaction, writeSnapshot } from "../../storage/database.js";

// A signer's immutable recovery envelope. All cryptography happens in the client.
export type SeedLink = { sender: string; wrappedKey: string; encryptedSeed: string };

export function parseSeedLink(value: unknown): SeedLink {
  if (!value || typeof value !== "object") throw new Error("invalid_seed_link");
  const { sender, wrappedKey, encryptedSeed } = value as Partial<SeedLink>;
  const isCiphertext = (field: unknown): field is string => {
    if (typeof field !== "string" || field.length < 132 || field.length > 512) return false;
    const bytes = Buffer.from(field, "base64");
    return bytes[0] === 2 && bytes.toString("base64") === field;
  };
  if (typeof sender !== "string" || !/^[a-f0-9]{64}$/.test(sender) ||
      !isCiphertext(wrappedKey) || !isCiphertext(encryptedSeed)) throw new Error("invalid_seed_link");
  return { sender, wrappedKey, encryptedSeed };
}

export function seedLinkForSigner(pubkey: string, requested?: SeedLink): SeedLink | null {
  const name = `nostr-seed-link:${pubkey}`;
  if (!requested) return readSnapshot<SeedLink>(name);
  return transaction(() => {
    const stored = readSnapshot<SeedLink>(name);
    if (stored) return stored;
    writeSnapshot(name, requested);
    return requested;
  });
}
