/**
 * Cijene struje i plina za kućanstva u Valpovu (mjesečno, uz ?scope=hep-ods).
 *
 * HEP cijene struje objavljuje kao SLIKU tablice, a cijene plina u PDF-u, pa ih obično
 * preuzimanje stranice ne vidi. Ovdje ih očitamo, RAČUNSKI PROVJERIMO i spremimo kao čitljiv
 * tekst. Ako provjera ne prođe, postojeći dokument ostaje kakav jest (pogrešna cijena se ne sprema).
 *  - struja: tablice (slike) HEP Elektre i HEP ODS-a čita Claude; iznos s PDV-om iz tablice mora
 *    odgovarati iznosu bez PDV-a × 1,13. Slike se čitaju samo kad im se promijeni adresa.
 *  - plin: PDF cjenik za distribucijsko područje HEP-Plin Osijek koji vrijedi danas; zbroj
 *    nabave, distribucije i opskrbe mora dati krajnju cijenu.
 */
import Anthropic from '@anthropic-ai/sdk';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import { supabaseAdmin } from '../supabase';
import { CRAWLER_USER_AGENT } from './robots';
import { store } from './vodovod';

const ELEKTRA = 'https://www.hep.hr/elektra/kucanstvo/tarifne-stavke-cijene/1547';
const ODS = 'https://www.hep.hr/ods/korisnici/kucanstvo/tarifne-stavke-cijene/160';
const PLIN = 'https://www.hep.hr/hepopskrbaplinom/cijene-plina-i-usluga/cijene-plina/cijene-plina-za-kucanstva/1620';
export const CIJENA_STRUJE_URL = `${ELEKTRA}#cijena-struje`;
export const CIJENA_PLINA_URL = `${PLIN}#cijena-plina`;

const MODEL = process.env.HEP_CIJENE_MODEL || 'claude-opus-5-5';
const PDV_STRUJA = 1.13;

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { 'User-Agent': CRAWLER_USER_AGENT }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}
const plainText = (html: string) =>
  html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const hr = (n: number, d: number) => n.toFixed(d).replace('.', ',');
const blizu = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// --- struja ---------------------------------------------------------------------------

const MODELI = ['plavi', 'bijeli', 'crveni', 'crni'] as const;
type Model = (typeof MODELI)[number];
interface Red { jt: number | null; vt: number | null; nt: number | null; mjesecno: number }
interface RedPdv extends Red { jt_pdv: number | null; vt_pdv: number | null; nt_pdv: number | null }

async function procitajTablice(energija: Buffer, mreza: Buffer): Promise<{ energija: Record<Model, RedPdv>; mreza: Record<Model, Red> }> {
  const slika = (b: Buffer) => ({
    type: 'image' as const,
    source: { type: 'base64' as const, media_type: 'image/png' as const, data: b.toString('base64') },
  });
  const msg = await new Anthropic().messages
    .stream({
      model: MODEL,
      max_tokens: 8000,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'Tablica 1 (energija; u zagradama su iznosi s PDV-om):' }, slika(energija),
          { type: 'text', text: 'Tablica 2 (korištenje mreže; bez PDV-a):' }, slika(mreza),
          { type: 'text', text: `Prepiši brojeve točno, znamenku po znamenku. Vrati ISKLJUČIVO JSON; prazno polje (-) je null, decimalni znak je točka:
{"energija":{"plavi":{"jt":0,"jt_pdv":0,"vt":null,"vt_pdv":null,"nt":null,"nt_pdv":null,"mjesecno":0},"bijeli":{…},"crveni":{…},"crni":{…}},"mreza":{"plavi":{"jt":0,"vt":null,"nt":null,"mjesecno":0},"bijeli":{…},"crveni":{…},"crni":{…}}}
"mjesecno" je naknada za opskrbu (tablica 1), odnosno naknada za obračunsko mjerno mjesto (tablica 2), bez PDV-a.` },
        ],
      }],
    })
    .finalMessage();
  if ((msg.stop_reason as string) !== 'end_turn') throw new Error(`model je stao: ${msg.stop_reason}`);
  const t = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
}

