/**
 * POST /api/chat — RAG chat sa streamingom (SSE).
 *
 * Tijelo zahtjeva: { messages: [{role:"user"|"assistant", content:string}], user_id?: string }
 *
 * Tijek: validacija → rate-limit → embedding upita → retrieve (pgvector + FTS)
 * → sastavljanje poruka za Claude (Messages API, streaming) → SSE prema
 * klijentu (delta tekst + citati) → anonimizirani zapis u conversation_logs.
 *
 * Node runtime: potreban zbog @supabase/supabase-js i dosljednog ponašanja SDK-a.
 */
import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'crypto';
import { config } from '@/lib/config';
import { SYSTEM_PROMPT_HR, buildUserPrompt } from '@/lib/prompt';
import { retrieve, uniqueSources } from '@/lib/retrieval';
import { supabaseAdmin } from '@/lib/supabase';
import { uredajIz } from '@/lib/analitika';
import { hitnaVrsta, hitniTekst, hitnoUputa } from '@/lib/hitno';
import { prethodnoPitanje, upitZaPretragu } from '@/lib/upit';
import { suggestionText, verifySuggestion } from '@/lib/suggestion';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_QUESTION_CHARS = 2000;
const MAX_HISTORY_TURNS = 6;

// --- Minimalni rate-limit (po IP-u, u memoriji instance) ---------------------
// Napomena: na serverlessu je ovo "best effort" po instanci; za strožu zaštitu
// preporučuje se Vercel WAF ili Upstash Ratelimit (vidi dokumentaciju projekta).
const RATE_LIMIT = { windowMs: 60_000, max: 20 };
const hits = new Map<string, { count: number; resetAt: number }>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now > entry.resetAt) {
    hits.set(ip, { count: 1, resetAt: now + RATE_LIMIT.windowMs });
    return false;
  }
  entry.count++;
  return entry.count > RATE_LIMIT.max;
}

