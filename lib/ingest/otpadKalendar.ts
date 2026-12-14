/**
 * Kalendar odvoza reciklabilnog otpada — Urbanizam d.o.o.
 *
 * Urbanizam objavljuje raspored (npr. „RASPORED-ODVOZA-od-sijecnja-do-lipnja-2027-WEB.pdf”)
 * kao kalendar u kojem su dani odvoza plastike, metala, papira, tetrapaka i stakla označeni
 * samo BOJOM ćelije (ili kružićem). Tekst PDF-a te oznake ne sadrži, pa Marica iz običnog
 * uvoza zna zone i ulice, ali ne i datume.
 *
 * Zato svaki NOVI raspored (novi URL PDF-a, otprilike dvaput godišnje) jednom pošaljemo
 * Claudeu kao PDF dokument: model „pogleda” kalendar i vrati datume po zonama kao JSON, a mi
 * iz toga složimo čitljiv tekst i spremimo ga kao zaseban dokument `<pdf>#kalendar`.
 * Već obrađen PDF se ne šalje ponovno (nema troška u dnevnom prolazu).
 */
import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'crypto';
import { chunkText } from '../chunking';
import { config } from '../config';
import { embedTexts, l2norm } from '../embeddings';
import { supabaseAdmin } from '../supabase';
import { CRAWLER_USER_AGENT } from './robots';

const MODEL = process.env.OTPAD_KALENDAR_MODEL || 'claude-opus-5-5';

const VRSTE = {
  plastika: 'ambalažna plastika (žuta)',
  metal: 'metalna ambalaža (siva)',
  papir: 'papir (plava)',
  tetrapak: 'tetrapak (ružičasta)',
  staklo: 'ambalažno staklo (kružić)',
} as const;
type Vrsta = keyof typeof VRSTE;

interface Zona {
  zona: string; // npr. "ZONA I: Grad Valpovo"
  ulice: string; // ulice i naselja ispod kalendara, kako pišu
  mijesani: string; // dan odvoza miješanog otpada, npr. "ponedjeljak"
  biootpad: string; // dan odvoza biorazgradivog otpada
  datumi: Record<Vrsta, string[]>; // ISO datumi YYYY-MM-DD
}
interface Kalendar {
  razdoblje: string; // npr. "siječanj – lipanj 2027."
  zone: Zona[];
}

const PROMPT = `Ovo je raspored odvoza otpada tvrtke Urbanizam d.o.o. (Valpovo). Svaka stranica je jedna zona: kalendar mjeseci, legenda i popis ulica/naselja ispod.

Oznake u kalendaru:
- žuta ćelija = ambalažna plastika
- siva ćelija = metalna ambalaža
- plava ćelija = papir
- ružičasta ćelija = tetrapak
- kružić oko broja = ambalažno staklo
Ćelija može biti dijagonalno podijeljena na dvije boje (npr. ružičasto/plavo = tetrapak I papir istog dana; žuto/sivo = plastika I metal). Tada dan upiši pod OBJE vrste. Kružić može biti na ćeliji koja je i obojena.
Smeđe/zelene ćelije u stupcu dana miješanog/biootpada NE upisuj — to je tjedni odvoz naveden u legendi.
Sivi brojevi izvan mjeseca (dani prethodnog/sljedećeg mjeseca) se NE računaju.

Pažljivo pregledaj svaku ćeliju svakog mjeseca na svakoj stranici. Vrati ISKLJUČIVO JSON bez ikakvog drugog teksta, u obliku:
{"razdoblje":"siječanj – lipanj 2027.","zone":[{"zona":"ZONA I: Grad Valpovo","ulice":"<popis ulica i prigradskih naselja točno kako piše>","mijesani":"ponedjeljak","biootpad":"ponedjeljak","datumi":{"plastika":["2027-01-22"],"metal":[],"papir":[],"tetrapak":[],"staklo":[]}}]}`;

const MJESECI = ['siječanj', 'veljača', 'ožujak', 'travanj', 'svibanj', 'lipanj', 'srpanj', 'kolovoz', 'rujan', 'listopad', 'studeni', 'prosinac'];

function hrDatum(iso: string): string {
  const [g, m, d] = iso.split('-').map(Number);
  return `${d}. ${m}. ${g}.`;
}

