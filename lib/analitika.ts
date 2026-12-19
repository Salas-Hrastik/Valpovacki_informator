/**
 * Analitika pitanja — pomoćne funkcije bez vanjskih ovisnosti.
 * Obilježja koja se mogu izvesti iz teksta (tema, jezik, "bez podatka", "izvan teme")
 * računaju se pri čitanju, pa vrijede i za zapise nastale prije uvođenja analitike.
 */

export type Uredaj = 'mobitel' | 'tablet' | 'racunalo';

export function uredajIz(ua: string | null | undefined): Uredaj | null {
  if (!ua) return null;
  if (/iPad|Tablet|SM-T|\bTab\b/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|Android/i.test(ua)) return 'mobitel';
  return 'racunalo';
}

/** Gruba procjena jezika pitanja (Marica je hrvatski informator; strani jezici su rijetki). */
export function jezikIz(tekst: string): string {
  const t = ` ${tekst.toLowerCase()} `;
  if (/[čćšđž]/.test(t)) return 'hr';
  const broj = (r: RegExp) => (t.match(r) || []).length;
  const en = broj(/\s(the|what|where|when|is|are|how|can|do|does|opening|hours|you|i|in|of)\s/g);
  const de = broj(/\s(der|die|das|ist|wo|wann|wie|gibt|es|und|ich|öffnungszeiten|bitte)\s/g);
  const hr = broj(/\s(je|li|koje|koji|gdje|kada|kako|ima|radno|vrijeme|u|na|za|što|sto|i|se|grad|ured)\s/g);
  if (en > hr && en >= de && en >= 2) return 'en';
  if (de > hr && de > en && de >= 2) return 'de';
  return 'hr';
}

/** Odgovor po pravilu 4 promptova: u izvorima nema traženog podatka (cijeli odgovor). */
const BEZ_PODATKA =
  /ne raspolažem|nemam (ažurn|podat|informac|popis|taj podatak)|nažalost,? (u izvorima |u priloženim izvorima )?(nema|nemam|ne nalazim|nisam pronaš)|i don'?t have|no (current )?information|keine (aktuellen )?(informationen|angaben)/i;
/** Dio traženog podatka nedostaje (npr. "točne sate nemam u izvorima"). */
const DJELOMICNO =
  /nemam u izvorima|(u (priloženim |dostupnim )?izvorima|izvori) (nema|ne sadrž|ne navod|nisu navedeni)|nisam pronaš(la|ao)|nije (naveden|navedeno|navedena|dostupan|dostupna|objavljen)/i;
/** Odgovor po pravilu 5: pitanje izvan teme. */
const IZVAN_TEME = /nije vezano uz (gradske informacije|Grad Valpovo)|na (njega|takva pitanja|to pitanje) ne mogu odgovori|ne mogu odgovoriti jer sam informatorica/i;

export type Ishod = 'odgovoreno' | 'djelomicno' | 'bez_podatka' | 'izvan_teme' | 'greska';
export function ishodIz(odgovor: string): Ishod {
  const a = (odgovor || '').trim();
  if (!a) return 'greska';
  if (IZVAN_TEME.test(a.slice(0, 400))) return 'izvan_teme';
  if (BEZ_PODATKA.test(a.slice(0, 300))) return 'bez_podatka';
  if (DJELOMICNO.test(a.split('💡')[0])) return 'djelomicno';
  return 'odgovoreno';
}