// ------------------------------------------------------------------------------
interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now();

  // Rate-limit po (anonimiziranom) IP-u
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  if (rateLimited(ip)) {
    return json({ error: 'Previše zahtjeva. Molimo pokušajte ponovno za minutu.' }, 429);
  }

  // Validacija ulaza
  let body: { messages?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Neispravan JSON.' }, 400);
  }
  const messages = sanitizeMessages(body.messages);
  if (!messages || messages.length === 0) {
    return json({ error: 'Polje "messages" je obavezno i mora završavati korisničkom porukom.' }, 400);
  }
  const question = messages[messages.length - 1].content;

  // Rana provjera: bez Anthropic ključa nema generiranja — jasno dojavi i izađi
  // (inače bi SDK tek tijekom streama bacio nejasnu englesku poruku o autentikaciji).
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('[chat] Nedostaje ANTHROPIC_API_KEY u okolini — generiranje nije moguće.');
    return json(
      { error: 'Usluga trenutačno nije dostupna. Molimo pokušajte kasnije ili obavijestite administratora.' },
      503,
    );
  }

  // Hitna situacija (plin, struja, voda): broj dežurne službe šaljemo ODMAH, prije pretrage.
  const hitno = hitnaVrsta(question);

  const pripremi = async () => {
    // 1) Retrieval + trenutna temperatura (paralelno, weather je best-effort)
    const korisnicka = messages.filter((m) => m.role === 'user').map((m) => m.content);
    const [chunks, weatherLine] = await Promise.all([retrieve(upitZaPretragu(korisnicka)), fetchCurrentWeather()]);

    // 2) Poruke za Claude: povijest razgovora + zadnje pitanje s kontekstom
    const history = messages.slice(0, -1).slice(-MAX_HISTORY_TURNS);
    const claudeMessages: Anthropic.MessageParam[] = [
      ...history.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user' as const, content: buildUserPrompt(question, chunks, weatherLine, alreadyAsked(messages), prethodnoPitanje(korisnicka)) + (hitno ? hitnoUputa(hitno) : '') },
    ];

    // 3) Streaming odgovor (Messages API)
    const anthropic = new Anthropic(); // čita ANTHROPIC_API_KEY iz okoline
    // Haiku 5.x prema zadanom "razmišlja" prije odgovora (3–5 s do prvog slova, a
    // razmišljanje troši max_tokens). Za kratke informativne odgovore ga gasimo.
    // Instalirani SDK još nema tip za output_config, pa parametre dodajemo netipizirano.
    const fastParams = config.claudeModel.startsWith('claude-haiku-5')
      ? { thinking: { type: 'disabled' }, output_config: { effort: 'low' } }
      : {};
    const stream = anthropic.messages.stream({
      model: config.claudeModel,
      max_tokens: config.claudeMaxTokens,
      // Sistemski prompt je isti za svaki upit → prompt caching (brže i jeftinije čitanje).
      system: [{ type: 'text', text: SYSTEM_PROMPT_HR, cache_control: { type: 'ephemeral' } }],
      messages: claudeMessages,
      ...fastParams,
    } as Anthropic.MessageStreamParams);
    return { stream, sources: uniqueSources(chunks) };
  };

  try {
    // Redovna pitanja: pogreška u pripremi vraća se kao HTTP status. Hitna: priprema ide tek
    // nakon što je hitni tekst poslan, pa ga građanin dobije i ako pretraga ili model zakažu.
    const spremno = hitno ? null : await pripremi();

    const encoder = new TextEncoder();
    const sse = (data: object) => encoder.encode(`data: ${JSON.stringify(data)}\n\n`);

    const readable = new ReadableStream<Uint8Array>({
      async start(controller) {
        let answer = '';
        let sources: ReturnType<typeof uniqueSources> = [];
        // Redak prijedloga ("💡 Možda Vas zanima") zadržavamo dok ne provjerimo da
        // na predloženo pitanje postoji odgovor u izvorima (lib/suggestion.ts).
        let emitted = 0;
        let held = false;
        const flush = (end: number) => {
          if (end > emitted) {
            controller.enqueue(sse({ type: 'delta', text: answer.slice(emitted, end) }));
            emitted = end;
          }
        };
        try {
          if (hitno) {
            answer = `${hitniTekst(hitno)}\n\n`;
            flush(answer.length);
          }
          // Miris plina: samo provjerene sigurnosne upute, bez dopune modela.
          if (hitno === 'plin-miris') {
            controller.enqueue(sse({ type: 'sources', sources }));
            controller.enqueue(sse({ type: 'done' }));
            return;
          }
          const p = spremno ?? (await pripremi());
          const stream = p.stream;
          sources = p.sources;
          for await (const event of stream) {
            if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
              answer += event.delta.text;
              if (held) continue;
              const i = answer.indexOf('💡');
              if (i >= 0) {
                held = true;
                flush(i);
              } else {
                // ne cijepamo surogatni par (emoji) između dvije poruke
                flush(/[\uD800-\uDBFF]$/.test(answer) ? answer.length - 1 : answer.length);
              }
            }
          }
          if (held) {
            const nl = answer.indexOf('\n', emitted);
            const lineEnd = nl === -1 ? answer.length : nl;
            const line = answer.slice(emitted, lineEnd).trim();
            // Tekst iza prijedloga (npr. poveznica na izvor) — šaljemo ga uvijek.
            const rest = answer.slice(lineEnd).trim();
            const body = answer.slice(0, emitted); // već poslano klijentu
            const ok = !hitno && await verifySuggestion(suggestionText(line), body);
            // Prijedlog uvijek ide na SAM KRAJ odgovora: Chat.tsx ga prepoznaje
            // (okvir + gumb "Prenesi u prostor za upit") samo kao posljednji redak.
            const sep = (t: string) => (t.endsWith('\n\n') ? '' : t.endsWith('\n') ? '\n' : '\n\n');
            let tail = rest ? sep(body) + rest : '';
            if (ok) tail += sep(body + tail) + line;
            answer = body + tail;
            flush(answer.length);
          } else {
            flush(answer.length);
          }
          const final = await stream.finalMessage();
          // Model je odbio odgovoriti (sigurnosni filtar) → bez teksta bi ostao prazan oblačić.
          if (!answer && (final.stop_reason as string) === 'refusal') {
            answer = 'Nažalost, na ovo pitanje ne mogu odgovoriti. Molim Vas, preformulirajte pitanje.';
            controller.enqueue(sse({ type: 'delta', text: answer }));
          }
          controller.enqueue(sse({ type: 'sources', sources }));
          controller.enqueue(sse({ type: 'done' }));
        } catch (err) {
          logApiError('[chat] Greška tijekom streama', err);
          controller.enqueue(sse({ type: 'error', error: streamErrorMessage(err) }));
        } finally {
          controller.close();
          // Anonimizirani zapis razgovora (bez PII; hash IP-a sa soli). Razvojni i skriptni
          // (curl) testovi se ne zapisuju, da ne iskrive analitiku.
          if (jeTest(req)) return;
          logConversation({
            question,
            answer,
            sources,
            durationMs: Date.now() - startedAt,
            userHash: anonymize(ip),
            zemlja: req.headers.get('x-vercel-ip-country')?.slice(0, 2) || null,
            uredaj: uredajIz(req.headers.get('user-agent')),
            redniBroj: Math.min(messages.filter((m) => m.role === 'user').length, 999),
          }).catch((e) => console.error('[chat] Zapis razgovora nije uspio:', e));
        }
      },
    });

    return new Response(readable, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  } catch (err) {
    // 429 (rate limit) i 529 (overloaded) — privremeno stanje, javljamo 503
    if (
      err instanceof Anthropic.RateLimitError ||
      (err instanceof Anthropic.APIError && err.status === 529)
    ) {
      return json({ error: 'Usluga je trenutačno preopterećena. Molimo pokušajte ponovno za nekoliko trenutaka.' }, 503);
    }
    logApiError('[chat] Greška', err);
    return json({ error: 'Došlo je do pogreške. Molimo pokušajte ponovno.' }, 500);
  }
}

