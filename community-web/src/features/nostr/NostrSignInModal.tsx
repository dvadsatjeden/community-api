import { BUNKER_TIMEOUT_MS, createBunkerDecrypt } from "./bunkerDecrypt";
import { nostrAuthErrorToCode } from "./nostrErrors";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import { BunkerSigner, parseBunkerInput } from "nostr-tools/nip46";
import { finalizeEvent, generateSecretKey, getPublicKey, nip44, nip19, SimplePool } from "nostr-tools";
import type { DerivedAccount } from "../account/seedRecovery";
import { authenticateNostr, type NostrSigner } from "./authenticateNostr";

export type NostrSignInModalProps = {
  apiBaseUrl: string;
  linkAccount: DerivedAccount | null;
  onClose: () => void;
  onSuccess: (account: DerivedAccount) => void;
};

function humanizeNostrAuthError(code: string): string {
  const map: Record<string, string> = {
    nostr_auth_not_configured: "Nostr prihlásenie na serveri nie je zapnuté.",
    nip07_extension_missing: "V tomto prehliadači nie je dostupné Nostr rozšírenie (NIP-07).",
    bunker_url_required: "Zadaj bunker alebo nostrconnect URL.",
    invalid_bunker_url: "Neplatný bunker / Nostr Connect odkaz.",
    wrong_seed: "Zadané slová nepatria aktuálnemu účtu.",
    seed_link_conflict: "Tento Nostr kľúč už je priradený k inému účtu s 12 slovami.",
    seed_link_store_unavailable: "Prepojenia účtov sa nepodarilo načítať. Skús to znova.",
    nip44_required: "Na otvorenie prepojeného účtu potrebuješ podpisovač s podporou NIP-44 alebo svoj nsec.",
    signer_changed: "Nostr kľúč sa počas podpisovania zmenil. Skús to znova.",
    bunker_decrypt_timeout: "Podpisovač včas neodpovedal na žiadosť o dešifrovanie. Skús to znova.",
    invalid_nsec: "Neplatný nsec.",
    nostr_login_failed: "Overenie Nostr kľúča sa nepodarilo.",
    invalid_event_signature: "Podpis udalosti bol odmietnutý.",
    unknown_or_expired_challenge: "Výzva expirovala — skús znova.",
    invalid_verify_payload: "Neočakávaná odpoveď servera.",
    server_challenge_kind_mismatch: "Server vrátil neočakávaný typ výzvy.",
    challenge_store_unavailable: "Server nedokáže uložiť výzvu (Redis/cache). Skús neskôr.",
    missing_challenge_tag: "Chýba tag výzvy v podpísanej udalosti.",
    /** Často plain string z nip46 `reject()`, nie Error.message */
    "subscription closed before connection was established.":
      "Spojenie s bunkerom sa uzavrelo skôr, než sa podarilo pripojiť — skús znova alebo skontroluj relay.",
    "no relays specified for this bunker": "V odkaze nie sú žiadne relay — doplni ich alebo použij iný bunker URL.",
    duplicate_url: "Duplicitný relay v zozname.",
    "connection skipped by allowConnectingToRelay": "Pripojenie na relay bolo zablokované.",
  };
  const trimmed = code.trim();
  if (map[trimmed]) return map[trimmed];
  if (trimmed.startsWith("connection failure:"))
    return `Nepodarilo sa pripojiť na relay: ${trimmed.slice("connection failure:".length).trim()}`;
  if (trimmed.includes("improperly signed"))
    return "Bunker vrátil neplatný podpis udalosti — skús iný klient alebo znova.";
  return trimmed.replace(/_/g, " ");
}

/** `bunker://` regex v nostr-tools vyžaduje hex pubkey v lowercase. */
function normalizeBunkerConnectionInput(raw: string): string {
  const s = raw.trim();
  const m = s.match(/^bunker:\/\/([0-9A-Fa-f]{64})(\?[\s\S]*)?$/i);
  if (!m) return s;
  return `bunker://${m[1].toLowerCase()}${m[2] ?? ""}`;
}

