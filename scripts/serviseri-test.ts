/** Provjera čitanja HEP-ova popisa servisera. Pokretanje: npx tsx scripts/serviseri-test.ts */
import { parsirajServisere, serviseriTekst } from '../lib/serviseri';

const UZORAK = `JAVNO
BelišćeBaždar d.o.o.Tina Ujevića531551-098 842 696bazdardamir26@gmail.comARGO-Clima, Gallaratte, Italia
BistrinciElcoterm, obrtLjudevita Gaja7131551031 663 714098 338 775elcoterm@net.hr*Bosch toplinska tehnika, Vaillant
Donji MiholjacIvica Marinović, obrtAugusta Šenoe2531540-098 971 21 87-Lampart
IvanovciFrigo-expert, obrtPetra Preradovića4131227-098 965 8131-Ampart
KuševacDam-Plin, obrtJosipa Kozarca131400031 836 112098 253 237-Vaillant
OsijekAtalian global services Croatia d.o.o.Južno predgrađe38310000800 200 078098 380 045info.hr.ags@atalianworld.comRemeha, Wolf
ŠljivoševciFixel, obrtVladimira Nazora 1931542-095 801 4890fixel.obrt@gmail.comLampart
ValpovoMontis, obrtTina Ujevića6131550031 651 016099 214 1347-Vaillant`;

const OCEKIVANO: Record<string, [string, string]> = {
  'Baždar d.o.o.': ['098 842 696', 'ARGO-Clima, Gallaratte, Italia'],
  'Elcoterm, obrt': ['031 663 714, 098 338 775', 'Bosch toplinska tehnika, Vaillant'],
  'Ivica Marinović, obrt': ['098 971 21 87', 'Lampart'],
  'Frigo-expert, obrt': ['098 965 8131', 'Ampart'],
  'Atalian global services Croatia d.o.o.': ['0800 200 078, 098 380 045', 'Remeha, Wolf'],
  'Montis, obrt': ['031 651 016, 099 214 1347', 'Vaillant'],
};
let palo = 0;
const provjeri = (ime: string, ok: boolean) => { if (!ok) { palo++; console.log('PALO', ime); } };
const redovi = parsirajServisere(UZORAK);
provjeri('broj redova', redovi.length === Object.keys(OCEKIVANO).length);
for (const [naziv, [tel, marke]] of Object.entries(OCEKIVANO)) {
  const r = redovi.find((x) => x.naziv === naziv);
  provjeri(naziv, r?.telefoni.join(', ') === tel && r?.marke === marke);
}
const t = serviseriTekst(UZORAK) ?? '';
provjeri('udaljena mjesta izostavljena', !/Dam-Plin|Fixel/.test(t));
provjeri('karta u istom retku', /Frigo-expert.*query=Frigo-expert,\+Petra\+Preradovića\+41,\+Ivanovci/.test(t));
provjeri('Valpovo prije okolice', t.indexOf('Montis') < t.indexOf('Baždar'));
provjeri('nepoznat oblik → null', serviseriTekst('nešto drugo') === null);
console.log(palo ? `${palo} palo` : 'sve prošlo');
process.exit(palo ? 1 : 0);
