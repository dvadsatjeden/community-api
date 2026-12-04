import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";
import type { Request, Response } from "express";
import { deriveNostrCredentials, sha256HexUtf8 } from "./nostr-crypto.js";
import {
  _resetNostrChallengesForTesting,
  NOSTR_AUTH_EVENT_KIND,
  NOSTR_LINK_EVENT_KIND,
  nostrAuthChallengeGet,
  nostrAuthVerifyPost,
} from "./nostr-auth.controller.js";

const SECRET = "test-nostr-auth-secret-for-vitest-only";

type MockResponse = Response & {
  __body: unknown;
  statusCode: number;
  /** Lowercase header names (as returned by typical Express behavior). */
  headers: Record<string, string>;
};

function mockRes(): MockResponse {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 200,
    __body: null as unknown,
    headers,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    json(payload: unknown) {
      res.__body = payload;
      return res;
    },
  };
  return res as unknown as MockResponse;
}

describe("deriveNostrCredentials", () => {
  it("is deterministic for same secret and pubkey", () => {
    const pk = "a".repeat(64);
    const a = deriveNostrCredentials(SECRET, pk);
    const b = deriveNostrCredentials(SECRET, pk);
    expect(a).toEqual(b);
    expect(a.ownerId).toHaveLength(32);
    expect(a.rsvpToken).toHaveLength(64);
    expect(a.mnemonic.split(/\s+/)).toHaveLength(12);
  });

  it("derives the same account from the 12-word backup as the browser", () => {
    const credentials = deriveNostrCredentials(SECRET, "a".repeat(64));
    expect(credentials.ownerId).toBe(sha256HexUtf8(`owner:${credentials.mnemonic}`).slice(0, 32));
    expect(credentials.rsvpToken).toBe(sha256HexUtf8(`rsvp:${credentials.mnemonic}`));
  });

  it("rejects invalid pubkey hex", () => {
    expect(() => deriveNostrCredentials(SECRET, "not-hex")).toThrow();
  });
});

describe("nostrAuthChallengeGet / nostrAuthVerifyPost", () => {
  let ORIGINAL_REDIS_URL: string | undefined;
  let ORIGINAL_NOSTR_AUTH_SECRET: string | undefined;

  beforeEach(async () => {
    ORIGINAL_REDIS_URL = process.env.REDIS_URL;
    ORIGINAL_NOSTR_AUTH_SECRET = process.env.NOSTR_AUTH_SECRET;
    delete process.env.REDIS_URL;
    process.env.NOSTR_AUTH_SECRET = SECRET;
    await _resetNostrChallengesForTesting();
  });

  afterEach(async () => {
    if (ORIGINAL_REDIS_URL === undefined) {
      delete process.env.REDIS_URL;
    } else {
      process.env.REDIS_URL = ORIGINAL_REDIS_URL;
    }
    if (ORIGINAL_NOSTR_AUTH_SECRET === undefined) {
      delete process.env.NOSTR_AUTH_SECRET;
    } else {
      process.env.NOSTR_AUTH_SECRET = ORIGINAL_NOSTR_AUTH_SECRET;
    }
    await _resetNostrChallengesForTesting();
  });

  it("returns credentials after valid signed auth event", async () => {
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);

    const chRes = mockRes();
    await nostrAuthChallengeGet({} as Request, chRes);
    expect(chRes.statusCode).toBe(200);
    expect(chRes.headers["cache-control"]).toBe("no-store");
    expect(chRes.headers["pragma"]).toBe("no-cache");
    expect(chRes.headers["expires"]).toBe("0");
    const ch = chRes.__body as { challengeId: string; kind: number };
    expect(ch.challengeId).toHaveLength(32);
    expect(ch.kind).toBe(NOSTR_AUTH_EVENT_KIND);

    const event = finalizeEvent(
      {
        kind: NOSTR_AUTH_EVENT_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags: [["challenge", ch.challengeId]],
        content: "",
      },
      sk
    );

    const vRes = mockRes();
    await nostrAuthVerifyPost({ body: { event } } as Request, vRes);
    expect(vRes.statusCode).toBe(200);
    expect(vRes.headers["cache-control"]).toBe("no-store");
    expect(vRes.headers["pragma"]).toBe("no-cache");
    expect(vRes.headers["expires"]).toBe("0");
    const body = vRes.__body as {
      ownerId: string;
      rsvpToken: string;
      mnemonic: string;
      nostrPubkeyHex: string;
    };
    expect(body.nostrPubkeyHex).toBe(pk);
    const expected = deriveNostrCredentials(SECRET, pk);
    expect(body.ownerId).toBe(expected.ownerId);
    expect(body.rsvpToken).toBe(expected.rsvpToken);
    expect(body.mnemonic).toBe(expected.mnemonic);
  });

  it("publishes only the first signed link and isolates it by verified public key", async () => {
    const key = generateSecretKey();
    const request = async (kind: number, content: string, signer = key) => {
      const challenge = mockRes();
      await nostrAuthChallengeGet({} as Request, challenge);
      const { challengeId } = challenge.__body as { challengeId: string };
      const event = finalizeEvent({
        kind, content, created_at: Math.floor(Date.now() / 1000), tags: [["challenge", challengeId]],
      }, signer);
      const res = mockRes();
      await nostrAuthVerifyPost({ body: { event } } as Request, res);
      return res;
    };
    const payload = Buffer.alloc(131, 2).toString("base64");
    const envelopes = [key, generateSecretKey()].map((sk) => ({
      sender: getPublicKey(sk), wrappedKey: payload, encryptedSeed: payload,
    }));
    expect((await request(NOSTR_LINK_EVENT_KIND, "{}")).statusCode).toBe(400);
    expect((await request(NOSTR_AUTH_EVENT_KIND, JSON.stringify(envelopes[0]))).__body).not.toHaveProperty("seedLink");
    const attempts = await Promise.all(envelopes.map((link) => request(NOSTR_LINK_EVENT_KIND, JSON.stringify(link))));
    const stored = (attempts[0].__body as { seedLink: unknown }).seedLink;
    expect(envelopes).toContainEqual(stored);
    expect(attempts[1].__body).toHaveProperty("seedLink", stored);
    expect((await request(NOSTR_AUTH_EVENT_KIND, "")).__body).toHaveProperty("seedLink", stored);
    expect((await request(NOSTR_AUTH_EVENT_KIND, "", generateSecretKey())).__body).not.toHaveProperty("seedLink");
  });

  it("rejects reuse of same challenge", async () => {
    const sk = generateSecretKey();
    const chRes = mockRes();
    await nostrAuthChallengeGet({} as Request, chRes);
    const ch = chRes.__body as { challengeId: string };

    const event = finalizeEvent(
      {
        kind: NOSTR_AUTH_EVENT_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags: [["challenge", ch.challengeId]],
        content: "",
      },
      sk
    );

    const v1 = mockRes();
    await nostrAuthVerifyPost({ body: { event } } as Request, v1);
    expect(v1.statusCode).toBe(200);

    const v2 = mockRes();
    await nostrAuthVerifyPost({ body: { event } } as Request, v2);
    expect(v2.statusCode).toBe(400);
  });
});
