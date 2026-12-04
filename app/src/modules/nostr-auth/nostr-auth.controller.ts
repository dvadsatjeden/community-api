import { parseSeedLink, seedLinkForSigner, type SeedLink } from "./nostr-seed-link.js";
import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { nip19, verifyEvent, type Event } from "nostr-tools";
import { deriveNostrCredentials } from "./nostr-crypto.js";
import { CHALLENGE_TTL_SEC, getNostrChallengeStore } from "./nostr-challenge-store.js";

/** Custom auth event kind for Dvadsatjeden community-api (documented in API_CONTRACTS). */
export const NOSTR_AUTH_EVENT_KIND = 27241;
export const NOSTR_LINK_EVENT_KIND = 27242;

function getSecret(): string | null {
  const s = process.env.NOSTR_AUTH_SECRET?.trim();
  return s && s.length > 0 ? s : null;
}

export function isNostrAuthConfigured(): boolean {
  return getSecret() !== null;
}

function extractChallengeTag(event: Event): string | null {
  for (const t of event.tags) {
    if (t[0] === "challenge" && typeof t[1] === "string" && t[1].length > 0) {
      return t[1];
    }
  }
  return null;
}

function logNostrStoreError(context: string, challengeId: string, err: unknown): void {
  const name = err instanceof Error ? err.name : "NonError";
  const message = err instanceof Error ? err.message : String(err);
  console.error(context, { challengeId, name, message });
}

/** Prevent caches/proxies from storing one-time challenges or credentials. */
function setNoStoreAuthHeaders(res: Response): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
}

export async function nostrAuthChallengeGet(_req: Request, res: Response): Promise<void> {
  const secret = getSecret();
  if (!secret) {
    res.status(503).json({ error: "nostr_auth_not_configured" });
    return;
  }
  const challengeId = randomBytes(16).toString("hex");
  try {
    const store = await getNostrChallengeStore();
    await store.setChallenge(challengeId);
  } catch (err) {
    logNostrStoreError("[nostr-auth] getNostrChallengeStore / setChallenge failed", challengeId, err);
    res.status(503).json({ error: "challenge_store_unavailable" });
    return;
  }
  setNoStoreAuthHeaders(res);
  res.json({
    challengeId,
    kind: NOSTR_AUTH_EVENT_KIND,
    message: "Sign this challenge with your Nostr key to log in.",
  });
}

export async function nostrAuthVerifyPost(req: Request, res: Response): Promise<void> {
  const secret = getSecret();
  if (!secret) {
    res.status(503).json({ error: "nostr_auth_not_configured" });
    return;
  }

  const body = req.body as { event?: Event } | null;
  const event = body?.event;
  if (!event || typeof event !== "object") {
    res.status(400).json({ error: "event is required" });
    return;
  }

  let verified = false;
  try { verified = verifyEvent(event); } catch { /* malformed input */ }
  if (!verified) {
    res.status(400).json({ error: "invalid_event_signature" });
    return;
  }

  if (event.kind !== NOSTR_AUTH_EVENT_KIND && event.kind !== NOSTR_LINK_EVENT_KIND) {
    res.status(400).json({ error: "invalid_event_kind" });
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof event.created_at !== "number" || Math.abs(nowSec - event.created_at) > CHALLENGE_TTL_SEC) {
    res.status(400).json({ error: "invalid_event_time" });
    return;
  }

  const challengeId = extractChallengeTag(event);
  if (!challengeId) {
    res.status(400).json({ error: "missing_challenge_tag" });
    return;
  }

  let consumed: boolean;
  try {
    const store = await getNostrChallengeStore();
    consumed = await store.consumeChallenge(challengeId);
  } catch (err) {
    logNostrStoreError("[nostr-auth] getNostrChallengeStore / consumeChallenge failed", challengeId, err);
    res.status(503).json({ error: "challenge_store_unavailable" });
    return;
  }
  if (!consumed) {
    res.status(400).json({ error: "unknown_or_expired_challenge" });
    return;
  }

  const pubkeyHex = event.pubkey?.trim().toLowerCase();
  if (!pubkeyHex || !/^[0-9a-f]{64}$/.test(pubkeyHex)) {
    res.status(400).json({ error: "invalid_pubkey" });
    return;
  }

  // A login signature cannot authorize creating a link. The signer commits
  // to the complete encrypted envelope in a separate event kind.
  let seedLink: SeedLink | null;
  let requested: SeedLink | undefined;
  if (event.kind === NOSTR_LINK_EVENT_KIND) {
    try {
      requested = parseSeedLink(JSON.parse(event.content));
    } catch {
      res.status(400).json({ error: "invalid_seed_link" });
      return;
    }
  }
  try {
    seedLink = seedLinkForSigner(pubkeyHex, requested);
  } catch {
    res.status(503).json({ error: "seed_link_store_unavailable" });
    return;
  }

  try {
    const cred = deriveNostrCredentials(secret, pubkeyHex);
    let npub: string;
    try {
      npub = nip19.npubEncode(pubkeyHex);
    } catch {
      npub = "";
    }
    setNoStoreAuthHeaders(res);
    res.json({
      ownerId: cred.ownerId,
      rsvpToken: cred.rsvpToken,
      mnemonic: cred.mnemonic,
      nostrPubkeyHex: pubkeyHex,
      npub,
      ...(seedLink && { seedLink }),
    });
  } catch {
    res.status(500).json({ error: "derivation_failed" });
  }
}

export { _resetNostrChallengeStoreForTesting as _resetNostrChallengesForTesting } from "./nostr-challenge-store.js";
