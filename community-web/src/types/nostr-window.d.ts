import type { Event, EventTemplate } from "nostr-tools";

export {};

declare global {
  interface Window {
    nostr?: {
      getPublicKey(): Promise<string>;
      nip44?: { decrypt(sender: string, ciphertext: string): Promise<string> };
      signEvent(event: EventTemplate): Promise<Event>;
    };
  }
}
