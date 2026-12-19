/** Središnja konfiguracija aplikacije. Izvori su ugrađeni kao zadane
 *  vrijednosti pa rade i bez ENV varijabli; ENV ih po želji nadjačava. */

function int(name: string, fallback: number): number {
  const v = process.env[name];
  const n = v ? parseInt(v, 10) : NaN;
  return Number.isFinite(n) ? n : fallback;
}
function float(name: string, fallback: number): number {
  const v = process.env[name];
  const n = v ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}
function list(name: string, fallback: string[] = []): string[] {
  const v = process.env[name];
  if (!v) return fallback;
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

// Dopuštene domene izvora (gradska uprava + povezane ustanove i tvrtke)
const ALLOWED_HOSTS_DEFAULT = [
  'valpovo.hr', 'www.valpovo.hr',
  'urbanizam-valpovo.hr', 'www.urbanizam-valpovo.hr',
  'tz.valpovo.hr', 'ustanova.valpovo.hr',
  'vpc.hr', 'www.vpc.hr',
  'mojbambi.hr', 'www.mojbambi.hr',
  'oskatancic.hr', 'www.oskatancic.hr',
  'ss-valpovo.hr', 'www.ss-valpovo.hr',
  'dvd-valpovo.hr', 'www.dvd-valpovo.hr',
  'udrugamivalpovo.hr', 'www.udrugamivalpovo.hr',
  'zsuval.com', 'www.zsuval.com',
  'dzobz.hr', 'www.dzobz.hr',
  'crvenikrizvalpovo.hr', 'www.crvenikrizvalpovo.hr',
  // Župni ured Valpovo (Wix stranica) — NAPOMENA: Wix sadržaj se renderira
  // JavaScriptom, pa statički dohvat može vratiti malo teksta (vidi se nakon ingestije).
  'zupavalpo.wixsite.com',
  // Ljekarne Srce — Ljekarna Valpovo (adresa, telefon, radno vrijeme)
  'ljekarne-srce.hr', 'www.ljekarne-srce.hr',
  // Ljekarne Kalenić — Ljekarna Valpovo, J. J. Strossmayera 12 (popis lokacija)
  'ljekarne-kalenic.hr', 'www.ljekarne-kalenic.hr',
  // Turistički vodič (visitlogic-mvp) — dokumenti uvezeni skriptom import:turizam
  // (ručno održavana baza: usluge, smještaj, ugostiteljstvo, sport…). Ne crawla se.
  'visitlogic-mvp.vercel.app',
  // Autobusni kolodvor Valpovo (adresa, telefon informacija, povezana mjesta).
  // Lokatori pošte i banaka (posta.hr, hpb.hr, pbz.hr) učitavaju se JavaScriptom
  // pa ih statički dohvat ne vidi — te podatke pokriva turistički vodič.
  'bus.hr',
  // Veterinarska stanica Valpovo — radno vrijeme ambulante i velike prakse,
  // dežurni veterinar 0–24, telefoni, usluge (jednostranična WordPress stranica).
  'veterinarskastanicavalpovo.hr', 'www.veterinarskastanicavalpovo.hr',
  // Obrtni registar — popis obrta uvezen iz službene datoteke (import:obrti).
  // NE crawla se (nije u sitemapovima ni seedovima; stranica blokira automatski pristup).
  'pretrazivac-obrta.gov.hr',
  // valpovstina.info — NESLUŽBENI regionalni portal, SEKUNDARNI izvor: samo aktualne
  // objave o Valpovu (lib/ingest/valpovstina.ts, dnevno). Ne crawla se.
  'valpovstina.info',
  // HEP-Plin d.o.o. — distributer plina (Pogon Valpovo): samo stranice /plin/, mjesečno
  // (lib/ingest/hepPlin.ts, /api/ingest?scope=hep-plin) i HEP ODS — struja, Elektroslavonija
  // (lib/ingest/hepOds.ts, ?scope=hep-ods, zatvoren popis stranica). Ne crawla se.
  'www.hep.hr', 'hep.hr',
  // Vodovod-Osijek d.o.o., Podružnica Valpovo — voda (lib/ingest/vodovod.ts, ?scope=vodovod). Ne crawla se.
  'vodovod.com', 'www.vodovod.com',
];

// Sitemapovi (nove ustanove prve, valpovo zadnji). Nepostojeći se preskaču.
const SITEMAP_URLS_DEFAULT = [
  'https://urbanizam-valpovo.hr/sitemap.xml',
  'https://tz.valpovo.hr/sitemap.xml',
  'https://ustanova.valpovo.hr/sitemap.xml',
  'https://www.vpc.hr/sitemap.xml',
  'https://mojbambi.hr/sitemap.xml',
  'https://oskatancic.hr/sitemap.xml',
  'https://ss-valpovo.hr/sitemap.xml',
  'https://www.dvd-valpovo.hr/sitemap.xml',
  'https://udrugamivalpovo.hr/sitemap.xml',
  'https://www.zsuval.com/sitemap.xml',
  // Dom zdravlja (županijski) — sitemap; filtrira se po "valpovo" (hostIncludeFilters)
  'https://www.dzobz.hr/sitemap.xml',
  'https://www.dzobz.hr/wp-sitemap.xml',
  'https://crvenikrizvalpovo.hr/sitemap.xml',
  'https://crvenikrizvalpovo.hr/wp-sitemap.xml',
  'https://zupavalpo.wixsite.com/zupa-valpovo/sitemap.xml',
  'https://valpovo.hr/sitemap.xml',
];

// Pojedinačne stranice (jamče sadržaj i za sjedišta bez sitemapa)
const SEED_URLS_DEFAULT = [
  'https://urbanizam-valpovo.hr/',
  'https://tz.valpovo.hr/',
  'https://ustanova.valpovo.hr/',
  'https://www.vpc.hr/',
  'https://mojbambi.hr/',
  'https://oskatancic.hr/kontakt/',
  'https://ss-valpovo.hr/o-skoli/osobna-iskaznica-skole/opci-podaci/',
  'https://www.dvd-valpovo.hr/kontakt/',
  'https://udrugamivalpovo.hr/',
  'https://www.zsuval.com/',
  'https://www.dzobz.hr/obiteljska_grad_valpovo/',
  'https://www.dzobz.hr/ginekologija_grad_valpovo-2/',
  // Naslovnica Doma zdravlja — JEDINO mjesto gdje su objavljena vikend/blagdanska
  // DEŽURSTVA (obiteljska medicina, pedijatrija, dentalna) za cijelu županiju.
  'https://www.dzobz.hr/',
  // Ljekarna Valpovo (Ljekarne Srce) — radno vrijeme i kontakt ljekarne
  'https://ljekarne-srce.hr/ljekarne/ljekarna-valpovo/',
  // Ljekarne Kalenić — stranica lokacija (uključuje valpovačku ljekarnu)
  'https://ljekarne-kalenic.hr/lokacije/',
  'https://bus.hr/autobusni-kolodvor/valpovo/autobusni-kolodvor-valpovo-informacije-vozni-red/',
  'https://veterinarskastanicavalpovo.hr/',
  'https://crvenikrizvalpovo.hr/',
  // Župni ured Valpovo (Wix) — sjedište i stranica „Župni ured" (kontakt, raspored misa…)
  'https://zupavalpo.wixsite.com/zupa-valpovo',
  'https://zupavalpo.wixsite.com/zupa-valpovo/%C5%BEupni-ured',
  // Stranica s popisom Službenih glasnika — s nje crawler otkriva sve PDF glasnike
  'https://valpovo.hr/sluzbeni-glasnici/',
  'https://valpovo.hr/',
  // Cjenik gospodarenja otpadom (Urbanizam d.o.o.) — stranica + aktualni PDF cjenika.
  // PDF sadrži konkretne cijene odvoza za grad Valpovo i prigradska naselja.
  'https://www.urbanizam-valpovo.hr/cjenik-gospodarenja-otpadom/',
  'https://www.urbanizam-valpovo.hr/wp-content/uploads/2026/10/Cjenik-gospodarenja-otpadom-15.10.2026-1.pdf',
];

// Uzorci za preskakanje bezvrijednih URL-ova (uglavnom WordPress arhive/feedovi
// i medijske datoteke). Provjeravaju se kao podniz unutar punog URL-a, neosjetljivo
// na velika/mala slova. Nadjačivo ENV-om EXCLUDE_URL_PATTERNS (zarezom odvojeno).
const EXCLUDE_URL_PATTERNS_DEFAULT = [
  // WordPress arhive/feedovi/sistem
  '/tag/', '/page/', '/author/', '/category/', '/feed', '/wp-json',
  '?replytocom', '/attachment/', '/comment-page-', '/wp-content/uploads/',
  // Dom zdravlja: "regionalne" stranice Valpova (bez "_grad_") na samom webu dzobz.hr
  // prikazuju POGREŠAN sadržaj (ordinacija u Antunovcu) ili su prazne — zbunjuju model.
  // Prave valpovačke ambulante su na *_grad_valpovo* stranicama.
  'dzobz.hr/obiteljska_valpovo/', 'dzobz.hr/pedijatrija_valpovo/',
  'dzobz.hr/dentalna_valpovo/', 'dzobz.hr/ginekologija_valpovo/',
  // Galerije i listanja (plugin-stranice bez tekstualne vrijednosti).
  // NAPOMENA: stranice događanja (/events/, /eventi/, /event/) NAMJERNO se više
  // ne isključuju — nose datume manifestacija (npr. Ljeto valpovačko).
  '/rl_gallery/', '/kino-korner/',
  // Predlošci WordPressa bez sadržaja (npr. "Hello world!" na veterinarskoj stanici).
  '/hello-world',
  // Raspored pokopa: puna arhiva imena — aktualni ispraćaji dolaze iz lib/ingest/pokopi.ts
  'raspored-sahrana',
  '/program-category/', '/kategorija-djelatnika/',
  // Stare datumske arhive vijesti: izbacujemo godine <= 2024 (zadržavamo 2025./2026.).
  // Uzorak "re:" se tretira kao regex; traži /GODINA/ omeđenu kosim crtama.
  're:/(?:19\\d\\d|20[01]\\d|202[0-4])/',
  // Ekstenzije slika/dokumenata (PDF se NE isključuje — obrađuje se zasebno)
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.ico',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.zip', '.rar', '.7z', '.gz', '.mp3', '.mp4', '.avi', '.mov', '.css', '.js',
];

// Uzorci za PRESKAKANJE cijelih pod-sitemapova (provjera kao podniz pune sitemap-URL
// adrese, case-insensitive). Tako izbacujemo npr. galerije, taksonomije i, host-ciljano,
// "post" sitemap škole čije objave nemaju datum u URL-u. Nadjačivo ENV-om
// EXCLUDE_SITEMAP_PATTERNS (zarezom odvojeno).
const EXCLUDE_SITEMAP_PATTERNS_DEFAULT = [
  'rl_gallery', 'gallery-sitemap', 'product-sitemap',
  // Taksonomije i autori (kategorije/tagovi/korisnici) — njihovi su URL-ovi ionako
  // izbačeni URL-filtrom; preskačemo i same sitemape radi brzine i čistoće.
  'wp-sitemap-taxonomies', 'wp-sitemap-users',
  'category-sitemap', 'author-sitemap', 'post_tag-sitemap', 'tag-sitemap',
  // Škola ss-valpovo.hr: ~2600 objava bez datuma (nefiltrabilno po URL-u) — izbacujemo
  // njihov post-sitemap (wp-sitemap-posts-post-N.xml), a stalne stranice
  // (wp-sitemap-posts-page) zadržavamo. Pažnja: "posts-post" se NE poklapa s "posts-page".
  'ss-valpovo.hr/wp-sitemap-posts-post',
];

export const config = {
  // Haiku 5.5 bez razmišljanja: na usporednom testu točan kao Sonnet 4.6, a cijeli
  // odgovor stiže ~3x brže. Povratak na stari model: CLAUDE_MODEL=claude-sonnet-4-6.
  claudeModel: process.env.CLAUDE_MODEL || 'claude-haiku-5-5',
  claudeMaxTokens: int('CLAUDE_MAX_TOKENS', 2048),

  embeddingProvider: (process.env.EMBEDDING_PROVIDER || 'openai') as 'openai' | 'voyage',
  embeddingModel: process.env.EMBEDDING_MODEL || 'text-embedding-3-small',
  embeddingDim: int('EMBEDDING_DIM', 1536),

  ragTopK: int('RAG_TOP_K', 12),
  ragScoreThreshold: float('RAG_SCORE_THRESHOLD', 0.30),
  ragFtsFallback: process.env.RAG_FTS_FALLBACK !== '0',
  // FTS (tekstualni upit) je skup (rangiranje na velikom skupu) pa se koristi SAMO
  // kao rezerva: kad vektorski upit vrati manje od ovoliko rezultata. Za većinu
  // pitanja vektor vraća dovoljno pa se FTS preskače (znatno brži dohvat).
  ragFtsMinVec: int('RAG_FTS_MIN_VEC', 6),
  ragContextCharBudget: int('RAG_CONTEXT_CHAR_BUDGET', 16000),
  // Reranking: širi skup kandidata se LLM-om (Haiku) presloži po stvarnoj
  // relevantnosti — bira pravi dokument među mnogo sličnih (npr. zapisnika), pa
  // npr. stranica događanja ne ostane "zatrpana" zapisnicima sjednica. UKLJUČEN
  // prema zadanom (mali dodatni trošak ~1 s); isključuje se s RAG_RERANK=0.
  ragRerank: process.env.RAG_RERANK !== '0',
  ragRerankCandidates: int('RAG_RERANK_CANDIDATES', 40),
  rerankModel: process.env.RERANK_MODEL || 'claude-haiku-5-5',

  allowedHosts: list('ALLOWED_HOSTS', ALLOWED_HOSTS_DEFAULT),
  // Osnovni URL uvezenih dokumenata turističkog vodiča (npm run import:turizam);
  // dokument kategorije ima URL `${touristImportBaseUrl}#<kategorija>`.
  touristImportBaseUrl: process.env.TOURIST_IMPORT_BASE_URL || 'https://visitlogic-mvp.vercel.app/',
  // Popis obrta (službena CSV datoteka, `npm run import:obrti`): dokument po djelatnosti
  // ima URL `${obrtiImportBaseUrl}#<djelatnost>` — citat vodi na službeni pretraživač.
  obrtiImportBaseUrl: process.env.OBRTI_IMPORT_BASE_URL || 'https://pretrazivac-obrta.gov.hr/',
  // Odakle dnevni cron povlači bazu turističkog vodiča (JSON). Prazno = isključeno.
  touristSourceUrl: process.env.TOURIST_SOURCE_URL ?? 'https://visitlogic-mvp.vercel.app/api/baza',
  sitemapUrls: list('SITEMAP_URLS', SITEMAP_URLS_DEFAULT),
  seedUrls: list('SEED_URLS', SEED_URLS_DEFAULT),
  // Domene "vijesti/događanja" — koriste se za dohvat po SVJEŽINI (najnovije
  // vijesti / nadolazeća događanja: dovuku se najnoviji dokumenti po datumu).
  // NAPOMENA: dnevni cron sada osvježava SVE izvore (ne samo ovaj popis).
  dailyHosts: list('DAILY_HOSTS', [
    'valpovo.hr', 'www.valpovo.hr',
    'ustanova.valpovo.hr',
    'tz.valpovo.hr',
    // Crveni križ Valpovo — termini darivanja krvi i akcije su vremenski osjetljivi
    'crvenikrizvalpovo.hr', 'www.crvenikrizvalpovo.hr',
    // Savez sportskih udruga Valpova — rasporedi/natjecanja se često mijenjaju
    'zsuval.com', 'www.zsuval.com',
    // Dom zdravlja (obiteljska medicina Valpovo) — važni i promjenjivi podaci (ordinacije, obavijesti)
    'dzobz.hr', 'www.dzobz.hr',
    // Župni ured (Wix): uključen u dnevni prolaz da se nove stranice pokupe brzo
    // (sutrašnjim cronom), bez čekanja nedjeljnog velikog prolaza.
    'zupavalpo.wixsite.com',
  ]),
  // Prozor svježine za DNEVNI prolaz: stranice provjerene prije <ovoliko dana se
  // ponovno dohvaćaju (1 = praktički svaki dan), da događanja/vijesti budu ažurni.
  dailyFreshDays: int('DAILY_FRESH_DAYS', 1),
  // Domene Doma zdravlja — za zdravstvene upite ("ordinacije/ambulante") ubacuju se
  // sve njihove (valpovačke) stranice u izbor da model može nabrojati ordinacije.
  healthHosts: list('HEALTH_HOSTS', [
    'dzobz.hr', 'www.dzobz.hr',
    'ljekarne-srce.hr', 'www.ljekarne-srce.hr',
    'ljekarne-kalenic.hr', 'www.ljekarne-kalenic.hr',
  ]),
  // Domene komunalne/urbanističke tematike — za upite o komunalnoj službi,
  // odvozima, prostornom planiranju, građevinskim dozvolama i sl.
  komunalnaHosts: list('KOMUNALNA_HOSTS', [
    'vpc.hr', 'www.vpc.hr',
    'urbanizam-valpovo.hr', 'www.urbanizam-valpovo.hr',
  ]),
  excludeUrlPatterns: list('EXCLUDE_URL_PATTERNS', EXCLUDE_URL_PATTERNS_DEFAULT),
  excludeSitemapPatterns: list('EXCLUDE_SITEMAP_PATTERNS', EXCLUDE_SITEMAP_PATTERNS_DEFAULT),
  // Filtri po domeni: za navedene domene uzimamo SAMO URL-ove koji sadrže neki od
  // podnizova. Npr. dzobz.hr (županijski Dom zdravlja) → samo valpovačke ambulante.
  // Naslovnica (putanja "/") filtrirane domene UVIJEK prolazi — na dzobz.hr nosi dežurstva.
  hostIncludeFilters: {
    'dzobz.hr': ['valpovo'],
    'www.dzobz.hr': ['valpovo'],
    'ljekarne-srce.hr': ['valpovo'],
    'www.ljekarne-srce.hr': ['valpovo'],
  } as Record<string, string[]>,
  maxChunkTokens: int('MAX_CHUNK_TOKENS', 300),
  chunkOverlapTokens: int('CHUNK_OVERLAP', 50),
  // Pauza između dohvata. Dohvat je sekvencijalan i izmiješan po raznim domenama,
  // pa je po-domeni stopa niska; 500 ms omogućuje da dnevni prolaz pokrije više
  // stranica unutar vremenskog okvira (potpunije dnevno osvježavanje svih izvora).
  crawlDelayMs: int('CRAWL_DELAY_MS', 500),
  ingestMaxUrls: int('INGEST_MAX_URLS', 2100),
  // WordPress sjedišta čiji REST API (/wp-json/wp/v2/media) daje popis NEDAVNO
  // učitanih PDF-ova. Tako nove PDF-ove (natječaji, glasnici, plakati) nalazimo i kad
  // se objava koja ih sadrži dugo ne dohvati ponovno (spora rotacija velikog korpusa).
  wpMediaHosts: list('WP_MEDIA_HOSTS', [
    'valpovo.hr', 'tz.valpovo.hr', 'ustanova.valpovo.hr',
    'www.urbanizam-valpovo.hr', 'oskatancic.hr', 'crvenikrizvalpovo.hr',
  ]),
  // Koliko dana unatrag tražimo nove PDF-ove preko WordPress API-ja.
  wpMediaDays: int('WP_MEDIA_DAYS', 90),
  // INGEST_FORCE=1 preskače provjeru svježine (obradi SVE stranice ovaj prolaz) —
  // korisno za jednokratno otkrivanje svih PDF poveznica bez čekanja da stranice "ostare".
  ingestForce: process.env.INGEST_FORCE === '1',
  // Najstarija godina koju ingestiramo za OTKRIVENE PDF/slika poveznice: dokumenti
  // čija je najveća godina u URL-u manja od ove smatraju se arhivom i preskaču se
  // (npr. plan nabave 2018, raspored odvoza 2015). URL-ovi bez godine se zadržavaju.
  archiveMinYear: int('INGEST_MIN_YEAR', 2025),
  // Izuzeci od filtra starih arhiva: PDF/URL-ovi koji sadrže neki od podniza UVIJEK
  // se ingestiraju bez obzira na godinu (Službeni glasnici vrijede i kad su stariji).
  archiveExemptPatterns: list('ARCHIVE_EXEMPT_PATTERNS', ['glasnik']),
  // Zaštita PDF-koraka: timeout za pdf-parse (CPU parsiranje nema vlastiti timeout
  // pa pokvaren/golem PDF može zaglaviti cijeli ingest) i gornja granica veličine.
  pdfParseTimeoutMs: int('PDF_PARSE_TIMEOUT_MS', 20_000),
  maxPdfBytes: int('MAX_PDF_BYTES', 25 * 1024 * 1024),
  // OCR fallback za skenirane (slikovne) PDF-ove bez tekstualnog sloja: pdf-parse
  // iz njih ne izvuče tekst, pa isti PDF šaljemo Claudeu (document blok) koji
  // interno radi OCR. Okida se samo kad pdf-parse vrati < ocrMinTextLen znakova,
  // i to uz stroge granice (broj stranica i veličina) radi kontrole troška.
  ocrEnabled: process.env.OCR_ENABLED !== '0',
  ocrModel: process.env.OCR_MODEL || 'claude-sonnet-4-6',
  ocrMinTextLen: int('OCR_MIN_TEXT_LEN', 80),
  ocrMaxPages: int('OCR_MAX_PAGES', 10),
  ocrMaxBytes: int('OCR_MAX_BYTES', 10 * 1024 * 1024),
  ocrMaxTokens: int('OCR_MAX_TOKENS', 4096),
  // Dulji skenirani PDF-ovi (npr. nacrt pravilnika od 12 str.): OCR do ovoliko stranica
  // kad u prolazu ima dovoljno vremena (vidi pipeline), uz veći limit izlaznih tokena.
  ocrMaxPagesLong: int('OCR_MAX_PAGES_LONG', 25),
  ocrMaxTokensLong: int('OCR_MAX_TOKENS_LONG', 16000),
  // OCR za SAMOSTALNE SLIKE (plakati/banneri, npr. datum Ljeta valpovačkog na
  // naslovnici). Otkrivaju se na HTML stranicama (extractImageLinks) i šalju
  // Claude visionu. Strogo ograničeno radi troška: filtar logotipa/ikona,
  // granica veličine, broj po stranici i UKUPNI proračun po pokretanju.
  ocrImagesEnabled: process.env.OCR_IMAGES !== '0',
  ocrImageMaxBytes: int('OCR_IMAGE_MAX_BYTES', 5 * 1024 * 1024),
  ocrImageMinDimension: int('OCR_IMAGE_MIN_DIM', 350), // min. width/height atribut (kad postoji)
  ocrImageMaxPerPage: int('OCR_IMAGE_MAX_PER_PAGE', 4),
  ocrImageMaxTotal: int('OCR_IMAGE_MAX_TOTAL', 60), // gornja granica novih slika po pokretanju

  lang: process.env.LANG_HR || process.env.LANG || 'hr',
};

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Nedostaje obavezna ENV varijabla: ${name}`);
  return v;
}
