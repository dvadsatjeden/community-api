import { useEffect, useState } from "react";
import "./league.css";

const REFRESH_INTERVAL = 5 * 60_000;
const SOURCE_URL = "https://jednadvacet.org/liga";
const CALENDAR_URL = "https://jednadvacet.org/kalendar";
const checkedAtFormat = new Intl.DateTimeFormat("sk-SK", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Bratislava",
});

type Standing = { rank: number; team: string; city: string; rounds: number; points: number };
type League = {
  season: string;
  standings: { beginners: Standing[]; advanced: Standing[] };
  cities: string[];
  checkedAt: string;
  stale: boolean;
  calendarStale: boolean;
};

function StandingsTable({ title, rows }: { title: string; rows: Standing[] }) {
  return (
    <section className="dvcLeagueCategory" aria-label={title}>
      <h3>{title}</h3>
      {rows.length ? (
        <div className="dvcLeagueTableWrap" tabIndex={0} role="region" aria-label={`Poradie · ${title}`}>
          <table className="dvcLeagueTable" aria-label={title}>
            <thead>
              <tr>
                <th scope="col">Por.</th>
                <th scope="col">Tím</th>
                <th scope="col">Mesto</th>
                <th scope="col">Kolá</th>
                <th scope="col">Body</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ rank, team, city, rounds, points }) => (
                <tr key={JSON.stringify([team, city])}>
                  <td>{rank}</td>
                  <th scope="row">{team}</th>
                  <td>{city}</td>
                  <td>{rounds}</td>
                  <td>{points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="dvcMuted">V tejto kategórii zatiaľ nie sú zverejnené výsledky.</p>}
    </section>
  );
}

export function LeagueView({ apiBaseUrl }: { apiBaseUrl: string }) {
  const [league, setLeague] = useState<League | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "BTC Liga – Dvadsatjeden";
    return () => { document.title = previousTitle; };
  }, []);

  useEffect(() => {
    if (!apiBaseUrl) return;
    const controller = new AbortController();
    let latestRequest = 0;
    const refresh = async () => {
      const request = ++latestRequest;
      try {
        const response = await fetch(`${apiBaseUrl}/v1/league`, { signal: controller.signal });
        if (!response.ok) throw new Error("League unavailable");
        const data = await response.json() as League;
        if (controller.signal.aborted || request !== latestRequest) return;
        setLeague(data);
        setUnavailable(false);
      } catch {
        if (!controller.signal.aborted && request === latestRequest) setUnavailable(true);
      }
    };
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, REFRESH_INTERVAL);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [apiBaseUrl]);

  return (
    <div className="dvcLeague">
      <div className="dvcLeagueLinks">
        <a className="dvcBtn dvcBtnGhost" href={SOURCE_URL}>Oficiálna stránka Ligy <span aria-hidden="true">↗</span></a>
        <a className="dvcBtn dvcBtnGhost" href={CALENDAR_URL}>Kalendár organizátora <span aria-hidden="true">↗</span></a>
      </div>
      {!league ? (
        <p className="dvcEmpty" role="status">{unavailable ? "Výsledky sa nepodarilo načítať. Skús oficiálnu stránku Ligy." : "Načítavam výsledky Ligy…"}</p>
      ) : (
        <>
          <section aria-labelledby="league-cities">
            <h2 id="league-cities">Zapojené mestá</h2>
            <p className="dvcMuted">{league.calendarStale
              ? "Kalendár je momentálne nedostupný. Zobrazené sú posledné dostupné mestá."
              : "Mestá uvedené vo výsledkoch alebo v kalendári Ligy."}</p>
            {league.cities.length ? (
              <ul className="dvcLeagueCities" role="list">
                {league.cities.map(city => <li key={city}>{city}</li>)}
              </ul>
            ) : <p className="dvcMuted">Zatiaľ nie sú zverejnené žiadne mestá.</p>}
          </section>
          <section aria-labelledby="league-standings">
            <h2 id="league-standings">Priebežné poradie</h2>
            <p className="dvcMuted">Sezóna {league.season} <span aria-hidden="true">·</span> Zo zdroja načítané <time dateTime={league.checkedAt}>{checkedAtFormat.format(new Date(league.checkedAt))}</time></p>
            {unavailable || league.stale ? <p className="dvcMuted" role="status">Aktualizácia je momentálne nedostupná. Zobrazené sú posledné dostupné výsledky.</p> : null}
            <StandingsTable title="Nováčikovia" rows={league.standings.beginners} />
            <StandingsTable title="Pokročilí" rows={league.standings.advanced} />
          </section>
        </>
      )}
    </div>
  );
}