// --- Pomoćne funkcije -----------------------------------------------------------

const SUGGESTION_RE = /💡\s*\**\s*Možda Vas zanima:?\s*\**:?\s*(.+?)\s*$/mu;

/** Pitanja koja su se već pojavila u razgovoru: sva korisnička pitanja (uključujući
 *  zadnje) i prijedlozi "Možda Vas zanima" iz prethodnih odgovora (cijeli razgovor,
 *  ne samo povijest poslana modelu). Služi da prijedlog ne ponovi već postavljeno. */
function alreadyAsked(messages: ChatMessage[]): string[] {
  const out: string[] = [];
  for (const m of messages) {
    if (m.role === 'user') {
      out.push(m.content.trim().replace(/\s+/g, ' ').slice(0, 200));
    } else {
      const s = m.content.match(SUGGESTION_RE)?.[1];
      if (s) out.push(s.replace(/\*+/g, '').trim().slice(0, 200));
    }
  }
  return [...new Set(out)].slice(-20);
}

/** Razlučuje uzrok pogreške tijekom streama u razumljivu poruku za građanina.
 *  Generičku granu prati tehnička šifra (HTTP status) radi lakše dijagnostike. */
function streamErrorMessage(err: unknown): string {
  if (err instanceof Anthropic.RateLimitError || (err instanceof Anthropic.APIError && err.status === 529)) {
    return 'Usluga je trenutačno preopterećena. Molimo pokušajte ponovno za nekoliko trenutaka.';
  }
  if (
    err instanceof Anthropic.AuthenticationError ||
    (err instanceof Anthropic.APIError && (err.status === 401 || err.status === 403))
  ) {
    return 'Usluga trenutačno nije ispravno postavljena (pristup). Molimo obavijestite administratora.';
  }
  if (err instanceof Anthropic.APIError && err.status === 404) {
    return 'Tražena usluga (jezični model) trenutačno nije dostupna. Molimo obavijestite administratora.';
  }
  if (err instanceof Anthropic.APIError && err.status === 400) {
    return 'Zahtjev trenutačno nije moguće obraditi. Molimo obavijestite administratora.';
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return 'Usluga predugo ne odgovara. Molimo pokušajte ponovno.';
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return 'Trenutačno se nije moguće povezati s uslugom. Molimo pokušajte ponovno.';
  }
  // Nedostatak/neispravnost konfiguracije autentikacije SDK javlja kao običnu Error
  // iznimku (bez statusa) tek pri pozivu — prepoznajemo je po tekstu i jasno dojavimo.
  if (err instanceof Error && /authentication method|apiKey|x-api-key/i.test(err.message)) {
    return 'Usluga trenutačno nije dostupna (konfiguracija pristupa). Molimo obavijestite administratora.';
  }
  return 'Došlo je do pogreške pri generiranju odgovora. Molimo pokušajte ponovno.';
}

