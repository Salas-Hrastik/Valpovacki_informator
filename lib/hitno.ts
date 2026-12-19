/**
 * Hitni protokol: miris/curenje plina, prekid plina, nestanak struje, puknuće cijevi/nestanak vode.
 *
 * Za te upite app/api/chat/route.ts ODMAH (prije pretrage i modela) šalje provjereni tekst s
 * brojem dežurne službe, a model ga zatim samo kratko dopuni. Broj tako stiže i kada su
 * pretraga ili jezični model spori ili nedostupni.
 *
 * Izvori (provjereno 19. 12. 2026.):
 *  - https://www.hep.hr/plin/pristup-mrezi/hitne-intervencije/1860 i …/plin/kontakt/40
 *  - https://www.hep.hr/ods/pristup-mrezi/distribucijska-podrucja-25/elektroslavonija-osijek/85
 *  - https://vodovod.com/podruznica-valpovo
 * Ako se broj promijeni, treba ga promijeniti OVDJE; model uz to dobiva aktualne izvore i
 * upute da izričito upozori ako je u njima drugačiji broj (hitnoUputa).
 */
export type HitnaVrsta = 'plin-miris' | 'plin-prekid' | 'struja' | 'voda' | 'vise';

const fold = (s: string) =>
  ` ${s.toLowerCase().replace(/[čć]/g, 'c').replace(/š/g, 's').replace(/ž/g, 'z').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim()} `;

const TEKST: Record<HitnaVrsta, string> = {
  'plin-miris': `**Ako osjećate miris plina, odmah izađite i nazovite izvana: HEP-Plin 0800 50 25** (besplatno, 0–24). Ako postoji neposredna opasnost, nazovite **112**.

1. Ne palite svjetlo ni plamen, ne dirajte prekidače, utičnice, električne uređaje, zvono ni dizalo.
2. Otvorite vrata i prozore te zatvorite glavni plinski ventil ispred plinomjera.
3. Upozorite susjede kucanjem, ne zvonom, i napustite prostor.
4. Telefon koristite tek izvan zgrade.

Izvor: [HEP-Plin — hitne intervencije](https://www.hep.hr/plin/pristup-mrezi/hitne-intervencije/1860)`,
  'plin-prekid': `**Prekid ili kvar plina prijavite HEP-Plinu: 0800 50 25** (besplatno, 0–24, i nedjeljom i blagdanom).

Ako osjećate miris plina, izađite i nazovite izvana; kod neposredne opasnosti nazovite **112**.

Izvor: [HEP-Plin — kontakt](https://www.hep.hr/plin/kontakt/40)`,
  struja: `**Nestanak struje ili kvar na mreži prijavite HEP ODS-u, Elektroslavonija Osijek: 031 24 32 43.** Besplatna informativna linija: 0800 300 408.

Je li riječ o planiranom isključenju, možete provjeriti na stranici [Bez struje](https://www.hep.hr/ods/ostalo/poveznice/bez-struje/19) (odaberite Elektroslavonija Osijek).

Izvor: [HEP ODS — Elektroslavonija Osijek](https://www.hep.hr/ods/pristup-mrezi/distribucijska-podrucja-25/elektroslavonija-osijek/85)`,
  voda: `**Kvar na vodovodu ili nestanak vode prijavite Vodovodu-Osijek, Podružnica Valpovo:**
- dežurna služba, izvan radnog vremena: **091 5835 065**
- radnim danom od 7 do 14 sati: **031 656 065**

Ako voda curi u kući ili stanu, najprije zatvorite glavni ventil. Za kvar na kućnoj instalaciji potreban je vodoinstalater.

Izvor: [Vodovod-Osijek — Podružnica Valpovo](https://vodovod.com/podruznica-valpovo)`,
  // Pitanje spominje dvije ili tri službe ("brojevi za kvar struje, vode i plina")
  vise: `**Prijava kvara ili prekida:**
- **Struja** — HEP ODS, Elektroslavonija Osijek: **031 24 32 43**
- **Voda** — Vodovod-Osijek, Podružnica Valpovo: dežurna služba izvan radnog vremena **091 5835 065**, radnim danom od 7 do 14 sati **031 656 065**
- **Plin** — HEP-Plin: **0800 50 25** (besplatno, 0–24)

Ako osjećate miris plina, odmah izađite i nazovite izvana HEP-Plin ili **112**.

Izvori: [HEP ODS](https://www.hep.hr/ods/pristup-mrezi/distribucijska-podrucja-25/elektroslavonija-osijek/85), [Vodovod-Osijek](https://vodovod.com/podruznica-valpovo), [HEP-Plin](https://www.hep.hr/plin/kontakt/40)`,
};

