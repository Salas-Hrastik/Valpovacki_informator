/**
 * Vodovod-Osijek d.o.o. — Podružnica Valpovo (bivši Dvorac d.o.o.): javna vodoopskrba i
 * odvodnja za Valpovo. Sjedište vodovod.com je Nuxt aplikacija: tekst stranica nije u HTML-u
 * nego u ugrađenom __NUXT__ objektu, pa ga izvlačimo iz tekstualnih literala i uklanjamo
 * zajednički sadržaj svih stranica (izbornik, podnožje, istaknute novosti).
 *
 * Dva prolaza (app/api/ingest/route.ts):
 *  - mjesečno (?scope=vodovod, nakon plina i struje): stalne stranice za korisnike
 *    (Podružnica Valpovo, česta pitanja, obračun i naplata, vodoopskrba, odvodnja, kontakti)
 *    + aktualni cjenik za Grad Valpovo (PDF).
 *  - svaka 2 sata (uz valpovstina.info): obavijesti o radovima i prekidima vode u Valpovu;
 *    obavijesti koje su nestale s popisa objava brišu se iz baze.
 */
import { createHash } from 'crypto';
import { chunkText } from '../chunking';
import { config } from '../config';
import { embedTexts, l2norm } from '../embeddings';
import { supabaseAdmin } from '../supabase';
import { extractFromPdf } from './extract';
import { CRAWLER_USER_AGENT } from './robots';

const BASE = 'https://vodovod.com/';
export const VODOVOD_CJENIK_URL = `${BASE}cjenik#grad-valpovo`;

/** Stalne stranice: slug → naslov. */
const STRANICE: Record<string, string> = {
  'podruznica-valpovo': 'Vodovod-Osijek — Podružnica Valpovo: kontakti, prijava kvara, radno vrijeme',
  'cesto-postavljena-pitanja': 'Vodovod-Osijek — česta pitanja korisnika',
  'obracun-i-naplata-vodnih-usluga': 'Vodovod-Osijek — obračun i naplata vodnih usluga, očitanje vodomjera',
  vodoopskrba: 'Vodovod-Osijek — vodoopskrba (priključak, kvaliteta vode)',
  odvodnja: 'Vodovod-Osijek — odvodnja i pročišćavanje (priključak na kanalizaciju)',
  kontakt: 'Vodovod-Osijek — kontakti i podružnice',
};
/** Referentna stranica za uklanjanje zajedničkog sadržaja (izbornik, podnožje…). */
const REFERENTNA = 'info-za-potrosace';

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { 'User-Agent': CRAWLER_USER_AGENT }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

