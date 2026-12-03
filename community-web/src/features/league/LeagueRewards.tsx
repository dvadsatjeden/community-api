// Season prizes and partner links published at https://jednadvacet.org/liga.
export const REWARDS_SEASON = "2026/27";

const partners = [
  { name: "Trezor", logo: "trezor.svg", href: "https://affil.trezor.io/aff_c?offer_id=137&aff_id=9775" },
  { name: "BTC Prague", logo: "btc-prague.svg", href: "https://btcprg.me/JEDNADVACET" },
  { name: "Firefish", logo: "firefish.svg", href: "https://firefish.io/?ref=jednadvacet" },
  { name: "Štosuj", logo: "stosuj.svg", href: "https://stosuj.cz/?aff=jednadvacet" },
  { name: "Braiins", logo: "braiins.svg", href: "https://braiins.com/" },
  { name: "Invity", logo: "invity.svg", href: "https://www.invity.io/" },
  { name: "Anycoin", logo: "anycoin.svg", href: "https://www.anycoin.cz/" },
  { name: "Coinmate", logo: "coinmate.svg", href: "https://coinmate.io/cs/" },
  { name: "ChainCamp", logo: "chaincamp.svg", href: "https://www.chaincamp.cz/" },
  { name: "CryptoByte", logo: "cryptobyte.svg", href: "https://cryptobyte.cz/" },
  { name: "Bitcoin by Satoshi", logo: "bitcoin-by-satoshi.png", href: "https://www.bitcoinbysatoshi.cz/" },
  { name: "Kryptoplebs", logo: "kryptoplebs.svg", href: "https://www.youtube.com/@kryptoplebs" },
  { name: "Vexl", logo: "vexl.svg", href: "https://vexl.it/" },
];

export function LeagueRewards() {
  return (
    <>
      <section aria-labelledby="league-prizes">
        <h2 id="league-prizes">O čo sa hrá</h2>
        <p className="dvcMuted">Prvé tri tímy v každej kategórii získajú na konci sezóny {REWARDS_SEASON} balíčky cien od partnerov. Ich zloženie sa môže meniť.</p>
        <ul className="dvcLeaguePrizes">
          <li>Braiins BMM 101, Braiins Deck a hardvérové peňaženky Trezor</li>
          <li>Poukážky od Invity, Anycoin a Coinmate</li>
          <li>Vstupenky na BTC Prague, ChainCamp a CryptoByte</li>
          <li>Produkty, merch a zľavy od Firefish, Bitcoin by Satoshi a Štosuj</li>
        </ul>
      </section>
      <section aria-labelledby="league-partners">
        <h2 id="league-partners">Partneri BTC Ligy</h2>
        <ul className="dvcLeaguePartners" role="list">
          {partners.map(({ name, logo, href }) => (
            <li key={name}><a href={href}>
              <img src={new URL(`./logos/${logo}`, import.meta.url).href} alt={name} loading="lazy" />
            </a></li>
          ))}
        </ul>
      </section>
    </>
  );
}