/** Pretvara JSON u tekst za pretragu: po zoni sažetak + red po mjesecu. */
export function kalendarTekst(k: Kalendar, pdfUrl: string): string {
  const out: string[] = [
    `Kalendar odvoza reciklabilnog otpada (Urbanizam d.o.o.) za razdoblje ${k.razdoblje}, po zonama.`,
    `Datumi su očitani iz obojenog kalendara u PDF rasporedu: ${pdfUrl}`,
    '',
  ];
  for (const z of k.zone) {
    out.push(`${z.zona}`, `Ulice i naselja: ${z.ulice}`);
    out.push(`Miješani komunalni otpad: svaki ${z.mijesani}. Biorazgradivi otpad: svaki ${z.biootpad}.`);
    for (const v of Object.keys(VRSTE) as Vrsta[]) {
      const d = z.datumi[v] ?? [];
      if (d.length) out.push(`${z.zona} — ${VRSTE[v]}: ${d.map(hrDatum).join(', ')}`);
    }
    // Red po mjesecu — da pitanje „kada je papir u ožujku” nađe točan isječak.
    const poMj = new Map<string, string[]>();
    for (const v of Object.keys(VRSTE) as Vrsta[]) {
      for (const iso of z.datumi[v] ?? []) {
        const [g, m] = iso.split('-').map(Number);
        const kljuc = `${MJESECI[m - 1]} ${g}.`;
        poMj.set(kljuc, [...(poMj.get(kljuc) ?? []), `${VRSTE[v].replace(/ \(.*\)/, '')} ${hrDatum(iso)}`]);
      }
    }
    for (const [mj, stavke] of poMj) out.push(`${z.zona}, ${mj}: ${stavke.join('; ')}`);
    out.push('');
  }
  return out.join('\n').trim();
}

/** Odbaci neispravne datume i one izvan razdoblja koje kalendar pokriva. */
function provjeri(k: Kalendar): Kalendar {
  if (!Array.isArray(k?.zone) || k.zone.length === 0) throw new Error('kalendar bez zona');
  for (const z of k.zone) {
    for (const v of Object.keys(VRSTE) as Vrsta[]) {
      const d = Array.isArray(z.datumi?.[v]) ? z.datumi[v] : [];
      z.datumi = { ...z.datumi, [v]: [...new Set(d.filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x) && !isNaN(Date.parse(x))))].sort() };
    }
  }
  return k;
}

async function procitaj(pdf: Buffer): Promise<Kalendar> {
  const anthropic = new Anthropic();
  const msg = await anthropic.messages
    .stream({
      model: MODEL,
      max_tokens: 32000,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf.toString('base64') } },
            { type: 'text', text: PROMPT },
          ],
        },
      ],
    })
    .finalMessage();
  if ((msg.stop_reason as string) !== 'end_turn') throw new Error(`model je stao: ${msg.stop_reason}`);
  const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  console.log(`[otpad-kalendar] ${MODEL}: ulaz ${msg.usage.input_tokens}, izlaz ${msg.usage.output_tokens} tokena`);
  return provjeri(JSON.parse(json) as Kalendar);
}

/**
 * Za svaki aktualni raspored odvoza za Valpovo (bez Općine Koška) koji još nema
 * dokument `#kalendar`, očitaj kalendar i spremi ga. Vraća broj novih kalendara.
 */
export async function syncOtpadKalendar(urls: string[], log: (m: string) => void = console.log): Promise<number> {
  const sb = supabaseAdmin();
  const rasporedi = urls.filter((u) => /\.pdf$/i.test(u) && /raspored-odvoza/i.test(u) && !/koska/i.test(u));
  let novih = 0;
  for (const pdfUrl of rasporedi) {
    const url = `${pdfUrl}#kalendar`;
    const { data: postoji } = await sb.from('dokumenti').select('url').eq('url', url).maybeSingle();
    if (postoji) {
      await sb.rpc('touch_document', { p_url: url });
      continue;
    }
    try {
      const res = await fetch(pdfUrl, { headers: { 'User-Agent': CRAWLER_USER_AGENT }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const k = await procitaj(Buffer.from(await res.arrayBuffer()));
      const text = kalendarTekst(k, pdfUrl);
      const title = `Kalendar odvoza reciklabilnog otpada po zonama — ${k.razdoblje}`;
      const chunks = chunkText(text);
      const vectors = await embedTexts(chunks.map((c) => `${title}\n\n${c.text}`));
      const { error } = await sb.rpc('upsert_document_with_chunks', {
        p_doc: {
          url,
          title,
          source: 'urbanizam-valpovo.hr',
          lang: config.lang,
          municipality: 'Valpovo',
          content_text: text,
          content_hash: createHash('sha256').update(text).digest('hex'),
          published_at: new Date().toISOString().slice(0, 10),
        },
        p_chunks: chunks.map((c, i) => ({
          chunk_index: c.chunk_index,
          text: c.text,
          tokens_est: c.tokens_est,
          embedding: vectors[i],
          norm: l2norm(vectors[i]),
        })),
      });
      if (error) throw new Error(error.message);
      log(`[otpad-kalendar] spremljeno: ${title} (${k.zone.length} zona, ${chunks.length} isječaka)`);
      novih++;
    } catch (e) {
      log(`[otpad-kalendar] ${pdfUrl}: ${(e as Error).message}`);
    }
  }
  return novih;
}
