/**
 * Administratorski API za analitiku pitanja (stranica /admin).
 *
 * Zaštita (pristup samo vlasniku):
 *   - prijava lozinkom iz varijable okoline ADMIN_LOZINKA (postavlja je vlasnik u Vercelu)
 *   - nakon prijave sesijski kolačić HttpOnly + Secure + SameSite=Strict, vrijedi 8 sati;
 *     ključ potpisa izveden je iz lozinke, pa promjena lozinke odmah poništava sve sesije
 *   - nakon 5 pogrešnih pokušaja s iste mreže u 15 minuta prijava se blokira
 *
 *   POST ?akcija=prijava {lozinka}  |  POST ?akcija=odjava
 *   GET  ?akcija=pregled&od=GGGG-MM-DD&do=GGGG-MM-DD
 *   GET  ?akcija=pitanja&od&do&q&tema&ishod&korisnik&stranica=1
 *   GET  ?akcija=csv&...            CSV (Excel, UTF-8 s BOM-om)
 *   POST ?akcija=ai {od, do}         AI analiza (troši Anthropic kredit)
 */
import crypto from 'crypto';
import Anthropic from '@anthropic-ai/sdk';
import { supabaseAdmin } from '@/lib/supabase';
import { domenaIz, ishodIz, jezikIz, temaIz, TESTNI_KORISNICI } from '@/lib/analitika';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const TZ = 'Europe/Zagreb';
const SESIJA_H = 8;
const KOLACIC = 'va_admin';

// ---------------------------------------------------------------- prijava ---

const sha = (s: string) => crypto.createHash('sha256').update(s).digest();
const kljucSesije = () => sha('valpovo-admin-sesija|' + (process.env.ADMIN_LOZINKA || ''));
const potpis = (exp: string) => crypto.createHmac('sha256', kljucSesije()).update(exp).digest('base64url');

function kolacic(req: Request, ime: string): string {
  const m = (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(ime + '='));
  return m ? decodeURIComponent(m.slice(ime.length + 1)) : '';
}
function imaSesiju(req: Request): boolean {
  const [exp, sig] = kolacic(req, KOLACIC).split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const ok = Buffer.from(potpis(exp));
  const dan = Buffer.from(sig);
  return ok.length === dan.length && crypto.timingSafeEqual(ok, dan);
}
const tocnaLozinka = (l: string) => crypto.timingSafeEqual(sha(l), sha(process.env.ADMIN_LOZINKA || ''));
const ipSazetak = (req: Request) =>
  crypto
    .createHash('sha256')
    .update('va-ip|' + (req.headers.get('x-forwarded-for') || '').split(',')[0].trim())
    .digest('hex')
    .slice(0, 32);

// Rezerva ako tablica admin_pokusaji još ne postoji (migracija nije pokrenuta)
const pokusajiMem = new Map<string, number[]>();

async function brojPokusaja(ip: string): Promise<number> {
  const sb = supabaseAdmin();
  const od = new Date(Date.now() - 15 * 60_000).toISOString();
  const { count, error } = await sb
    .from('admin_pokusaji')
    .select('ip', { count: 'exact', head: true })
    .eq('ip', ip)
    .gte('vrijeme', od);
  if (!error) return count ?? 0;
  return (pokusajiMem.get(ip) || []).filter((t) => t > Date.now() - 15 * 60_000).length;
}
async function zabiljeziPokusaj(ip: string): Promise<void> {
  const sb = supabaseAdmin();
  const { error } = await sb.from('admin_pokusaji').insert({ ip });
  if (error) pokusajiMem.set(ip, [...(pokusajiMem.get(ip) || []), Date.now()]);
  else await sb.from('admin_pokusaji').delete().lt('vrijeme', new Date(Date.now() - 864e5).toISOString());
}

async function prijava(req: Request, lozinka: string): Promise<Response> {
  const ip = ipSazetak(req);
  if ((await brojPokusaja(ip)) >= 5) {
    return json({ greska: 'Previše pogrešnih pokušaja. Pokušajte ponovno za 15 minuta.' }, 429);
  }
  if (!lozinka || !tocnaLozinka(lozinka)) {
    await zabiljeziPokusaj(ip);
    console.warn('[admin] neuspjela prijava');
    await new Promise((r) => setTimeout(r, 800));
    return json({ greska: 'Pogrešna lozinka.' }, 401);
  }
  const exp = String(Date.now() + SESIJA_H * 36e5);
  console.log('[admin] prijava uspješna');
  return json({ ok: true }, 200, {
    'Set-Cookie': `${KOLACIC}=${exp}.${potpis(exp)}; Path=/api/admin; Max-Age=${SESIJA_H * 3600}; HttpOnly; Secure; SameSite=Strict`,
  });
}

