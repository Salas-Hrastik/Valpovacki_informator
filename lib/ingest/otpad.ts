/**
 * Odvoz otpada u Valpovu — Urbanizam d.o.o. (https://www.urbanizam-valpovo.hr/).
 * Redoviti crawl stranicu obrađuje rijetko (prozor svježine), a rasporedi i blagdanske
 * obavijesti mijenjaju se nekoliko puta godišnje i vrijede kratko. Zato dnevno
 * (/api/ingest?scope=otpad) ciljano osvježavamo:
 *  - stalne stranice: raspored odvoza, reciklažno dvorište, glomazni otpad, koji otpad u koju
 *    posudu, česta pitanja, cjenik, Moj otpad, kontakt, Grad Valpovo — gospodarenje otpadom;
 *  - obavijesti o odvozu (zadnjih 12 mjeseci, WordPress API + stranica Obavijesti);
 *  - aktualne PDF rasporede i mobilno reciklažno dvorište za Valpovo (bez Općine Koška).
 * Nepromijenjeni sadržaj se ne ugrađuje ponovno (provjera hasha u pipelineu).
 */
import { CRAWLER_USER_AGENT } from './robots';

const U = 'https://www.urbanizam-valpovo.hr/';

const STALNE = [
  `${U}raspored-odvoza/`,
  `${U}obavijesti/`,
  `${U}kontakt/`,
  `${U}cesta-pitanja/`,
  `${U}koji-otpad-u-koju-posudu/`,
  `${U}cjenik-gospodarenja-otpadom/`,
  `${U}moj-otpad-web-aplikacija-i-kartica/`,
  `${U}djelatnost-2/odvoz-komunalnog-otpada/`,
  `${U}o-nama/djelatnost/upravljanje-reciklaznim-dvoristem-u-valpovu/`,
  'https://valpovo.hr/gospodarenje-otpadom/',
];

/** Obavijesti o odvozu — ne natječaji, nabava, groblje… */
const O_ODVOZU = /otpad|odvoz|raspored|reciklaz|glomazn|spremnik|ambalaz|papir|plastik|staklen|tekstil|bozicn|blagdan|obavijest-korisnic/i;
const NIJE = /natjecaj|nabav|ponud|sahran|grob|parkir|ukop|pogreb|koska/i;

async function html(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': CRAWLER_USER_AGENT }, signal: AbortSignal.timeout(30000) });
  return res.ok ? res.text() : '';
}

/** PDF je aktualan ako je objavljen ove godine, u prosincu prošle ili za iduću godinu. */
function aktualanPdf(url: string, sada = new Date()): boolean {
  const m = url.match(/\/uploads\/(\d{4})\/(\d{2})\//);
  if (!m) return false;
  const [g, mj] = [+m[1], +m[2]];
  const tg = sada.getFullYear();
  return g >= tg || (g === tg - 1 && mj === 12);
}

export async function otpadUrls(): Promise<string[]> {
  const out = new Set<string>(STALNE);
  // Obavijesti zadnjih 12 mjeseci (WordPress API).
  try {
    const od = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 19);
    const res = await fetch(`${U}wp-json/wp/v2/posts?per_page=30&after=${od}&_fields=link`, {
      headers: { 'User-Agent': CRAWLER_USER_AGENT },
      signal: AbortSignal.timeout(30000),
    });
    if (res.ok) for (const p of (await res.json()) as { link: string }[]) if (O_ODVOZU.test(p.link) && !NIJE.test(p.link)) out.add(p.link);
  } catch {
    /* API nedostupan — ostaju stranice niže */
  }
  // Poveznice na naslovnici, Obavijestima i Rasporedu odvoza (stranice obavijesti i PDF-ovi).
  for (const src of [U, `${U}obavijesti/`, `${U}raspored-odvoza/`]) {
    for (const m of (await html(src)).matchAll(/href="(https:\/\/www\.urbanizam-valpovo\.hr\/[^"#?]+)"/g)) {
      const link = m[1];
      if (NIJE.test(link)) continue;
      if (/\.pdf$/i.test(link)) {
        if (aktualanPdf(link) && /raspored|reciklaz|odvoz|cjenik|glomazn/i.test(link)) out.add(link);
      } else if (!/wp-content|wp-json|feed|author|category|\/page\//.test(link) && /obavijest|odvoz|raspored/.test(link)) {
        out.add(link);
      }
    }
  }
  return [...out];
}
