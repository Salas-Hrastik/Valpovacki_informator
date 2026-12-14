/**
 * HEP ODS (https://www.hep.hr/ods/) — operator distribucijskog sustava (struja). Valpovo pripada
 * Elektroslavoniji Osijek (Terenska jedinica Valpovo, Osječka 16). Mjesečno (vercel.json,
 * /api/ingest?scope=hep-ods, sat nakon HEP-Plina) obrađujemo samo stranice koje odgovaraju na
 * najčešća pitanja kućanstava: kontakti i prijava kvara, česta pitanja, očitanje brojila,
 * tarifni modeli i cijene, priključak, sunčane elektrane (kupac s vlastitom proizvodnjom),
 * prigovori, promjena opskrbljivača, usluge i savjeti.
 *
 * Popis je namjerno zatvoren (bez izbornika i bez PDF-ova): ODS ima stotine stranica i
 * dokumenata za poduzeća i proizvođače koji stanovnicima nisu korisni, a masovni uvoz
 * opterećuje bazu. Planirana isključenja ("Bez struje") mijenjaju se svakodnevno, pa se ne
 * uvoze — Marica upućuje na stranicu.
 */
export const HEP_ODS_BEZ_STRUJE = 'https://www.hep.hr/ods/ostalo/poveznice/bez-struje/19';
export const HEP_ODS_ELEKTROSLAVONIJA = 'https://www.hep.hr/ods/pristup-mrezi/distribucijska-podrucja-25/elektroslavonija-osijek/85';

const H = 'https://www.hep.hr';
export const HEP_ODS_URLS = [
  HEP_ODS_ELEKTROSLAVONIJA,
  `${H}/kontakt/hep-kontakt-telefoni-za-kupce/113`,
  `${H}/ods/korisnici/cesta-pitanja/32`,
  `${H}/ods/pristup-mrezi/cesta-pitanja-170/170`,
  `${H}/ods/proizvodjaci/cesta-pitanja-61/61`,
  `${H}/ods/korisnici/kucanstvo/ocitanje-brojila/30`,
  `${H}/ods/korisnici/kucanstvo/tarifni-modeli/34`,
  `${H}/ods/korisnici/kucanstvo/tarifne-stavke-cijene/160`,
  `${H}/ods/korisnici/prigovori-i-reklamacije-629/629`,
  `${H}/ods/korisnici/promjena-opskrbljivaca-180/180`,
  `${H}/ods/korisnici/usluge-178/178`,
  `${H}/ods/korisnici/savjeti-kupcima/39`,
  `${H}/ods/pristup-mrezi/postupci-prikljucenja-na-mrezu/28`,
  `${H}/ods/pristup-mrezi/proizvodjaci-i-operatori-skladista-energije/2771`,
];

/** Stranice HEP ODS-a s kojih se ne otkrivaju PDF-ovi (pravilnici, obrasci za poduzeća…). */
export function isHepOdsUrl(url: string): boolean {
  return /\/\/(www\.)?hep\.hr\/(ods|kontakt)\//.test(url);
}
