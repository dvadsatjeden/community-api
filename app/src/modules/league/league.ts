import { z } from "zod";
import { readSnapshot, writeSnapshot } from "../../storage/database.js";

const STANDINGS_URL = "https://raw.githubusercontent.com/jednadvacetorg/website/refs/heads/master/content/pages/liga.md";
const CALENDAR_URL = "https://jednadvacet.org/api/events?community=all";
const SNAPSHOT_KEY = "btc-league";
const CACHE_DURATION = 15 * 60_000;
const RETRY_DELAY = 60_000;

const name = z.string().trim().min(1).max(200);
const integer = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative());
const standing = z.tuple([integer.pipe(z.number().positive()), name, name, integer, integer])
  .transform(([rank, team, city, rounds, points]) => ({ rank, team, city, rounds, points }));

type Standings = ReturnType<typeof parseStandings>;
type LeagueSnapshot = Standings & {
  calendarCities: string[];
  calendarStale: boolean;
  checkedAt: string;
};

let pending: Promise<LeagueSnapshot> | undefined;
let retryAt = 0;

function tableCells(line: string | undefined): string[] {
  const row = line?.trim();
  if (!row?.startsWith("|") || !row.endsWith("|")) throw new Error("Invalid league table row");
  return row.slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll("\\|", "|"));
}

function readTable(lines: string[], title: string) {
  const heading = lines.findIndex(line => line.trim() === `### ${title}`);
  if (heading < 0) throw new Error(`Missing league category: ${title}`);
  const firstRow = lines.findIndex((line, index) => index > heading && line.trim() !== "");
  const table = firstRow < 0 ? [] : lines.slice(firstRow);
  if (tableCells(table[0]).join("|") !== "Pořadí|Tým|Město|Odehráno|Body" ||
      !z.array(z.string().regex(/^:?-{3,}:?$/)).length(5).safeParse(tableCells(table[1])).success) {
    throw new Error("Unexpected league table headings");
  }
  const rows = [];
  for (const line of table.slice(2)) {
    if (!line.trimStart().startsWith("|")) break;
    rows.push(standing.parse(tableCells(line)));
  }
  return rows;
}

function parseStandings(markdown: string) {
  const season = /^title:[ \t]+Sezóna[ \t]+(\d{4}\/\d{2})[ \t]*\r?$/m.exec(markdown)?.[1];
  if (!season) throw new Error("Missing league season");
  const lines = markdown.split(/\r?\n/);
  return {
    season,
    standings: {
      beginners: readTable(lines, "Nováčci"),
      advanced: readTable(lines, "Pokročilí"),
    },
  };
}

const calendarEvent = z.object({
  title: z.string(),
  start: z.iso.datetime(),
  community: z.object({ name }),
});

function parseCalendarCities(events: unknown[], season: string): string[] {
  const year = Number(season.slice(0, 4));
  const firstDay = Date.UTC(year, 9, 1);
  const end = Date.UTC(year + 1, 9, 1);
  return events.flatMap(item => {
    const parsed = calendarEvent.safeParse(item);
    if (!parsed.success || !/\bbtc\s+lig[ay]\b/i.test(parsed.data.title)) return [];
    const starts = Date.parse(parsed.data.start);
    return starts >= firstDay && starts < end ? [parsed.data.community.name] : [];
  });
}

async function fetchSource(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: "error" });
  if (!response.ok) throw new Error(`League source returned ${response.status}`);
  return response;
}

async function refresh(cached: LeagueSnapshot | null): Promise<LeagueSnapshot> {
  const [results, calendar] = await Promise.allSettled([
    fetchSource(STANDINGS_URL).then(response => response.text()).then(parseStandings),
    fetchSource(CALENDAR_URL).then(response => response.json()).then(payload => z.array(z.unknown()).parse(payload)),
  ]);
  if (results.status === "rejected") throw results.reason;

  const data = results.value;
  const snapshot = {
    ...data,
    calendarCities: calendar.status === "fulfilled" ? parseCalendarCities(calendar.value, data.season)
      : cached?.season === data.season ? cached.calendarCities : [],
    calendarStale: calendar.status === "rejected",
    checkedAt: new Date().toISOString(),
  };
  writeSnapshot(SNAPSHOT_KEY, snapshot);
  return snapshot;
}

export async function getLeague() {
  let snapshot = readSnapshot<LeagueSnapshot>(SNAPSHOT_KEY);
  let stale = !snapshot || Date.now() - Date.parse(snapshot.checkedAt) >= CACHE_DURATION;
  if (stale && (pending || Date.now() >= retryAt)) {
    pending ??= refresh(snapshot).catch(error => {
      retryAt = Date.now() + RETRY_DELAY;
      throw error;
    }).finally(() => { pending = undefined; });
    try {
      snapshot = await pending;
      stale = false;
    } catch (error) {
      if (!snapshot) throw error;
    }
  }
  if (!snapshot) throw new Error("League standings unavailable");

  const names = [
    ...snapshot.standings.beginners.map(row => row.city),
    ...snapshot.standings.advanced.map(row => row.city),
    ...snapshot.calendarCities,
  ];
  const cities = Array.from(new Map(names.map(city => [city.normalize("NFC").toLocaleLowerCase("sk"), city])).values())
    .sort((left, right) => left.localeCompare(right, "sk"));

  return {
    season: snapshot.season,
    standings: snapshot.standings,
    cities,
    checkedAt: snapshot.checkedAt,
    stale,
    calendarStale: snapshot.calendarStale,
  };
}