/** Tematske skupine pitanja (prva koja odgovara). Redoslijed je bitan: specifično prije općeg. */
const TEME: [string, RegExp][] = [
  ['O Marici i glasovnom unosu', /čujemo|cujemo|glasovn|diktir|tko si|jesi li|što znaš|sto znas|možeš li|mozes li|kako radiš|hvala|^\s*(da|ne|ok|bok|pozdrav|hej)\W*$/i],
  ['Vrijeme i temperatura', /temperatur|kakvo je .{0,15}vrijeme|vrijeme (je )?(danas|sutra|u valpovu)|prognoz|kiša|kisa|vjetar|weather/i],
  ['Prekidi struje, vode i plina', /prekid|bez struje|nestanak|isključen|iskljucen|(opskrb|dobav)\w* (plin|vod|struj)/i],
  // Mjesto „radno vrijeme” i „kontakt” hvata i Uprava, pa kultura i energija idu prije nje.
  ['Turizam, kultura i znamenitosti', /muze[jy]|dvor(ac|ca|cu)|prandau|galerij|kustos|stručn\w* vodstv/i],
  ['Smrtovnice i pokopi', /umr|preminu|pokojni|mrtva|mrtvač|smrtovnic|ispraćaj|ispracaj|pokop|sprovod|ukop/i],
  ['Natječaji, potpore i javni pozivi', /natječa|natjeca|javn(i|og) poziv|potpor|subvenci|stipendij|sufinanc|bespovratn|javna nabava|nabav/i],
  ['Događanja i manifestacije', /događa|dogada|manifestac|koncert|advent|ljeto valpova|festival|predstav|izložb|izlozb|sajam|program|priredb|sveti nikol|svetog nikol|najav|jaslice|lampionad|doček|docek|klizališt|klizalist|kirvaj|graffiti|dešava|desava|event/i],
  ['Novosti i aktualnosti', /novost|što je novo|sto je novo|aktualn|vijest/i],
  ['Struja, plin i voda', /\bhep|\bplin|struj|električn\w* energ|elektricn\w* energ|\bbrojil|vodomjer|\bvod[aeu]\b|vodovod|\bkwh|kubik|solarn|sunčan\w* elektran|suncan\w* elektran|pukla .{0,12}cijev/i],
  ['Zdravstvo i ljekarne', /boli me|liječni|lijecni|ambulant|dom zdravlja|dežur|dezur|ljekarn|apotek|pedijat|zubar|stomatolog|bolnic|hitn/i],
  ['Župa i vjerski život', /župa|zupa|župn|zupn|misa|mise|crkv|vjeronau|krizm|krštenj|krstenj|vjenčanj|vjencanj|svećenik|svecenik/i],
  ['Obrti i usluge', /obrt|majstor|frizer|mehaničar|mehanicar|instalater|vodoinstal|električar|elektricar|servis|čišćenj|ciscenj|tko radi|auto\b|šiša|sisa|popravlja|zidar|limar|lakir|perilic|bojler|\bpeć|\bpeci\b|kotlovnic/i],
  ['Komunalne usluge i infrastruktura', /otpad|smeće|smece|odvoz|komunal|vodoopskrb|vodovod|kanaliz|reciklaž|reciklaz|groblj|grobn|rasvjet|rekonstrukc|asfalt|ulic|nogostup|priključ|prikljuc/i],
  ['Promet i parkiranje', /parking|parkir|autobus|vlak|kolodvor|prijevoz|cest|promet|biciklist/i],
  ['Odgoj i obrazovanje', /vrtić|vrtic|škol|skol|upis|učenik|ucenik|studen|knjižnic|knjiznic/i],
  ['Socijalna skrb i udruge', /socijal|udrug|umirovljeni|starij|invalid|pomoć|pomoc|humanitar|crven\w* križ|crven\w* kriz|paket\w* hrane|pomagal|pomoć u kuć|pomoc u kuc/i],
  ['Uprava, dokumenti i kontakti', /gradsk\w* (uprav|vijeć|vijec)|city administration|gradonačel|gradonacel|savjet mladih|nagrad\w* grada|ured|radno vrijeme|opening hours|kontakt|telefon|e-?mail|adresa|zahtjev|obraz(ac|ca)|dozvol|porez|naknad|proračun|proracun|odluk|sjednic|prijavi|priznanj|plaket|počasn|pocasn|inicijativ|pravilnik|nacrt|lukn/i],
  ['Turizam, kultura i znamenitosti', /dvorac|prandau|muzej|galerij|znamenit|razgled|turist|smještaj|smjestaj|restoran|kafić|kafic|jesti|ručak|rucak|ručati|rucati|pizz|gurman|izlet|park|šetnj|setnj|kultur/i],
  ['Sport i rekreacija', /sport|nogomet|bazen|teretan|rukomet|trčanj|trcanj|klub/i],
];
export function temaIz(pitanje: string): string {
  for (const [naziv, re] of TEME) if (re.test(pitanje)) return naziv;
  return 'Ostalo';
}

/** Zapisi nastali lokalnim testiranjem pri razvoju (IP ::1), a ne pitanja građana. */
export const TESTNI_KORISNICI = ['8a5da0f176fb0ee3'];

/** Domena izvora (bez www.) */
export function domenaIz(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '—';
  }
}