async function syncStruja(): Promise<string> {
  const [el, ods] = await Promise.all([get(ELEKTRA).then((r) => r.text()), get(ODS).then((r) => r.text())]);
  const slikaEl = el.match(/src="(https:[^"]+\/tarife\/kucanstvo\/[^"]+\.png)"/i)?.[1];
  const slikaOds = ods.match(/src="(https:[^"]+tablica_3_kucanstvo[^"]+\.png)"/i)?.[1];
  if (!slikaEl || !slikaOds) throw new Error('struja: tablice s cijenama nisu pronađene na stranici');

  const stranica = plainText(el);
  const oie = Number(stranica.match(/u iznosu od\s+(0,\d{4,6})\s*EUR\/kWh/)?.[1]?.replace(',', '.'));
  if (!(oie > 0 && oie < 0.05)) throw new Error('struja: naknada za obnovljive izvore nije pronađena');
  const limit = stranica.match(/Kupci kategorije kućanstvo, čija ukupna.{0,400}?uvećanim za \d+%\./)?.[0] ?? '';
  const oznaka = `Očitano iz tablica: ${slikaEl} i ${slikaOds} (naknada ${hr(oie, 6)}). ${limit}`.trim();

  const { data: staro } = await supabaseAdmin().from('dokumenti').select('content_text').eq('url', CIJENA_STRUJE_URL).maybeSingle();
  if (staro?.content_text?.includes(oznaka)) {
    await supabaseAdmin().rpc('touch_document', { p_url: CIJENA_STRUJE_URL });
    return 'nepromijenjeno';
  }

  const [b1, b2] = await Promise.all([slikaEl, slikaOds].map(async (u) => Buffer.from(await (await get(u)).arrayBuffer())));
  const t = await procitajTablice(b1, b2);

  const redovi: string[] = [];
  for (const m of MODELI) {
    const e = t.energija?.[m];
    const n = t.mreza?.[m];
    if (!e || !n) throw new Error(`struja: nedostaje model ${m}`);
    const dijelovi: string[] = [];
    for (const [k, naziv] of [['jt', 'jedinstvena tarifa'], ['vt', 'viša (dnevna) tarifa'], ['nt', 'niža (noćna) tarifa']] as const) {
      const a = e[k];
      const c = n[k];
      if ((a === null) !== (c === null)) throw new Error(`struja: ${m}/${k} ne odgovara u tablicama`);
      if (a === null || c === null) continue;
      const pdv = e[`${k}_pdv`];
      if (pdv === null || !blizu(a * PDV_STRUJA, pdv, 0.000002)) throw new Error(`struja: ${m}/${k} ne prolazi provjeru PDV-a`);
      if (!(c > 0.005 && c < 0.2)) throw new Error(`struja: ${m}/${k} mreža izvan raspona`);
      dijelovi.push(`${naziv} ukupno ${hr((a + c + oie) * PDV_STRUJA, 4)} EUR/kWh s PDV-om (energija ${hr(a, 6)} + mreža ${hr(c, 6)} + obnovljivi izvori ${hr(oie, 6)}, bez PDV-a)`);
    }
    if (!dijelovi.length) throw new Error(`struja: ${m} bez cijena`);
    redovi.push(`- ${m.toUpperCase()} model: ${dijelovi.join('; ')}; stalne mjesečne naknade ukupno ${hr((e.mjesecno + n.mjesecno) * PDV_STRUJA, 2)} EUR s PDV-om.`);
  }
  const text = `Cijena struje za kućanstva (HEP Elektra, univerzalna usluga) — koliko košta kWh struje.
Ukupna cijena kWh sastoji se od energije (HEP Elektra), korištenja mreže (HEP ODS) i naknade za obnovljive izvore, uvećano za PDV 13 %. Zbroj je informativan izračun iz službenih tablica; ne uključuje solidarnu naknadu ni posebne popuste.
${redovi.join('\n')}
Plavi model ima jednu cijenu cijeli dan, a bijeli dnevnu i noćnu. Zimi je viša tarifa od 7 do 21 sat, a ljeti od 8 do 22 sata.
Službeni cjenici: ${ELEKTRA} i ${ODS}
${oznaka}`;
  return (await store(CIJENA_STRUJE_URL, 'HEP Elektra — cijena struje za kućanstva (EUR/kWh)', text)) ? 'ažurirano' : 'nepromijenjeno';
}

// --- plin -----------------------------------------------------------------------------

const MJ = ['sijecnja', 'veljace', 'ozujka', 'travnja', 'svibnja', 'lipnja', 'srpnja', 'kolovoza', 'rujna', 'listopada', 'studenoga', 'prosinca'];
const bezKvacica = (s: string) => s.toLowerCase().replace(/[čć]/g, 'c').replace(/š/g, 's').replace(/ž/g, 'z').replace(/đ/g, 'd');

/** "za razdoblje od 1. listopada do 31. prosinca 2026." → ISO početak i kraj. */
export function razdobljeCjenika(tekst: string): { od: string; do: string; opis: string } | null {
  const m = tekst.replace(/\s+/g, ' ').match(/za razdoblje od (\d+)\. ([a-zčćšđž]+)(?: (\d{4})\.)? do (\d+)\. ([a-zčćšđž]+) (\d{4})\./i);
  if (!m) return null;
  const iso = (d: string, mj: string, g: string) => {
    const i = MJ.indexOf(bezKvacica(mj).replace('studenog', 'studenoga').replace('studenogaa', 'studenoga'));
    return i < 0 ? '' : `${g}-${String(i + 1).padStart(2, '0')}-${d.padStart(2, '0')}`;
  };
  const od = iso(m[1], m[2], m[3] ?? m[6]);
  const doD = iso(m[4], m[5], m[6]);
  return od && doD ? { od, do: doD, opis: m[0].replace('za razdoblje ', '') } : null;
}

