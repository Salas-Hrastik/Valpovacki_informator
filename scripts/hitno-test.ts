/** Provjera prepoznavanja hitnih pitanja i nadovezanih upita (bez mreže): npx tsx scripts/hitno-test.ts */
import { hitnaVrsta, type HitnaVrsta } from '../lib/hitno';
import { temaIz } from '../lib/analitika';
import { upitZaPretragu } from '../lib/upit';

const HITNO: [string, HitnaVrsta | null][] = [
  ['Osjetim miris plina u kući, što da radim?', 'plin-miris'],
  ['smrdi na plin u hodniku', 'plin-miris'],
  ['Curi plin!', 'plin-miris'],
  ['Kome prijaviti curenje plina?', 'plin-miris'],
  ['Nema plina, koga da zovem?', 'plin-prekid'],
  ['Ostali smo bez plina u nedjelju', 'plin-prekid'],
  ['Koji je dežurni broj za plin?', 'plin-prekid'],
  ['Nestalo je struje, koga zvati?', 'struja'],
  ['Nemamo struje u Nardu', 'struja'],
  ['Gdje prijaviti kvar struje?', 'struja'],
  ['Pukla mi je cijev', 'voda'],
  ['Pukla je vodovodna cijev na ulici', 'voda'],
  ['Nema vode u Ladimirevcima', 'voda'],
  ['curi voda iz cijevi', 'voda'],
  ['Curi mi bojler, tko to popravlja?', null],
  ['Nemam tople vode', null],
  ['Koliko košta kubik plina?', null],
  ['Kada će biti planirani prekid struje?', null],
  ['Koja je cijena vode u Valpovu?', null],
  ['navodno će biti prekida struje?', null],
  ['Tko servisira plinske bojlere?', null],
  ['Kako se radi ispitivanje nepropusnosti plinske instalacije?', null],
  ['Kako priključiti kuću na struju?', null],
  ['Gdje mogu kupiti plinske boce?', null],
  ['Ima li najavljenih prekida vode?', null],
  ['Ne radi javna rasvjeta u mojoj ulici', null],
  ['Koji su brojevi za kvar struje, vode i plina?', 'vise'],
  ['Nemam vode ni struje u kući, koga da zovem?', 'vise'],
  ['Dežurni brojevi za plin i struju', 'vise'],
  ['Osjetim plin, a nema ni struje', 'plin-miris'],
  ['Koliko košta struja, a koliko plin?', null],
  ['Gdje se plaćaju računi za vodu i struju?', null],
];
const UPITI: [string[], string][] = [
  [['Što se događa danas?', 'Imaš li možda program tog događaja?'], 'Što se događa danas? Imaš li možda program tog događaja?'],
  [['Kada radi knjižnica?', 'A subotom?'], 'Kada radi knjižnica? A subotom?'],
  [['Kada radi knjižnica?', 'Koje je radno vrijeme gradske uprave?'], 'Koje je radno vrijeme gradske uprave?'],
  [['Kada radi knjižnica?'], 'Kada radi knjižnica?'],
];
const TEME: [string, string][] = [
  ['Koje je radno vrijeme muzeja?', 'Turizam, kultura i znamenitosti'],
  ['Koliko košta struja?', 'Struja, plin i voda'],
  ['Kako očitati brojilo?', 'Struja, plin i voda'],
  ['Kontakt HEP-a', 'Struja, plin i voda'],
  ['Koje je radno vrijeme gradske uprave?', 'Uprava, dokumenti i kontakti'],
];
let lose = 0;
const provjeri = (ime: string, dobiveno: unknown, ocekivano: unknown) => {
  if (dobiveno !== ocekivano) { lose++; console.error(`✗ ${ime}\n   dobiveno: ${dobiveno}\n   očekivano: ${ocekivano}`); }
};
for (const [p, v] of HITNO) provjeri(p, hitnaVrsta(p), v);
for (const [p, v] of UPITI) provjeri(p.join(' | '), upitZaPretragu(p), v);
for (const [p, v] of TEME) provjeri(p, temaIz(p), v);
console.log(`${HITNO.length + UPITI.length + TEME.length - lose} prošlo, ${lose} palo`);
process.exit(lose ? 1 : 0);