const decodeHtml = (s: string) =>
  s
    .replace(/<\/(p|li|h\d|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&[a-z]+;/g, ' ');

/** Tekstualni literali iz __NUXT__ objekta stranice, redom i bez ponavljanja. */
export function nuxtTexts(html: string): string[] {
  const i = html.indexOf('return {layout');
  if (i < 0) return [];
  const out: string[] = [];
  for (const m of html.slice(i).matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
    let v: string;
    try {
      v = JSON.parse(`"${m[1]}"`);
    } catch {
      continue;
    }
    v = decodeHtml(v).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
    if (v.length < 15 || !v.includes(' ') || /^https?:/.test(v) || /\.(jpe?g|png|svg|webp|avif|xlsx?)\b/i.test(v)) continue;
    if (/^\d{4}-\d\d-\d\d \d\d:\d\d/.test(v)) continue;
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * Datoteke (naziv → poveznica) iz __NUXT__ objekta. Nuxt vrijednosti često izdvaja u argumente
 * funkcije ("(function(a,b,…){…}(\"…\",…))"), pa varijable razrješavamo prema argumentima.
 */
export function nuxtFiles(html: string): { title: string; url: string }[] {
  const start = html.indexOf('window.__NUXT__=(function(');
  if (start < 0) return [];
  const p0 = start + 'window.__NUXT__=(function('.length;
  const p1 = html.indexOf('){', p0);
  const end = html.indexOf('));</script>', p1);
  const k = html.lastIndexOf('}(', end);
  if (p1 < 0 || end < 0 || k < p1) return [];
  const params = html.slice(p0, p1).split(',');
  const args: string[] = [];
  let cur = '';
  let inStr = false;
  let esc = false;
  let depth = 0;
  for (const ch of html.slice(k + 2, end)) {
    if (inStr) {
      cur += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) {
      args.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  args.push(cur);
  const vars = new Map(params.map((p, i) => [p, args[i] ?? '']));
  const val = (tok: string): string => {
    const raw = tok.startsWith('"') ? tok : vars.get(tok) ?? '';
    if (!raw.startsWith('"')) return '';
    try {
      return JSON.parse(raw) as string;
    } catch {
      return '';
    }
  };
  const body = html.slice(p1 + 2, k);
  const out: { title: string; url: string }[] = [];
  const tok = '("(?:[^"\\\\]|\\\\.)*"|[A-Za-z_$][\\w$]*)';
  for (const m of body.matchAll(new RegExp(`title:${tok},description:[^,]+,path:${tok}`, 'g'))) {
    const title = val(m[1]);
    const url = val(m[2]);
    if (title && /^https?:\/\//.test(url)) out.push({ title, url });
  }
  return out;
}

export async function store(url: string, title: string, text: string, publishedAt = ''): Promise<boolean> {
  const sb = supabaseAdmin();
  const hash = createHash('sha256').update(text).digest('hex');
  const { data: old } = await sb.from('dokumenti').select('content_hash').eq('url', url).maybeSingle();
  if (old?.content_hash === hash) {
    await sb.rpc('touch_document', { p_url: url });
    return false;
  }
  const chunks = chunkText(text);
  const vectors = await embedTexts(chunks.map((c) => `${title}\n\n${c.text}`));
  const { error } = await sb.rpc('upsert_document_with_chunks', {
    p_doc: {
      url,
      title,
      source: new URL(url).hostname,
      lang: config.lang,
      municipality: 'Valpovo',
      content_text: text,
      content_hash: hash,
      published_at: publishedAt,
    },
    p_chunks: chunks.map((c, i) => ({
      chunk_index: c.chunk_index,
      text: c.text,
      tokens_est: c.tokens_est,
      embedding: vectors[i],
      norm: l2norm(vectors[i]),
    })),
  });
  if (error) throw new Error(`${url}: ${error.message}`);
  return true;
}

/** Mjesečno: stalne stranice + cjenik za Grad Valpovo. */
export async function syncVodovodStranice(log: (m: string) => void = console.log) {
  const zajednicko = new Set(nuxtTexts(await (await get(`${BASE}${REFERENTNA}`)).text()));
  let promijenjeno = 0;
  const greske: string[] = [];
  let cjenikHtml = '';
  for (const [slug, title] of Object.entries(STRANICE)) {
    try {
      const html = await (await get(`${BASE}${slug}`)).text();
      const dijelovi = nuxtTexts(html).filter((t) => !zajednicko.has(t));
      if (dijelovi.join(' ').length < 200) throw new Error('premalo teksta (promijenjena stranica?)');
      if (await store(`${BASE}${slug}`, title, dijelovi.join('\n'))) promijenjeno++;
    } catch (e) {
      greske.push(`${slug}: ${e instanceof Error ? e.message : e}`);
    }
  }
  // Cjenik: na stranici /cjenik iza naziva PDF-a slijedi njegova poveznica.
  try {
    cjenikHtml = await (await get(`${BASE}cjenik`)).text();
    const kandidati = nuxtFiles(cjenikHtml)
      .map((f) => ({ f, m: f.title.match(/^(Cjenik vodnih usluga.*Valpov.*?)\s*\((\d{1,2})\.(\d{1,2})\.(\d{4})\.?\)/) }))
      .filter((x) => x.m)
      .map(({ f, m }) => ({ naziv: `${m![1]} (${m![2]}.${m![3]}.${m![4]}.)`, od: `${m![4]}-${m![3].padStart(2, '0')}-${m![2].padStart(2, '0')}`, url: f.url }))
      .sort((a, b) => b.od.localeCompare(a.od));
    const c = kandidati[0];
    if (!c) throw new Error('cjenik za Valpovo nije pronađen');
    // Isti PDF kao prošli put → bez ponovnog preuzimanja i OCR-a (skenirani cjenik).
    const { data: stari } = await supabaseAdmin().from('dokumenti').select('content_text').eq('url', VODOVOD_CJENIK_URL).maybeSingle();
    if (stari?.content_text?.includes(c.url)) {
      await supabaseAdmin().rpc('touch_document', { p_url: VODOVOD_CJENIK_URL });
      log(`[vodovod] Cjenik nepromijenjen: ${c.naziv}`);
      return { stranica: Object.keys(STRANICE).length + 1, promijenjeno, greske };
    }
    const pdf = Buffer.from(await (await get(c.url)).arrayBuffer());
    const extracted = await extractFromPdf(pdf, c.url);
    const text =
      `${c.naziv} — vrijedi od ${c.od.split('-').reverse().join('.')}.\n` +
      `Svi iznosi u cjeniku su u EURIMA (€): varijabilni dio cijene po m³ potrošene vode, fiksni dio mjesečno po korisniku (s PDV-om, kako je navedeno u stupcima).\n` +
      `Izvor: ${BASE}cjenik (preuzimanje PDF-a: ${c.url})\n\n${extracted.text}`;
    if (await store(VODOVOD_CJENIK_URL, `Vodovod-Osijek — ${c.naziv}`, text, c.od)) promijenjeno++;
  } catch (e) {
    greske.push(`cjenik: ${e instanceof Error ? e.message : e}`);
  }
  log(`[vodovod] Stranice: ${Object.keys(STRANICE).length + 1}, promijenjeno ${promijenjeno}, greške ${greske.length}`);
  return { stranica: Object.keys(STRANICE).length + 1, promijenjeno, greske };
}

const todayZagreb = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zagreb' }).format(new Date());

/** Svaka 2 sata: obavijesti o radovima / prekidima vode u Valpovu (nestale i prošle se brišu). */
export async function syncVodovodObavijesti(log: (m: string) => void = console.log) {
  const html = await (await get(`${BASE}objave`)).text();
  const slugovi = [...new Set([...html.matchAll(/href="\/([a-z0-9-]*obavijest[a-z0-9-]*)"/g)].map((m) => m[1]))];
  const aktualne: string[] = [];
  let promijenjeno = 0;
  for (const slug of slugovi) {
    const url = `${BASE}${slug}`;
    const tekstovi = nuxtTexts(await (await get(url)).text());
    // Obavijest = prvi literal koji počinje obraćanjem; ostalo su istaknute druge objave.
    const tijelo = tekstovi.find((t) => /^Poštovan/i.test(t)) ?? '';
    if (!/valpov/i.test(slug) && !/valpov/i.test(tijelo)) continue;
    const datum = tijelo.match(/(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/);
    const iso = datum ? `${datum[3]}-${datum[2].padStart(2, '0')}-${datum[1].padStart(2, '0')}` : '';
    if (iso && iso < todayZagreb()) continue; // prošla obavijest — briše se niže
    aktualne.push(url);
    if (await store(url, 'Vodovod-Osijek, Podružnica Valpovo — obavijest o radovima / prekidu vodoopskrbe', tijelo, iso)) promijenjeno++;
  }
  // Brišemo obavijesti koje više nisu objavljene.
  const sb = supabaseAdmin();
  const { data: stare } = await sb.from('dokumenti').select('id, url').like('url', `${BASE}%obavijest%`);
  const zaBrisanje = (stare ?? []).filter((d) => !aktualne.includes(d.url));
  if (zaBrisanje.length) await sb.from('dokumenti').delete().in('id', zaBrisanje.map((d) => d.id));
  log(`[vodovod] Obavijesti za Valpovo: ${aktualne.length} (promijenjeno ${promijenjeno}, obrisano ${zaBrisanje.length})`);
  return { aktualnih: aktualne.length, promijenjeno, obrisano: zaBrisanje.length };
}
