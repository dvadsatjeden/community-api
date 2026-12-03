export type Standing = { rank: number; team: string; city: string; rounds: number; points: number };

// The organizer publishes city names without country codes. Match Slovak towns by name.
// Reference list: https://omestach.sk/
export function cityKey(city: string) {
  return city.trim().normalize("NFC").toLocaleLowerCase("sk");
}

const slovakCities = new Set([
  "Bánovce nad Bebravou", "Banská Bystrica", "Banská Štiavnica", "Bardejov", "Bojnice",
  "Bratislava", "Brezno", "Brezová pod Bradlom", "Bytča", "Čadca", "Čierna nad Tisou", "Detva",
  "Dobšiná", "Dolný Kubín", "Dubnica nad Váhom", "Dudince", "Dunajská Streda", "Fiľakovo",
  "Gabčíkovo", "Galanta", "Gbely", "Gelnica", "Giraltovce", "Handlová", "Hanušovce nad Topľou",
  "Hlohovec", "Hnúšťa", "Holíč", "Hriňová", "Humenné", "Hurbanovo", "Ilava", "Jelšava",
  "Kežmarok", "Kolárovo", "Komárno", "Košice", "Kráľovský Chlmec", "Krásno nad Kysucou",
  "Kremnica", "Krompachy", "Krupina", "Kysucké Nové Mesto", "Leopoldov", "Levice", "Levoča",
  "Lipany", "Liptovský Hrádok", "Liptovský Mikuláš", "Lučenec", "Malacky", "Martin", "Medzev",
  "Medzilaborce", "Michalovce", "Modra", "Modrý Kameň", "Moldava nad Bodvou", "Myjava",
  "Námestovo", "Nemšová", "Nesvady", "Nitra", "Nová Baňa", "Nová Dubnica", "Nováky",
  "Nové Mesto nad Váhom", "Nové Zámky", "Partizánske", "Pezinok", "Piešťany", "Podolínec",
  "Poltár", "Poprad", "Považská Bystrica", "Prešov", "Prievidza", "Púchov", "Rajec",
  "Rajecké Teplice", "Revúca", "Rimavská Sobota", "Rožňava", "Ružomberok", "Sabinov", "Sečovce",
  "Senec", "Senica", "Sereď", "Skalica", "Sládkovičovo", "Sliač", "Snina", "Sobrance",
  "Spišská Belá", "Spišská Nová Ves", "Spišská Stará Ves", "Spišské Podhradie", "Spišské Vlachy",
  "Stará Ľubovňa", "Stará Turá", "Strážske", "Stropkov", "Stupava", "Svätý Jur", "Svidník",
  "Svit", "Šahy", "Šaľa", "Šamorín", "Šaštín-Stráže", "Štúrovo", "Šurany", "Tisovec", "Tlmače",
  "Topoľčany", "Tornaľa", "Trebišov", "Trenčianske Teplice", "Trenčín", "Trnava", "Trstená",
  "Turany", "Turčianske Teplice", "Turzovka", "Tvrdošín", "Veľké Kapušany", "Veľký Krtíš",
  "Veľký Meder", "Veľký Šariš", "Vráble", "Vranov nad Topľou", "Vrbové", "Vrútky", "Vysoké Tatry",
  "Zlaté Moravce", "Zvolen", "Žarnovica", "Želiezovce", "Žiar nad Hronom", "Žilina",
].map(cityKey));

export function isSlovakCity(city: string) {
  return slovakCities.has(cityKey(city));
}

export function rankByPoints(rows: Standing[]) {
  let place = 0;
  return [...rows].sort((a, b) => b.points - a.points).map((row, i, sorted) => {
    if (row.points !== sorted[i - 1]?.points) place++;
    return { ...row, pointsRank: place };
  });
}
