import { useEffect, useState } from "react";
import { cityKey, isSlovakCity, rankByPoints, type Standing } from "./standings";
import { LeagueSchedule } from "./LeagueSchedule";
import { LeagueRewards, REWARDS_SEASON } from "./LeagueRewards";
import "./league.css";

const REFRESH_INTERVAL = 5 * 60_000;
const SOURCE_URL = "https://jednadvacet.org/liga";
const CALENDAR_URL = "https://jednadvacet.org/kalendar";
const checkedAtFormat = new Intl.DateTimeFormat("sk-SK", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Bratislava",
});

type League = {
  season: string;
  standings: { beginners: Standing[]; advanced: Standing[] };
  cities: string[];
  checkedAt: string;
  stale: boolean;
  calendarStale: boolean;
};

function CityName({ city }: { city: string }) {
  return <>{city}{isSlovakCity(city) && <span className="dvcLeagueCountry" aria-label="Slovensko">SK</span>}</>;
}

function StandingsTable({ title, rows, matchesCity }: {
  title: string;
  rows: Standing[];
  matchesCity: (city: string) => boolean;
}) {
  const visible = rankByPoints(rows).filter(row => matchesCity(row.city));
  return (
    <section className="dvcLeagueCategory" aria-label={title}>
      <h3>{title}</h3>
      {visible.length ? (
        <div className="dvcLeagueTableWrap" tabIndex={0} role="region" aria-label={`Poradie · ${title}`}>
          <table className="dvcLeagueTable" aria-label={title}>
            <thead>
              <tr>
                <th scope="col">Miesto</th>
                <th scope="col">Tím</th>
                <th scope="col">Mesto</th>
                <th scope="col">Kolá</th>
                <th scope="col">Body</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ pointsRank, team, city, rounds, points }) => (
                <tr key={JSON.stringify([team, city])}>
                  <td>{pointsRank}.</td>
                  <th scope="row">{team}</th>
                  <td><CityName city={city} /></td>
                  <td>{rounds}</td>
                  <td>{points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="dvcMuted">{rows.length
        ? "Pre vybrané mestá zatiaľ v tejto kategórii nie sú výsledky."
        : "V tejto kategórii zatiaľ nie sú zverejnené výsledky."}</p>}
    </section>
  );
}

export function LeagueView({ apiBaseUrl }: { apiBaseUrl: string }) {
  const [league, setLeague] = useState<League | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [slovakOnly, setSlovakOnly] = useState(false);
  const [selectedCity, setSelectedCity] = useState("");
  const cities = (league?.cities ?? []).filter(city => !slovakOnly || isSlovakCity(city));
  const activeCity = cities.find(city => cityKey(city) === selectedCity);
  const allCitiesLabel = slovakOnly ? "Všetky slovenské mestá" : "Všetky mestá";
  const matchesCity = (city: string) =>
    (!slovakOnly || isSlovakCity(city)) && (!activeCity || cityKey(city) === cityKey(activeCity));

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
        <a className="dvcBtn dvcBtnGhost" href={SOURCE_URL}>Stránka Ligy <span aria-hidden="true">↗</span></a>
        <a className="dvcBtn dvcBtnGhost" href={CALENDAR_URL}>Kalendár Ligy <span aria-hidden="true">↗</span></a>
      </div>
      <LeagueSchedule apiBaseUrl={apiBaseUrl} />
      {!league ? (
        <p className="dvcEmpty" role="status">{unavailable ? "Výsledky sa nepodarilo načítať. Skús oficiálnu stránku Ligy." : "Načítavam výsledky Ligy…"}</p>
      ) : (
        <>
          <details className="dvcLeagueFilter">
            <summary>
              <strong>Filtrovať podľa mesta</strong>
              <span>{activeCity ?? allCitiesLabel}</span>
            </summary>
            <div className="dvcLeagueFilterBody">
              <label className="dvcLeagueCountryFilter">
                <input type="checkbox" checked={slovakOnly} onChange={event => {
                  setSlovakOnly(event.target.checked);
                  setSelectedCity("");
                }} />
                Len slovenské mestá
              </label>
              {cities.length ? (
                <div className="dvcLeagueCities" role="group" aria-label="Výber mesta">
                  <button type="button" aria-pressed={!activeCity} onClick={() => setSelectedCity("")}>
                    {allCitiesLabel}
                  </button>
                  {cities.map(city => (
                    <button type="button" key={cityKey(city)} aria-pressed={city === activeCity}
                      onClick={() => setSelectedCity(cityKey(city))}>
                      <CityName city={city} />
                    </button>
                  ))}
                </div>
              ) : <p className="dvcMuted">{slovakOnly
                ? "V tejto sezóne zatiaľ nie sú uvedené slovenské mestá."
                : "Zatiaľ nie sú zverejnené žiadne mestá."}</p>}
            </div>
          </details>
          {league.calendarStale && <p className="dvcMuted" role="status">
            Kalendár je momentálne nedostupný. Zobrazené sú posledné dostupné mestá.
          </p>}
          <section aria-labelledby="league-standings">
            <h2 id="league-standings">Poradie podľa bodov</h2>
            <p className="dvcMuted">Sezóna {league.season} <span aria-hidden="true">·</span> Zo zdroja načítané <time dateTime={league.checkedAt}>{checkedAtFormat.format(new Date(league.checkedAt))}</time></p>
            {unavailable || league.stale ? <p className="dvcMuted" role="status">Aktualizácia je momentálne nedostupná. Zobrazené sú posledné dostupné výsledky.</p> : null}
            <p className="dvcMuted">Tímy s rovnakým počtom bodov sa delia o miesto. Ďalšia bodová skupina je o jedno miesto nižšie. Miesto platí pre celú kategóriu aj pri výbere mesta.</p>
            <StandingsTable title="Nováčikovia" rows={league.standings.beginners} matchesCity={matchesCity} />
            <StandingsTable title="Pokročilí" rows={league.standings.advanced} matchesCity={matchesCity} />
          </section>
        </>
      )}
      {(!league || league.season === REWARDS_SEASON) && <LeagueRewards />}
    </div>
  );
}
