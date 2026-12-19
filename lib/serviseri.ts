/**
 * HEP-ov popis servisera plinskih trošila (PDF) → čisti redovi za Valpovštinu i bližu okolicu.
 *
 * Tekst iz PDF-a slijepljen je ("ValpovoMontis, obrtTina Ujevića6131550031 651 016…-Vaillant"),
 * pa je model serviseru znao pripisati marku ili mjesto iz susjednog retka. Zato mu ne šaljemo
 * sirovi popis, nego redove razdvojene po mjestu, svaki samo sa svojim markama.
 */
const VALPOVSTINA = ['Valpovo', 'Ladimirevci', 'Nard', 'Šag', 'Harkanovci', 'Ivanovci', 'Zelčin', 'Marjančaci'];
const OKOLICA = ['Belišće', 'Bistrinci', 'Bizovac', 'Petrijevci', 'Koška', 'Donji Miholjac', 'Osijek'];

// Fiksni i mobilni broj u PDF-u su slijepljeni ("031 651 016099 214 1347"), pa duljina ovisi o pozivnom.
const TELEFON = /0800 \d{3} \d{3}|0[2-5]\d \d{3} \d{3}|01 \d{4} \d{3}|09\d (?:\d{4} \d{3}|\d{3} \d{2} \d{2}|\d{3} \d{3,4})/g;

export interface Serviser {
  mjesto: string;
  naziv: string;
  adresa: string;
  telefoni: string[];
  marke: string;
}

export function parsirajServisere(tekst: string): Serviser[] {
  const out: Serviser[] = [];
  for (const red of tekst.split('\n').map((r) => r.replace(/\s+/g, ' ').trim())) {
    const mjesto = [...VALPOVSTINA, ...OKOLICA].find((m) => red.startsWith(m));
    if (!mjesto) continue;
    const m = red.slice(mjesto.length).trim().match(/^(.+?(?:obrt|d\.o\.o\.)) ?(.+?) ?(31\d{3})(?= |-|0)(.*)$/);
    if (!m) continue;
    const telefoni = [...m[4].matchAll(TELEFON)].map((t) => t[0]);
    // Marke stoje iza e-maila ili, ako ga nema, iza zadnje crtice nakon brojeva.
    const iza = m[4].replace(/^[\d\s-]+(?=\S+@)/, '');
    const marke = iza.includes('@')
      ? iza.replace(/^\S*?@[\w.-]+?\.(?:com|hr|net|eu|org)(?![a-z])/, '')
      : m[4].replace(/^[\d\s-]+/, '');
    if (!telefoni.length || !marke.trim() || marke.includes('@')) continue;
    out.push({
      mjesto,
      naziv: m[1].trim(),
      adresa: m[2].replace(/(\p{L})(\d)/u, '$1 $2').trim(),
      telefoni,
      marke: marke.replace(/\*/g, '').trim(),
    });
  }
  return out;
}

const karta = (s: Serviser) =>
  `https://www.google.com/maps/search/?api=1&query=${[s.naziv.replace(/, obrt$/, ''), s.adresa, s.mjesto, 'Hrvatska'].join(', ').replace(/ /g, '+')}`;

/** Tekst za model; null ako popis nije prepoznat (tada ostaje uobičajeni dohvat). */
export function serviseriTekst(tekst: string): string | null {
  const svi = parsirajServisere(tekst);
  if (!svi.length) return null;
  const skupina = (mjesta: string[]) =>
    mjesta
      .flatMap((mj) => svi.filter((s) => s.mjesto === mj))
      .map((s) => `- ${s.naziv} | ${s.adresa}, ${s.mjesto} | tel. ${s.telefoni.join(', ')} | servisira marke: ${s.marke} | [Karta](${karta(s)})`)
      .join('\n');
  return `Ovlašteni serviseri plinskih trošila (bojleri, peći) — popis HEP-Plina. Svaki redak je zaseban serviser; marke vrijede samo za servisera u istom retku.
GRAD VALPOVO I NASELJA:
${skupina(VALPOVSTINA) || '(nema servisera na popisu)'}
NAJBLIŽA OKOLICA (izvan Grada Valpova):
${skupina(OKOLICA) || '(nema servisera na popisu)'}
Serviseri iz udaljenijih mjesta nalaze se u cijelom popisu na poveznici.`;
}