async function syncPlin(): Promise<string> {
  const html = await (await get(PLIN)).text();
  const pdfovi = [...new Set([...html.matchAll(/href="(https:[^"]+HEP-PLIN[^"]+Osijek\.pdf)"/gi)].map((m) => m[1]))];
  const danas = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zagreb' }).format(new Date());
  for (const u of pdfovi) {
    const pdf = await pdfParse(Buffer.from(await (await get(encodeURI(decodeURI(u)))).arrayBuffer()));
    const t = pdf.text.replace(/\s+/g, ' ');
    const r = razdobljeCjenika(t);
    if (!r || danas < r.od || danas > r.do) continue;

    const broj = (s: string) => Number(s.replace(',', '.'));
    const ts1 = t.slice(t.indexOf('Ts1'), t.indexOf('Ts2'));
    const prvi = ts1.match(/TM1 (0,\d{4}) (0,\d{4}) (0,\d{4}) (0,\d{4}) ?EUR/);
    if (!prvi) throw new Error('plin: red TM1 nije prepoznat');
    const [nabava, , opskrba] = prvi.slice(1).map(broj);
    const kwh = new Map<number, number>([[1, broj(prvi[4])]]);
    const dist = new Map<number, number>([[1, broj(prvi[2])]]);
    for (const m of ts1.matchAll(/TM(\d+) (0,\d{4}) (0,\d{4}) ?EUR/g)) {
      dist.set(+m[1], broj(m[2]));
      kwh.set(+m[1], broj(m[3]));
    }
    const ts2 = t.slice(t.indexOf('Ts2'));
    const red: string[] = [];
    for (let i = 1; i <= 8; i++) {
      const f = ts2.match(new RegExp(`TM${i} (\\d+,\\d\\d) (\\d+,\\d\\d) ?EUR`));
      const c = kwh.get(i);
      if (!f || f[1] !== f[2] || !c || !blizu(nabava + dist.get(i)! + opskrba, c, 0.00011)) throw new Error(`plin: TM${i} ne prolazi provjeru`);
      red.push(`- TM${i}: ${hr(c, 4)} EUR/kWh; fiksna mjesečna naknada ${f[2]} EUR`);
    }
    const s = plainText(html);
    const sub = s.match(/Iznos subvencije krajnje cijene opskrbe plinom za razdoblje (od .{10,80}?godine).{0,220}?HEP-PLIN d\.o\.o\., Osijek: (0,\d{4}) EUR\/kWh/);
    const text = `Cijena plina za kućanstva u Valpovu (HEP Opskrba plinom, javna usluga) — koliko košta plin.
Cijena vrijedi ${r.opis} (distribucijsko područje HEP-Plin, Osijek). Svi su iznosi bez PDV-a i prije državne subvencije.
Plin se obračunava po kWh, a ne po kubiku (m³): očitani kubici preračunavaju se u kWh prema ogrjevnoj vrijednosti plina, pa službene cijene po kubiku nema.
Cijena ovisi o tarifnom modelu (TM), koji se određuje prema godišnjoj potrošnji i naveden je na računu:
${red.join('\n')}
Za stambene prostore fiksna mjesečna naknada uvećava se za 0,40 EUR.${sub ? `\nDržavna subvencija za kućanstva ${sub[1]}: ${sub[2]} EUR/kWh (umanjuje cijenu).` : ''}
Pitanja o računu i cijeni: HEP Opskrba plinom, besplatni telefon 0800 8813 (pon.–pet. 7–15), info.hop@hep.hr. Kvarovi i hitne intervencije: HEP-Plin 0800 50 25 (0–24).
Službeni cjenik: ${PLIN}`;
    return (await store(CIJENA_PLINA_URL, 'HEP Opskrba plinom — cijena plina za kućanstva (EUR/kWh)', text)) ? 'ažurirano' : 'nepromijenjeno';
  }
  // Nema cjenika koji danas vrijedi: stari se ne smije nuditi kao aktualan.
  await supabaseAdmin().from('dokumenti').delete().eq('url', CIJENA_PLINA_URL);
  throw new Error('plin: nema cjenika koji vrijedi danas');
}

export async function syncHepCijene(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [k, f] of [['struja', syncStruja], ['plin', syncPlin]] as const) {
    try {
      out[k] = await f();
    } catch (e) {
      out[k] = `GREŠKA: ${e instanceof Error ? e.message : String(e)}`;
      console.error('[hep-cijene]', out[k]);
    }
  }
  return out;
}