/** Pitanja o planovima, cijenama i postupcima nisu hitna, makar spominjala prekid. */
const NIJE_HITNO =
  /najav|planira|raspored|cijen|kosta|racun|ugovor|prikljuc|ocita|natjecaj|zasto je bil|jucer|prosl|hoce li|bit ce|ce biti|kada ce|sutra/;

/** Prepoznaje hitnu situaciju u pitanju; null = redovno pitanje. */
export function hitnaVrsta(pitanje: string): HitnaVrsta | null {
  const q = fold(pitanje);
  if (q.length > 320) return null;

  // Miris/curenje plina ima prednost i ne podliježe iznimkama (bolje jednom previše).
  if (
    / plin/.test(q) &&
    !/nepropusn/.test(q) &&
    (/ (miris|osjet|osjec|smrd|zaudar|vonj|istjec|propust|cur[ie])/.test(q))
  ) {
    return 'plin-miris';
  }
  if (NIJE_HITNO.test(q)) return null;

  const sluzbi = [/ struj/, / plin/, / (vod[aeu]|vodovod\w*) /].filter((r) => r.test(q)).length;
  if (sluzbi >= 2 && / (kvar\w*|prekid\w*|nema|nemam|nemamo|nestal\w*|nestan\w*|ne radi|dezur\w*|hitn\w*|havarij\w*) /.test(q)) return 'vise';

  const nema = / (nema|nemamo|nemam|nestal\w*|nestan\w*|nestaj\w*|ostal\w* (smo |sam )?bez|bez)( \w+){0,2}/.source;
  if (
    new RegExp(`${nema} plina? `).test(q) ||
    / prekid\w* (\w+ )?plin/.test(q) ||
    (/ plin/.test(q) && / (dezur\w*|hitn\w*|intervencij\w*|havarij\w*)/.test(q)) ||
    (/ plin(a|u|om)? /.test(q) && / prijavi\w* /.test(q) && / kvar/.test(q))
  ) {
    return 'plin-prekid';
  }
  if (
    new RegExp(`${nema} struj[aeu] `).test(q) ||
    / struj[aeu] (\w+ ){0,2}(nestal\w*|ne radi|prekin\w*) /.test(q) ||
    / (prekid|kvar)\w* (\w+ ){0,2}struj/.test(q)
  ) {
    return 'struja';
  }
  // Kućanski uređaji koji cure → majstor, ne vodovod.
  if (/ (bojler|slavin|perilic|radijator|masin|kotlic|hladnjak|klim|tople|topla|toplu|peci|pec )/.test(q)) return null;
  if (
    new RegExp(`${nema} vod[aeu] `).test(q) ||
    / vod[aeu] (\w+ ){0,2}(nestal\w*|curi|lije|ne tece|ne dolazi) /.test(q) ||
    / (curi|curenj\w*|istjec\w*|lije) (\w+ ){0,2}vod/.test(q) ||
    / (puk\w*|puc\w*) (\w+ ){0,3}(cijev|vodovod)/.test(q) ||
    / (cijev|vodovod)\w* (\w+ ){0,3}(puk\w*|curi) /.test(q) ||
    / kvar\w* (\w+ ){0,2}(vod[aeu] |vodovod)/.test(q)
  ) {
    return 'voda';
  }
  return null;
}

export function hitniTekst(v: HitnaVrsta): string {
  return TEKST[v];
}

/** Uputa modelu: hitni je tekst već prikazan, samo ga dopunite. */
export function hitnoUputa(v: HitnaVrsta): string {
  return `\n\n<hitno_vec_prikazano>\n${TEKST[v]}\n</hitno_vec_prikazano>
Građaninu je gornji hitni tekst VEĆ prikazan na početku ovog odgovora. NE ponavljajte ga i ne spominjite ga. Napišite samo kratku dopunu (najviše 2 rečenice) ako izvori sadrže objavljeni prekid ili radove koji su DANAS u tijeku, uz poveznicu na taj izvor. Obrte, servisere i općenite savjete NE nabrajajte. Ako je u izvorima za istu službu naveden DRUGAČIJI broj, izričito to napišite. Bez prijedloga sljedećeg pitanja (pravilo 16). Ako takvog podatka nema, napišite samo: "Ako trebate još nešto, slobodno pitajte."`;
}