/** Strukturirani zapis API-pogreške (status/naziv/poruka vidljivi u Vercel logovima). */
function logApiError(label: string, err: unknown): void {
  if (err instanceof Anthropic.APIError) {
    console.error(`${label}:`, { name: err.name, status: err.status, message: err.message });
  } else {
    console.error(`${label}:`, err);
  }
}

function sanitizeMessages(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw)) return null;
  const cleaned: ChatMessage[] = [];
  for (const m of raw.slice(-2 * MAX_HISTORY_TURNS - 1)) {
    if (
      m && typeof m === 'object' &&
      (m as ChatMessage).role !== undefined &&
      ['user', 'assistant'].includes((m as ChatMessage).role) &&
      typeof (m as ChatMessage).content === 'string'
    ) {
      const content = (m as ChatMessage).content.trim().slice(0, MAX_QUESTION_CHARS);
      if (content) cleaned.push({ role: (m as ChatMessage).role, content });
    }
  }
  if (cleaned.length === 0 || cleaned[cleaned.length - 1].role !== 'user') return null;
  return cleaned;
}

function jeTest(req: Request): boolean {
  return process.env.NODE_ENV !== 'production' || /^(curl|node|undici|python)/i.test(req.headers.get('user-agent') ?? '');
}

function anonymize(ip: string): string {
  const salt = process.env.VERCEL_CRON_SECRET ?? 'valpovo-salt';
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 16);
}

async function logConversation(entry: {
  question: string;
  answer: string;
  sources: object[];
  durationMs: number;
  userHash: string;
  zemlja: string | null;
  uredaj: string | null;
  redniBroj: number;
}): Promise<void> {
  const osnovno = {
    question: entry.question,
    answer: entry.answer,
    sources: entry.sources,
    duration_ms: entry.durationMs,
    model: config.claudeModel,
    user_hash: entry.userHash,
  };
  const sb = supabaseAdmin();
  // Analitička obilježja (supabase/migracija-analitika.sql). Ako migracija još nije
  // pokrenuta (nema stupaca), zapis se sprema bez njih — razgovor se nikad ne gubi.
  const { error } = await sb.from('conversation_logs').insert({
    ...osnovno,
    zemlja: entry.zemlja,
    uredaj: entry.uredaj,
    redni_broj: entry.redniBroj,
  });
  if (error) {
    const { error: e2 } = await sb.from('conversation_logs').insert(osnovno);
    if (e2) throw e2;
  }
}

async function fetchCurrentWeather(): Promise<string | undefined> {
  try {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=45.66&longitude=18.42&current=temperature_2m,weathercode,wind_speed_10m';
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return undefined;
    const d = await res.json() as { current?: { temperature_2m?: number; weathercode?: number; wind_speed_10m?: number } };
    const c = d?.current;
    if (!c || typeof c.temperature_2m !== 'number') return undefined;
    const temp = Math.round(c.temperature_2m);
    const wind = typeof c.wind_speed_10m === 'number' ? Math.round(c.wind_speed_10m) : null;
    const opis = decodeWeatherCode(c.weathercode ?? -1);
    const dijelovi: string[] = [`${temp} °C`, opis];
    if (wind !== null) dijelovi.push(`vjetar ${wind} km/h`);
    return `Trenutna temperatura u Valpovu: ${dijelovi.join(', ')}`;
  } catch {
    return undefined;
  }
}

function decodeWeatherCode(code: number): string {
  if (code === 0) return 'vedro';
  if (code <= 2) return 'djelomično oblačno';
  if (code === 3) return 'oblačno';
  if (code <= 48) return 'magla';
  if (code <= 57) return 'rosulja';
  if (code <= 67) return 'kiša';
  if (code <= 77) return 'snijeg';
  if (code <= 82) return 'pljuskovi';
  if (code <= 86) return 'snježni pljuskovi';
  return 'grmljavinska oluja';
}

function json(data: object, status: number): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
