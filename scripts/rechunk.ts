/**
 * Ponovno dijeljenje i ugradnja dokumenata pogođenih greškom u chunking.ts
 * (raniji splitBySentences tiho je odbacivao tekst bez ". " — tablice, popisi u PDF-ovima).
 * Radi iz spremljenog content_text-a (bez ponovnog preuzimanja s weba); dokument
 * zadržava URL, naslov, datum, hash i otisak datoteke.
 *   npx tsx scripts/rechunk.ts            → pregled (ništa ne mijenja)
 *   npx tsx scripts/rechunk.ts --apply    → stvarna obrada
 *   npx tsx scripts/rechunk.ts --apply --urls popis.txt  → samo URL-ovi iz datoteke
 *     (ponavljanje neuspjelih; za velike dokumente manje serije: STORE_BATCH=15 STORE_BATCH_CHARS=10000)
 */
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

const envFile = resolve(process.cwd(), '.env.local');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

/** Koliko bi znakova stari splitter izgubio (isti regex kao prije ispravka). */
function oldLoss(text: string, maxChars: number): number {
  let lost = 0;
  for (const p of text.split(/\n\s*\n/)) {
    if (p.length <= maxChars) continue;
    const kept = (p.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [p]).join('').length;
    lost += p.length - kept;
  }
  return lost;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const { supabaseAdmin } = await import('../lib/supabase');
  const { chunkText, normalizeText } = await import('../lib/chunking');
  const { embedTexts, l2norm } = await import('../lib/embeddings');
  const { storeDocument } = await import('../lib/ingest/pipeline');
  const { config } = await import('../lib/config');
  const sb = supabaseAdmin();
  const maxChars = config.maxChunkTokens * 4;

  const targets: { url: string; lost: number }[] = [];
  const urlsArg = process.argv.indexOf('--urls');
  if (urlsArg > 0) {
    for (const u of readFileSync(process.argv[urlsArg + 1], 'utf8').split('\n').map((x) => x.trim()).filter(Boolean)) targets.push({ url: u, lost: 0 });
  }
  for (let from = 0; urlsArg < 0; from += 250) {
    const { data, error } = await sb.from('dokumenti').select('url,content_text').range(from, from + 249);
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    for (const d of data) {
      const lost = oldLoss(normalizeText(d.content_text || ''), maxChars);
      // HEP-Plin se uvozi već s ispravljenim dijeljenjem (lib/ingest/hepPlin.ts)
      if (lost > 300 && !/\/\/(www\.)?hep\.hr\//.test(d.url)) targets.push({ url: d.url, lost });
    }
    if (data.length < 250) break;
  }
  const total = targets.reduce((n, t) => n + t.lost, 0);
  console.log(`[rechunk] Pogođeno dokumenata: ${targets.length}, izgubljenih znakova: ${total}`);
  if (!apply) return;

  let ok = 0;
  for (const [i, t] of targets.entries()) {
    try {
      const { data: d, error } = await sb
        .from('dokumenti')
        .select('url,title,source,lang,municipality,content_text,content_hash,content_raw,published_at')
        .eq('url', t.url)
        .single();
      if (error || !d) throw new Error(error?.message ?? 'nema dokumenta');
      const chunks = chunkText(d.content_text);
      const vectors = await embedTexts(chunks.map((c) => `${d.title}\n\n${c.text}`));
      // Stare isječke brišemo u malim serijama: RPC ih inače briše odjednom
      // (kaskadno s HNSW vektorima) i kod velikih dokumenata pada na statement timeout.
      const { data: docRow } = await sb.from('dokumenti').select('id').eq('url', t.url).single();
      if (docRow) {
        for (;;) {
          const { data: old, error: e0 } = await sb.from('dijelovi').select('id').eq('document_id', docRow.id).limit(20);
          if (e0) throw new Error(e0.message);
          if (!old?.length) break;
          const { error: e1 } = await sb.from('dijelovi').delete().in('id', old.map((r) => r.id));
          if (e1) throw new Error(e1.message);
        }
      }
      await storeDocument(
        sb,
        {
          url: d.url,
          title: d.title,
          source: d.source,
          lang: d.lang ?? config.lang,
          municipality: d.municipality ?? 'Valpovo',
          content_text: d.content_text,
          content_hash: String(d.content_hash).replace(/^partial:/, ''),
          published_at: d.published_at ?? '',
          ...(d.content_raw ? { content_raw: d.content_raw } : {}),
        },
        chunks.map((c, k) => ({ chunk_index: c.chunk_index, text: c.text, tokens_est: c.tokens_est, embedding: vectors[k], norm: l2norm(vectors[k]) })),
      );
      ok++;
      if (i % 25 === 0) console.log(`[rechunk] ${i + 1}/${targets.length} … ${t.url.slice(0, 90)} (${chunks.length} isječaka)`);
    } catch (e) {
      console.error(`[rechunk] GREŠKA ${t.url}:`, e instanceof Error ? e.message : e);
    }
  }
  console.log(`[rechunk] Gotovo — obrađeno ${ok}/${targets.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
