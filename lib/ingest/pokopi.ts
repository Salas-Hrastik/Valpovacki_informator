/**
 * Raspored pokopa (Urbanizam d.o.o., upravitelj gradskog groblja) → jedan dokument.
 *
 * Stranica https://www.urbanizam-valpovo.hr/raspored-sahrana-2/ javno objavljuje
 * ispraćaje (ime, dob, dan, sat, groblje), ali i cijelu arhivu unatrag (~100 000 znakova).
 * Zadržavamo samo AKTUALNE ispraćaje: od POKOPI_PROSLO dana unatrag do POKOPI_BUDUCE
 * dana unaprijed — za pitanja "kada je sprovod…", bez trajnog čuvanja starih imena.
 * Redoviti crawler ovu stranicu preskače (config.ts), a osvježava se svaka 2 sata
 * zajedno s valpovstina.info (/api/ingest?scope=valpovstina).
 */
import { createHash } from 'crypto';
import { chunkText } from '../chunking';
import { config } from '../config';
import { embedTexts, l2norm } from '../embeddings';
import { supabaseAdmin } from '../supabase';
import { CRAWLER_USER_AGENT } from './robots';

export const POKOPI_URL = 'https://www.urbanizam-valpovo.hr/raspored-sahrana-2/';
const POKOPI_PROSLO = 7;
const POKOPI_BUDUCE = 14;

export interface Pokop {
  tekst: string;
  datum: string; // ISO
}

const htmlToText = (html: string) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h\d|tr|br)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/[ \t]+/g, ' ');

/** Ispraćaji s datumom ("…, ispraćaj u petak 11.12.2026. godine u 13:00 sati na groblju u …"). */
export function parsePokopi(html: string): Pokop[] {
  const out: Pokop[] = [];
  for (const line of htmlToText(html).split(/\n+/)) {
    const t = line.trim();
    if (!/ispraćaj|ispracaj|pokop|sahran/i.test(t)) continue;
    const m = t.match(/(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/);
    if (!m) continue;
    const datum = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    out.push({ tekst: t.replace(/\s+/g, ' '), datum });
  }
  return out;
}

function todayZagreb(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zagreb' }).format(new Date());
}

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export async function syncPokopi(log: (m: string) => void = console.log): Promise<{ aktualnih: number; promijenjeno: boolean }> {
  const res = await fetch(POKOPI_URL, {
    headers: { 'User-Agent': CRAWLER_USER_AGENT },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`raspored pokopa HTTP ${res.status}`);
  const svi = parsePokopi(await res.text());
  if (svi.length === 0) throw new Error('raspored pokopa: nijedan ispraćaj nije prepoznat (promijenjena stranica?)');

  const danas = todayZagreb();
  const od = addDays(danas, -POKOPI_PROSLO);
  const doDat = addDays(danas, POKOPI_BUDUCE);
  const aktualni = svi.filter((p) => p.datum >= od && p.datum <= doDat).sort((a, b) => a.datum.localeCompare(b.datum));
  const [g, mj, d] = danas.split('-');

  const text =
    `Raspored pokopa (ispraćaja) na grobljima Grada Valpova — objavljuje Urbanizam d.o.o., upravitelj groblja.\n` +
    `Stanje na dan ${+d}.${+mj}.${g}.; prikazani su ispraćaji od ${POKOPI_PROSLO} dana unatrag do ${POKOPI_BUDUCE} dana unaprijed.\n\n` +
    (aktualni.length
      ? aktualni.map((p) => `- ${p.tekst}`).join('\n')
      : 'U tom razdoblju nema objavljenih ispraćaja.') +
    `\n\nPogrebne usluge: Urbanizam d.o.o. Valpovo. Cjeloviti raspored: ${POKOPI_URL}`;

  const sb = supabaseAdmin();
  const hash = createHash('sha256').update(text).digest('hex');
  const { data: old } = await sb.from('dokumenti').select('content_hash').eq('url', POKOPI_URL).maybeSingle();
  if (old?.content_hash === hash) {
    await sb.rpc('touch_document', { p_url: POKOPI_URL });
    log(`[pokopi] Nepromijenjeno — aktualnih ispraćaja: ${aktualni.length}`);
    return { aktualnih: aktualni.length, promijenjeno: false };
  }
  const title = 'Raspored pokopa — Urbanizam d.o.o. Valpovo';
  const chunks = chunkText(text);
  const vectors = await embedTexts(chunks.map((c) => `${title}\n\n${c.text}`));
  const { error } = await sb.rpc('upsert_document_with_chunks', {
    p_doc: {
      url: POKOPI_URL,
      title,
      source: new URL(POKOPI_URL).hostname,
      lang: config.lang,
      municipality: 'Valpovo',
      content_text: text,
      content_hash: hash,
      published_at: danas,
    },
    p_chunks: chunks.map((c, i) => ({
      chunk_index: c.chunk_index,
      text: c.text,
      tokens_est: c.tokens_est,
      embedding: vectors[i],
      norm: l2norm(vectors[i]),
    })),
  });
  if (error) throw new Error(`${POKOPI_URL}: ${error.message}`);
  log(`[pokopi] Ažurirano — aktualnih ispraćaja: ${aktualni.length}`);
  return { aktualnih: aktualni.length, promijenjeno: true };
}
