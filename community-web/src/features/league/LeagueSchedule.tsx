import { useEffect, useState } from "react";
import { plainTextHtml, TZ } from "../../app/utils";

type Round = { title: string; startsAt: string; city: string; url: string };
type Schedule = { items: Round[]; partial: boolean };
const requestTimeoutMs = 30_000;
const maxTimerDelayMs = 2_147_483_647;
const updateWarning = "Kalendáre sa nepodarilo úplne aktualizovať.";
const dateFormat = new Intl.DateTimeFormat("sk-SK", {
  day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: TZ,
});

function RoundTime({ round }: { round: Round }) {
  return <><time dateTime={round.startsAt}>{dateFormat.format(new Date(round.startsAt))}</time>
    {round.city && <> · {round.city}</>}</>;
}

export function LeagueSchedule({ apiBaseUrl, compact = false }: { apiBaseUrl: string; compact?: boolean }) {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!apiBaseUrl) return;
    let disposed = false;
    let request: AbortController;
    let timer: number;
    const refresh = async () => {
      request = new AbortController();
      const timeout = window.setTimeout(() => request.abort(), requestTimeoutMs);
      try {
        const response = await fetch(`${apiBaseUrl}/v1/league/events`, { signal: request.signal });
        if (!response.ok) throw new Error("Schedule unavailable");
        const data = await response.json() as Schedule;
        if (!Array.isArray(data.items)) throw new Error("Invalid league schedule");
        if (!disposed) {
          setSchedule(previous => compact && data.partial && !data.items.length && previous
            ? { ...data, items: previous.items }
            : data);
          setFailed(false);
        }
      } catch {
        if (!disposed) setFailed(true);
      } finally {
        window.clearTimeout(timeout);
        if (!disposed) timer = window.setTimeout(refresh, 300_000);
      }
    };
    void refresh();
    return () => { disposed = true; request.abort(); window.clearTimeout(timer); };
  }, [apiBaseUrl, compact]);

  useEffect(() => {
    const first = schedule?.items[0];
    if (!schedule || !first) return;
    const delay = Math.max(0, Date.parse(first.startsAt) - Date.now());
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setSchedule(current => current === schedule
        ? { ...schedule, items: schedule.items.filter(round => Date.parse(round.startsAt) > now) }
        : current);
    }, Math.min(delay, maxTimerDelayMs));
    return () => window.clearTimeout(timer);
  }, [schedule]);

  const rounds = schedule?.items.filter(round => Date.parse(round.startsAt) > Date.now()) ?? [];
  const showWarning = failed || schedule?.partial;
  if (compact) return <><small>{rounds[0]
    ? <>Najbližšie kolo · <RoundTime round={rounds[0]} />{!rounds[0].city && <> · {plainTextHtml(rounds[0].title)}</>}</>
    : "Výsledky bitcoinových kvízov"}</small>
    {showWarning && <small role="status">{updateWarning}</small>}
  </>;

  return (
    <section aria-labelledby="league-upcoming">
      <h2 id="league-upcoming">Najbližšie kolá BTC Ligy</h2>
      {rounds.length > 0 && <ul className="dvcLeagueSchedule">
        {rounds.map(round => <li key={JSON.stringify([round.url, round.startsAt, round.city, round.title])}>
          <a href={round.url}>{plainTextHtml(round.title)} <span aria-hidden="true">↗</span></a>
          <span className="dvcMuted"><RoundTime round={round} /></span>
        </li>)}
      </ul>}
      {showWarning ? <p className="dvcMuted" role="status">{updateWarning}</p>
        : !schedule ? <p className="dvcMuted" role="status">Načítavam termíny…</p>
        : !rounds.length && <p className="dvcMuted">Ďalšie kolá zatiaľ nemajú zverejnený termín.</p>}
    </section>
  );
}