// --------------------------------------------------------------- podaci ---

interface Zapis {
  id: string;
  created_at: string;
  question: string;
  answer: string;
  sources: { title?: string; url?: string }[] | null;
  duration_ms: number | null;
  rating: number | null;
  user_hash: string | null;
  zemlja?: string | null;
  uredaj?: string | null;
  redni_broj?: number | null;
}
interface Red extends Zapis {
  dan: string; // GGGG-MM-DD (Zagreb)
  sat: number;
  danTj: number; // 1 = ponedjeljak … 7 = nedjelja
  lokalno: string; // GGGG-MM-DD HH:MM
  tema: string;
  ishod: string;
  jezik: string;
}

const re = /^\d{4}-\d{2}-\d{2}$/;
function razdoblje(q: Record<string, string>): { od: string; do: string } {
  const danas = zgDatum(new Date());
  const doD = re.test(q.do || '') ? q.do : danas;
  const odD = re.test(q.od || '') ? q.od : zgDatum(new Date(Date.now() - 29 * 864e5));
  return { od: odD, do: doD };
}

const fmtDijelovi = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
});
function zgDijelovi(d: Date) {
  const p = Object.fromEntries(fmtDijelovi.formatToParts(d).map((x) => [x.type, x.value]));
  return p as Record<string, string>;
}
function zgDatum(d: Date): string {
  const p = zgDijelovi(d);
  return `${p.year}-${p.month}-${p.day}`;
}
/** UTC trenutak početka dana GGGG-MM-DD po zagrebačkom vremenu */
function pocetakDanaZg(dan: string): Date {
  const utc = new Date(dan + 'T00:00:00Z');
  const p = zgDijelovi(utc);
  const pomak = Number(p.hour) * 60 + Number(p.minute); // Zagreb je UTC+1/+2
  return new Date(utc.getTime() - pomak * 60_000);
}
const plusDana = (dan: string, n: number) => new Date(new Date(dan + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const DANI_TJ: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

async function dohvati(od: string, doD: string): Promise<Red[]> {
  const sb = supabaseAdmin();
  const odT = pocetakDanaZg(od).toISOString();
  const doT = pocetakDanaZg(plusDana(doD, 1)).toISOString();
  const sve: Zapis[] = [];
  for (let i = 0; i < 100; i++) {
    const { data, error } = await sb
      .from('conversation_logs')
      .select('*')
      .or(`user_hash.is.null,user_hash.not.in.(${TESTNI_KORISNICI.join(',')})`)
      .gte('created_at', odT)
      .lt('created_at', doT)
      .order('created_at', { ascending: true })
      .range(i * 1000, i * 1000 + 999);
    if (error) throw new Error(error.message);
    sve.push(...((data || []) as Zapis[]));
    if (!data || data.length < 1000) break;
  }
  return sve.map((z) => {
    const p = zgDijelovi(new Date(z.created_at));
    return {
      ...z,
      dan: `${p.year}-${p.month}-${p.day}`,
      sat: Number(p.hour),
      danTj: DANI_TJ[p.weekday] || 0,
      lokalno: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`,
      tema: temaIz(z.question),
      ishod: ishodIz(z.answer),
      jezik: jezikIz(z.question),
    };
  });
}

function filtriraj(rows: Red[], q: Record<string, string>): Red[] {
  const trazi = (q.q || '').toLowerCase().slice(0, 100);
  return rows.filter(
    (r) =>
      (!trazi || r.question.toLowerCase().includes(trazi)) &&
      (!q.tema || r.tema === q.tema) &&
      (!q.ishod || r.ishod === q.ishod) &&
      (!q.korisnik || (r.user_hash || '').startsWith(q.korisnik)) &&
      (!q.iskljuci || !(r.user_hash || '').startsWith(q.iskljuci)),
  );
}

type KN = { k: string | number; n: number };
function grupa(rows: Red[], f: (r: Red) => string | number | null | undefined, limit = 20): KN[] {
  const m = new Map<string | number, number>();
  for (const r of rows) {
    const k = f(r) ?? '—';
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()].map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n).slice(0, limit);
}

/** Razgovor = pitanja istog anonimnog korisnika bez stanke dulje od 30 minuta */
function brojRazgovora(rows: Red[]): number {
  const zadnje = new Map<string, number>();
  let n = 0;
  for (const r of rows) {
    const t = new Date(r.created_at).getTime();
    const k = r.user_hash || r.id;
    const prije = zadnje.get(k);
    if (prije === undefined || t - prije > 30 * 60_000) n++;
    zadnje.set(k, t);
  }
  return n;
}

async function pregled(q: Record<string, string>) {
  const { od, do: doD } = razdoblje(q);
  const dana = Math.round((new Date(doD).getTime() - new Date(od).getTime()) / 864e5) + 1;
  const [sve, prethodne] = await Promise.all([dohvati(od, doD), dohvati(plusDana(od, -dana), plusDana(od, -1))]);
  const rows = filtriraj(sve, q);
  const prethodno = filtriraj(prethodne, q).length;

  const korisnici = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.user_hash) continue;
    if (!korisnici.has(r.user_hash)) korisnici.set(r.user_hash, new Set());
    korisnici.get(r.user_hash)!.add(r.dan);
  }
  const trajanja = rows.map((r) => r.duration_ms).filter((x): x is number => typeof x === 'number' && x > 0).sort((a, b) => a - b);
  const ocjene = rows.map((r) => r.rating).filter((x): x is number => typeof x === 'number');
  const broj = (ishod: string) => rows.filter((r) => r.ishod === ishod).length;

  const izvori = new Map<string, { k: string; url: string; n: number }>();
  const domene = new Map<string, number>();
  for (const r of rows) {
    const vidjeno = new Set<string>();
    for (const s of (r.sources || []).slice(0, 8)) {
      if (!s?.url || vidjeno.has(s.url)) continue;
      vidjeno.add(s.url);
      // Isti naslov na više adresa (npr. plakat i objava) broji se kao jedan izvor
      const kljuc = (s.title || s.url).trim().toLowerCase();
      if (vidjeno.has('t:' + kljuc)) continue;
      vidjeno.add('t:' + kljuc);
      const e = izvori.get(kljuc) || { k: (s.title || s.url).slice(0, 140), url: s.url, n: 0 };
      e.n++;
      izvori.set(kljuc, e);
      const d = domenaIz(s.url);
      domene.set(d, (domene.get(d) || 0) + 1);
    }
  }

  const poDanuMapa = new Map<string, number>();
  for (let d = od; d <= doD; d = plusDana(d, 1)) poDanuMapa.set(d, 0);
  for (const r of rows) poDanuMapa.set(r.dan, (poDanuMapa.get(r.dan) || 0) + 1);

  const sNovimPoljima = rows.filter((r) => r.uredaj || r.zemlja).length;

  return {
    od,
    do: doD,
    dana,
    ukupno: {
      pitanja: rows.length,
      razgovori: brojRazgovora(rows),
      korisnici: korisnici.size,
      povratni: [...korisnici.values()].filter((s) => s.size > 1).length,
      bez_podatka: broj('bez_podatka'),
      djelomicno: broj('djelomicno'),
      izvan_teme: broj('izvan_teme'),
      greska: broj('greska'),
      prosjek_ms: trajanja.length ? Math.round(trajanja.reduce((a, b) => a + b, 0) / trajanja.length) : null,
      medijan_ms: trajanja.length ? trajanja[Math.floor(trajanja.length / 2)] : null,
      ocjene: ocjene.length,
      prosjek_ocjena: ocjene.length ? Math.round((ocjene.reduce((a, b) => a + b, 0) / ocjene.length) * 10) / 10 : null,
      s_novim_poljima: sNovimPoljima,
    },
    prethodno,
    poDanu: [...poDanuMapa.entries()].map(([k, n]) => ({ k, n })),
    tema: grupa(rows, (r) => r.tema, 30),
    ishod: grupa(rows, (r) => r.ishod),
    jezik: grupa(rows, (r) => r.jezik),
    zemlja: grupa(rows.filter((r) => r.zemlja), (r) => r.zemlja),
    uredaj: grupa(rows.filter((r) => r.uredaj), (r) => r.uredaj),
    redni: grupa(rows.filter((r) => r.redni_broj), (r) => (r.redni_broj! >= 5 ? '5+' : String(r.redni_broj))).sort((a, b) => String(a.k).localeCompare(String(b.k))),
    ocjene: grupa(rows.filter((r) => r.rating), (r) => r.rating).sort((a, b) => Number(a.k) - Number(b.k)),
    izvori: [...izvori.values()].sort((a, b) => b.n - a.n).slice(0, 25),
    domene: [...domene.entries()].map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n).slice(0, 15),
    sati: grupa(rows, (r) => r.sat, 24),
    dani: grupa(rows, (r) => r.danTj, 7),
    najcesca: najcesca(rows, 25),
    korisniciTop: [...korisnici.entries()]
      .map(([k, s]) => ({ k: k.slice(0, 8), n: rows.filter((r) => r.user_hash === k).length, dana: s.size }))
      .sort((a, b) => b.n - a.n)
      .slice(0, 10),
    bez: rows
      .filter((r) => r.ishod === 'bez_podatka' || r.ishod === 'djelomicno')
      .reverse()
      .slice(0, 60)
      .map((r) => ({ vrijeme: r.lokalno, pitanje: r.question, tema: r.tema, ishod: r.ishod })),
  };
}

function najcesca(rows: Red[], limit: number) {
  const m = new Map<string, { k: string; n: number; bez: number }>();
  for (const r of rows) {
    const kljuc = r.question.toLowerCase().replace(/[?!.,\s]+$/g, '').replace(/\s+/g, ' ').trim();
    const e = m.get(kljuc) || { k: r.question.trim(), n: 0, bez: 0 };
    e.n++;
    if (r.ishod === 'bez_podatka') e.bez++;
    m.set(kljuc, e);
  }
  return [...m.values()].sort((a, b) => b.n - a.n).slice(0, limit);
}

async function pitanja(q: Record<string, string>) {
  const { od, do: doD } = razdoblje(q);
  const rows = filtriraj(await dohvati(od, doD), q).reverse();
  const str = Math.max(1, parseInt(q.stranica || '1', 10) || 1);
  return {
    ukupno: rows.length,
    stranica: str,
    stranica_ukupno: Math.max(1, Math.ceil(rows.length / 50)),
    pitanja: rows.slice((str - 1) * 50, str * 50).map((r) => ({
      vrijeme: r.lokalno,
      pitanje: r.question,
      odgovor: r.answer.slice(0, 600),
      tema: r.tema,
      ishod: r.ishod,
      jezik: r.jezik,
      zemlja: r.zemlja || null,
      uredaj: r.uredaj || null,
      redni_broj: r.redni_broj ?? null,
      trajanje_ms: r.duration_ms,
      ocjena: r.rating,
      korisnik: (r.user_hash || '').slice(0, 8),
      izvori: (r.sources || []).slice(0, 3).map((s) => s.title || s.url),
    })),
  };
}

async function csv(q: Record<string, string>): Promise<Response> {
  const { od, do: doD } = razdoblje(q);
  const rows = filtriraj(await dohvati(od, doD), q);
  const stupci = ['vrijeme', 'pitanje', 'tema', 'ishod', 'jezik', 'zemlja', 'uredaj', 'redni_broj', 'trajanje_ms', 'ocjena', 'korisnik', 'izvori', 'odgovor'];
  // Navodnici + zaštita od formula u Excelu (ćelija ne smije početi s = + - @)
  const c = (v: unknown) => `"${String(v ?? '').replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
  const tijelo =
    '﻿' +
    stupci.join(';') +
    '\n' +
    rows
      .map((r) =>
        [
          r.lokalno, r.question, r.tema, r.ishod, r.jezik, r.zemlja, r.uredaj, r.redni_broj, r.duration_ms, r.rating,
          (r.user_hash || '').slice(0, 8),
          (r.sources || []).slice(0, 5).map((s) => s.url).join(' | '),
          r.answer.slice(0, 2000),
        ]
          .map(c)
          .join(';'),
      )
      .join('\n');
  return new Response(tijelo, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="marica-pitanja-${od}_${doD}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}

async function aiAnaliza(q: Record<string, string>) {
  const p = await pregled(q);
  if (!p.ukupno.pitanja) return { tekst: 'U odabranom razdoblju nema pitanja za analizu.' };
  const { od, do: doD } = razdoblje(q);
  const rows = filtriraj(await dohvati(od, doD), q);
  const popis = najcesca(rows, 400)
    .map((r) => {
      const primjer = rows.find((x) => x.question.trim() === r.k);
      return `${r.n}× [${primjer?.tema || '?'}${r.bez ? ', BEZ PODATKA' : primjer?.ishod === 'djelomicno' ? ', DJELOMIČNO' : ''}] ${r.k.slice(0, 200)}`;
    })
    .join('\n');
  const statistika = {
    razdoblje: `${p.od} – ${p.do}`, ukupno: p.ukupno, prethodno_razdoblje: p.prethodno, teme: p.tema, ishod: p.ishod,
    jezik: p.jezik, zemlja: p.zemlja, uredaj: p.uredaj, pitanje_u_razgovoru: p.redni, najkoristeniji_izvori: p.izvori.slice(0, 15).map((x) => ({ izvor: x.k, n: x.n })),
    domene_izvora: p.domene, sati: p.sati, dani_u_tjednu: p.dani,
  };
  const params = {
    model: 'claude-sonnet-5-5',
    max_tokens: 6000,
    output_config: { effort: 'medium' },
    system:
      'Ti si analitičar za Grad Valpovo. Analiziraš anonimna pitanja koja građani i posjetitelji postavljaju Marici, AI informatorici Grada Valpova (chatbot koji odgovara iz službenih izvora Grada i ustanova), i pišeš sažet izvještaj na hrvatskom za donošenje odluka o komunikaciji Grada s građanima i unapređenje bota. Oslanjaj se isključivo na priložene brojke i pitanja; ne izmišljaj podatke, a gdje je uzorak premalen za zaključak, to reci. Ne pokušavaj identificirati osobe. Imaj na umu da dio pitanja mogu biti testni upiti tijekom razvoja (ponavljanja istog pitanja u kratkom razdoblju).',
    messages: [
      {
        role: 'user',
        content: `STATISTIKA (JSON):\n${JSON.stringify(statistika)}\n\nPITANJA (broj ponavljanja, tema, oznaka ako bot nije imao podatak):\n${popis}\n\nNapiši izvještaj u Markdownu s ovim dijelovima:\n1. **Ukratko** — 3–5 rečenica: obujam, trend u odnosu na prethodno razdoblje, najvažniji uvid.\n2. **Što građane zanima** — glavne teme s približnim udjelom i primjerima pitanja.\n3. **Tko i kada pita** — uređaji, zemlje, jezici, sati i dani (ako ima podataka).\n4. **Što Marica ne zna** — praznine u izvorima: koje podatke Grad ili ustanove trebaju objaviti ili dopuniti (konkretno).\n5. **Preporuke za komunikaciju Grada** — 4–6 konkretnih, provedivih preporuka utemeljenih na podacima.\n6. **Preporuke za Maricu** — 3–5 poboljšanja (izvori, prijedlozi pitanja, način odgovaranja).`,
      },
    ],
  };
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY?.trim() });
  // Instalirani SDK nema tip za output_config, pa parametre šaljemo netipizirano.
  const r = (await client.messages.create(params as unknown as Anthropic.MessageCreateParamsNonStreaming)) as Anthropic.Message;
  if ((r.stop_reason as string) === 'refusal') return { tekst: 'Model je odbio izraditi analizu za ovo razdoblje. Pokušajte s kraćim razdobljem.' };
  const tekst = r.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('');
  console.log(`[admin-ai] ${p.od}–${p.do} pitanja=${p.ukupno.pitanja} in=${r.usage?.input_tokens} out=${r.usage?.output_tokens}`);
  return { tekst, model: r.model, razdoblje: `${p.od} – ${p.do}` };
}

// ---------------------------------------------------------------- rute ---

function json(data: object, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });
}

async function obradi(req: Request): Promise<Response> {
  if (!process.env.ADMIN_LOZINKA) return json({ greska: 'Administracija nije uključena.' }, 503);
  const url = new URL(req.url);
  const q: Record<string, string> = Object.fromEntries(url.searchParams.entries());
  if (req.method === 'POST') {
    const tijelo = await req.json().catch(() => ({}));
    if (tijelo && typeof tijelo === 'object') for (const [k, v] of Object.entries(tijelo)) q[k] = String(v ?? '');
  }
  const akcija = q.akcija || 'pregled';
  try {
    if (akcija === 'prijava' && req.method === 'POST') return await prijava(req, q.lozinka || '');
    if (akcija === 'odjava') {
      return json({ ok: true }, 200, { 'Set-Cookie': `${KOLACIC}=; Path=/api/admin; Max-Age=0; HttpOnly; Secure; SameSite=Strict` });
    }
    if (!imaSesiju(req)) return json({ greska: 'Potrebna je prijava.' }, 401);
    if (akcija === 'pregled') return json(await pregled(q));
    if (akcija === 'pitanja') return json(await pitanja(q));
    if (akcija === 'csv') return await csv(q);
    if (akcija === 'ai' && req.method === 'POST') return json(await aiAnaliza(q));
    return json({ greska: 'Nepoznata akcija.' }, 400);
  } catch (e) {
    const err = e as { status?: number; message?: string };
    console.error('[admin]', err?.status, err?.message);
    return json({ greska: 'Greška: ' + String(err?.message || e).slice(0, 200) }, 500);
  }
}

export const GET = obradi;
export const POST = obradi;