function isNostrConnectUri(raw: string): boolean {
  try {
    return new URL(raw.trim()).protocol === "nostrconnect:";
  } catch {
    return false;
  }
}

export const NostrSignInModal = (props: NostrSignInModalProps): ReactElement | null => {
  const { apiBaseUrl, linkAccount, onClose, onSuccess } = props;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bunkerInput, setBunkerInput] = useState("");
  const [nsecInput, setNsecInput] = useState("");
  const [generatedNsec, setGeneratedNsec] = useState("");
  const [keySaved, setKeySaved] = useState(false);
  const [words, setWords] = useState("");
  const [signerAuthUrl, setSignerAuthUrl] = useState<string | null>(null);
  const [standalone, setStandalone] = useState(false);
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    lifetime.current = new AbortController();
    return () => lifetime.current.abort();
  }, []);

  const run = async (operation: (authenticate: (signer: NostrSigner) => Promise<void>) => Promise<void>) => {
    const signal = lifetime.current.signal;
    setError(null);
    setSignerAuthUrl(null);
    setBusy(true);
    try {
      await operation(async (signer) => {
        const result = await authenticateNostr({ apiBaseUrl, signer, linkAccount, words, signal, standalone });
        if (!signal.aborted) onSuccess(result);
      });
    } catch (e) {
      if (!signal.aborted) setError(humanizeNostrAuthError(nostrAuthErrorToCode(e)));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  };

  const onNip07 = (): void => {
    void run(async (authenticate) => {
      const n = window.nostr;
      if (!n?.signEvent) throw new Error("nip07_extension_missing");
      await authenticate({
        getPublicKey: () => n.getPublicKey(),
        signEvent: (tpl) => n.signEvent(tpl),
        decrypt: (sender, payload) => {
          if (!n.nip44) throw new Error("nip44_required");
          return n.nip44.decrypt(sender, payload);
        },
      });
    });
  };

  const onNip46 = (): void => {
    void run(async (authenticate) => {
      const rawIn = bunkerInput.trim();
      if (!rawIn) throw new Error("bunker_url_required");
      const raw = normalizeBunkerConnectionInput(rawIn);

      const pool = new SimplePool();
      const bunkerSignerOpts = {
        pool,
        onauth: (authUrl: string) => {
          if (lifetime.current.signal.aborted) return;
          let safeUrl: URL;
          try { safeUrl = new URL(authUrl); } catch { setError("Podpisovač vrátil neplatný odkaz na overenie."); return; }
          if (safeUrl.protocol !== "https:" || safeUrl.username || safeUrl.password) {
            setError("Odkaz na overenie podpisovača musí používať HTTPS.");
            return;
          }
          // With noopener browsers may return null even when opened; always offer a manual link.
          setSignerAuthUrl(safeUrl.href);
          try { window.open(safeUrl.href, "_blank", "noopener,noreferrer"); }
          catch { setError("Overenie sa nepodarilo otvoriť automaticky. Použi odkaz nižšie."); }
        },
      };

      let signer: BunkerSigner | null = null;
      try {
        if (isNostrConnectUri(raw)) {
          signer = await BunkerSigner.fromURI(generateSecretKey(), raw, bunkerSignerOpts, BUNKER_TIMEOUT_MS);
        } else {
          const bp = await parseBunkerInput(raw);
          if (!bp) throw new Error("invalid_bunker_url");
          signer = BunkerSigner.fromBunker(generateSecretKey(), bp, bunkerSignerOpts);
        }
        await signer.connect();
        await authenticate({
          getPublicKey: signer.getPublicKey.bind(signer),
          signEvent: signer.signEvent.bind(signer),
          decrypt: createBunkerDecrypt(signer, lifetime.current.signal),
        });
      } finally {
        try {
          if (signer) await signer.close();
        } catch {
          /* ignore close errors */
        }
        pool.destroy();
      }
    });
  };

  const onNsec = (): void => {
    void run(async (authenticate) => {
      const raw = generatedNsec || nsecInput.trim();
      let secret: Uint8Array;
      try {
        const decoded = nip19.decode(raw);
        if (decoded.type !== "nsec") throw new Error();
        secret = decoded.data;
      } catch {
        throw new Error("invalid_nsec");
      }
      setNsecInput("");
      try {
        await authenticate({
          getPublicKey: async () => getPublicKey(secret),
          signEvent: async (tpl) => finalizeEvent(tpl, secret),
          decrypt: async (sender, payload) => {
            const key = nip44.v2.utils.getConversationKey(secret, sender);
            try { return nip44.v2.decrypt(payload, key); } finally { key.fill(0); }
          },
        });
      } finally {
        secret.fill(0);
      }
    });
  };

  const title = linkAccount ? "Priradiť Nostr účet" : "Registrácia a prihlásenie cez Nostr";

  return (
    <div className="dvcModal" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="dvcModalPanel dvcNostrModalPanel" onClick={(e) => e.stopPropagation()}>
        <button className="dvcModalClose" type="button" onClick={onClose} aria-label="Zatvoriť">
          ×
        </button>
        <h2 className="dvcModalTitle">{title}</h2>
        <p className="dvcMuted dvcMuted--sm" style={{ marginBottom: "16px" }}>
          {linkAccount ? "Na inom zariadení sa týmto Nostr kľúčom prihlásiš priamo do svojho účtu bez zadávania 12 slov."
            : "Použi svoj Nostr kľúč alebo si pri registrácii vytvor nový. Pri samostatnom Nostr účte vydáva jeho 12 slov server."}
        </p>

        {error ? <p className="dvcFieldError" style={{ marginBottom: "12px" }}>{error}</p> : null}

        {signerAuthUrl ? <div className="dvcCard" role="status">
          <p className="dvcMuted">Potvrď prihlásenie u svojho podpisovača. Ak sa okno neotvorilo, použi tento odkaz.</p>
          <a className="dvcBtn dvcBtnPrimary" href={signerAuthUrl} target="_blank" rel="noopener noreferrer">Otvoriť overenie podpisovača</a>
        </div> : null}

        {linkAccount && !linkAccount.mnemonic && <label className="dvcLabel">
          Na prepojenie zadaj 12 slov svojho aktuálneho účtu
          <input className="dvcInput" type="password" autoComplete="off" spellCheck={false} value={words}
            disabled={busy} onChange={(e) => setWords(e.target.value)} />
        </label>}
        <div className="dvcNostrMethodGrid">
          <MethodCard
            title="Rozšírenie v prehliadači (NIP-07)"
            description="Alby, nos2x alebo iné Nostr rozšírenie"
            icon="plug"
            onSelect={onNip07}
            disabled={busy}
          />

          <div className="dvcNostrMethodBlock">
            <span className="dvcNostrMethodIcon" aria-hidden>
              <IconLink />
            </span>
            <span className="dvcNostrMethodTitle">Nostr Connect (NIP-46)</span>
            <span className="dvcNostrMethodDesc">nsecBunker, vzdialený podpis — vlož bunker alebo nostrconnect URL a potvrď.</span>
            <input
              className="dvcInput dvcNostrBunkerInput"
              type="text"
              placeholder="bunker://… alebo nostrconnect://…"
              value={bunkerInput}
              onChange={(e) => setBunkerInput(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              disabled={busy}
            />
            <button
              className="dvcBtn dvcBtnPrimary dvcNostrMethodSubmit"
              type="button"
              onClick={onNip46}
              disabled={busy || bunkerInput.trim().length === 0}
            >
              Pripojiť a podpísať
            </button>
          </div>

          <div className="dvcNostrMethodBlock dvcNostrMethodBlock--warn">
            <span className="dvcNostrMethodIcon" aria-hidden>
              <IconWarn />
            </span>
            <span className="dvcNostrMethodTitle">Súkromný kľúč (nsec)</span>
            <span className="dvcNostrMethodDesc">Kto má tento kľúč, má prístup k tvojmu Nostr účtu.</span>
            {generatedNsec ? <>
              <label>Nový nsec — ulož si ho do správcu hesiel
                <input className="dvcInput" readOnly value={generatedNsec} onFocus={(e) => e.target.select()} />
              </label>
              <label><input type="checkbox" checked={keySaved} disabled={busy} onChange={(e) => setKeySaved(e.target.checked)} /> Mám svoj nsec bezpečne uložený.</label>
            </> : <>
              <input className="dvcInput" type="password" aria-label="Súkromný kľúč nsec" placeholder="nsec1…"
                value={nsecInput} onChange={(e) => setNsecInput(e.target.value)} spellCheck={false}
                autoComplete="off" autoCorrect="off" autoCapitalize="off" disabled={busy} />
              {!linkAccount && <button className="dvcBtn dvcBtnGhost" type="button" disabled={busy}
                onClick={() => {
                  const key = generateSecretKey();
                  setGeneratedNsec(nip19.nsecEncode(key));
                  setStandalone(false);
                  key.fill(0);
                  setNsecInput("");
                }}>Vytvoriť nový nsec</button>}
            </>}
            <button className="dvcBtn dvcBtnPrimary dvcNostrMethodSubmit" type="button" onClick={onNsec}
              disabled={busy || (generatedNsec ? !keySaved : !nsecInput.trim())}>
              {generatedNsec ? "Zaregistrovať sa" : linkAccount ? "Priradiť cez nsec" : "Pokračovať cez nsec"}
            </button>
          </div>
        </div>

        {!linkAccount && !generatedNsec && (
          <details>
            <summary>Ďalšie možnosti prihlásenia</summary>
            <label>
              <input type="checkbox" checked={standalone} disabled={busy}
                onChange={(e) => setStandalone(e.target.checked)} /> Otvoriť starší samostatný Nostr účet
            </label>
          </details>
        )}

        <div className="dvcRow" style={{ justifyContent: "flex-end", marginTop: "16px" }}>
          <button className="dvcBtn dvcBtnGhost" type="button" onClick={onClose} disabled={busy}>
            Zrušiť
          </button>
        </div>
      </div>
    </div>
  );
};

function MethodCard(props: {
  title: string;
  description: string;
  icon: "plug" | "link" | "warn";
  warn?: boolean;
  onSelect: () => void;
  disabled: boolean;
}): ReactElement {
  const { title, description, icon, warn, onSelect, disabled } = props;
  return (
    <button
      type="button"
      className={`dvcNostrMethodCard${warn ? " dvcNostrMethodCard--warn" : ""}`}
      onClick={onSelect}
      disabled={disabled}
    >
      <span className="dvcNostrMethodIcon" aria-hidden>
        {icon === "plug" ? <IconPlug /> : icon === "link" ? <IconLink /> : <IconWarn />}
      </span>
      <span className="dvcNostrMethodTitle">{title}</span>
      <span className={`dvcNostrMethodDesc${warn ? " dvcNostrMethodDesc--warn" : ""}`}>{description}</span>
    </button>
  );
}

function IconPlug(): ReactElement {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M12 22v-5" />
      <path d="M9 8V2" />
      <path d="M15 8V2" />
      <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
    </svg>
  );
}

function IconLink(): ReactElement {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M10 13a5 5 0 0 1 0-7l1-1a5 5 0 0 1 7 7l-1 1" />
      <path d="M14 11a5 5 0 0 1 0 7l-1 1a5 5 0 0 1-7-7l1-1" />
    </svg>
  );
}

function IconWarn(): ReactElement {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" className="dvcNostrWarnSvg">
      <path d="M12 2L1 21h22L12 2zm0 4.2L18.8 19H5.2L12 6.2zM11 10v4h2v-4h-2zm0 6v2h2v-2h-2z" />
    </svg>
  );
}
