/**
 * HEP-Plin d.o.o. (https://www.hep.hr/plin/) — distributer plina za Valpovo (Pogon Valpovo,
 * Slatine 7). Mjesečno (vercel.json, /api/ingest?scope=hep-plin) obrađujemo stranice za
 * kupce: kontakti i pogoni, hitne intervencije, očitanje, cijene i tarifne stavke, plinski
 * priključak i instalacija, prava kupaca, prigovori, savjeti, prekidi isporuke…
 *
 * Popis stranica čita se iz izbornika naslovnice, pa nove stranice ulaze same.
 * Korporativne stranice (uprava, nabava, izvješća, zaštita podataka…) se preskaču.
 */
import { CRAWLER_USER_AGENT } from './robots';

export const HEP_PLIN_BASE = 'https://www.hep.hr/plin/';

/** Stranice bez koristi za stanovnike. */
const PRESKOCI = [
  '/en', '/impressum', '/manifest', '/css', 'organizacija', 'skupstina', 'uprava-i-direktori',
  'nabava', 'korporativno', 'zastita-podataka', 'izvjesca-2075', 'publikacije', 'drustvena-odgovornost',
  'zastita-okolisa', 'ostale-djelatnosti',
];

/** Uvijek obrađene (i ako nestanu iz izbornika naslovnice). */
const UVIJEK = [
  'https://www.hep.hr/plin/kontakt/40',
  'https://www.hep.hr/plin/pristup-mrezi/hitne-intervencije/1860',
  'https://www.hep.hr/plin/korisnici/ocitanje-potrosnje-plina/9429',
  'https://www.hep.hr/plin/cijene-usluga/iznos-tarifnih-stavki/9430',
  'https://www.hep.hr/plin/prekid-isporuke-plina/1648',
];

export async function hepPlinUrls(): Promise<string[]> {
  const res = await fetch(HEP_PLIN_BASE, {
    headers: { 'User-Agent': CRAWLER_USER_AGENT },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`hep.hr/plin HTTP ${res.status}`);
  const html = await res.text();
  const out = new Set<string>([HEP_PLIN_BASE, ...UVIJEK]);
  for (const m of html.matchAll(/href=['"](\/plin\/[^'"#?]+)['"]/g)) {
    const path = m[1];
    if (/\.(png|svg|ico|css|js|json)$/i.test(path)) continue;
    if (PRESKOCI.some((p) => path.includes(p))) continue;
    out.add(new URL(path, 'https://www.hep.hr').href);
  }
  return [...out];
}
