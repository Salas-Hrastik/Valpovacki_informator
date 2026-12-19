/**
 * GET/POST /api/ingest — pokretanje ingestije (Vercel Cron).
 *
 * Raspored (vercel.json):
 *  - Svaki dan (pon–sub) 03:00 UTC: ?scope=daily — dnevno osvježavanje SVIH
 *    izvora o Valpovu uz kratak prozor svježine (dailyFreshDays). Novi sadržaj
 *    ima prioritet; veliki se korpus osvježava rotacijom kroz uzastopna pokretanja.
 *  - Nedjeljom 02:00 UTC: bez parametra — veliki prolaz svih izvora (rezerva).
 *  - 2. u mjesecu 04:00 UTC: ?scope=hep-plin — stranice HEP-Plina za kupce (plin).
 *  - 2. u mjesecu 05:00 UTC: ?scope=hep-ods — HEP ODS / Elektroslavonija (struja), najčešća pitanja
 *    + cijene struje i plina za kućanstva (lib/ingest/hepCijene.ts).
 *  - Svaki dan 04:30 UTC: ?scope=otpad — Urbanizam d.o.o.: raspored odvoza, blagdanske
 *    obavijesti, reciklažno dvorište, glomazni otpad, cjenik (aktualni PDF-ovi); za novi PDF
 *    raspored Claude jednom očita obojeni kalendar (lib/ingest/otpadKalendar.ts).
 *  - 2. u mjesecu 06:00 UTC: ?scope=vodovod — Vodovod-Osijek, Podružnica Valpovo (voda), cjenik.
 *    Obavijesti o prekidima vode u Valpovu osvježavaju se svaka 2 sata uz valpovstina.info.
 *  - Svaka 2 sata 05–21 UTC: ?scope=valpovstina — samo aktualne objave s
 *    valpovstina.info (najave i obavijesti mijenjaju se tijekom dana).
 *  Oba prolaza najprije sinkroniziraju bazu turističkog vodiča (JSON s
 *  config.touristSourceUrl → lib/ingest/tourist.ts); greška tu ne ruši ingest.
 *
 * Autorizacija:
 *  - Vercel Cron šalje zaglavlje "Authorization: Bearer <CRON_SECRET>" kada je
 *    u projektu postavljena ENV varijabla CRON_SECRET; ručni pozivi prihvaćaju
 *    se i kroz zaglavlje "x-ingest-secret".
 *
 * Trajanje: maxDuration = 300 s (Vercel Pro). Ingestija ima vlastiti vremenski
 * limit (deadlineMs) i obrađuje najviše INGEST_MAX_URLS po pokretanju —
 * nepromijenjeni dokumenti se preskaču pa se veliki korpusi "dovrše" kroz
 * nekoliko uzastopnih pokretanja.
 */
import { config } from '@/lib/config';
import { runIngest } from '@/lib/ingest/pipeline';
import { fetchTouristDb, syncTouristDocs, type TouristSyncStats } from '@/lib/ingest/tourist';
import { syncValpovstina, type ValpovstinaSyncStats } from '@/lib/ingest/valpovstina';
import { syncPokopi } from '@/lib/ingest/pokopi';
import { hepPlinUrls } from '@/lib/ingest/hepPlin';
import { HEP_ODS_URLS } from '@/lib/ingest/hepOds';
import { syncHepCijene } from '@/lib/ingest/hepCijene';
import { otpadUrls } from '@/lib/ingest/otpad';
import { syncOtpadKalendar } from '@/lib/ingest/otpadKalendar';
import { syncVodovodObavijesti, syncVodovodStranice } from '@/lib/ingest/vodovod';

export const runtime = 'nodejs';
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET;
  if (!secret) return false; // bez tajne ne dopuštamo pokretanje
  const bearer = req.headers.get('authorization');
  const custom = req.headers.get('x-ingest-secret');
  // Ručno pokretanje iz preglednika: dopuštamo i ?key=<CRON_SECRET> u adresi, da
  // administrator može pokrenuti ingest jednostavnim otvaranjem poveznice.
  const key = new URL(req.url).searchParams.get('key');
  return bearer === `Bearer ${secret}` || custom === secret || key === secret;
}

async function handle(req: Request): Promise<Response> {
  if (!authorized(req)) {
    return new Response(JSON.stringify({ error: 'Neovlašteno.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // scope=daily (ili homepage) → DNEVNO osvježavanje SVIH izvora o Valpovu uz
  // kratak prozor svježine (dailyFreshDays); inače (nedjeljom) veliki prolaz svih
  // izvora s uobičajenim prozorom. Novi sadržaj ima prioritet, a veliki se korpus
  // osvježava rotacijom kroz uzastopna pokretanja.
  const params = new URL(req.url).searchParams;
  const scope = params.get('scope');

  // scope=hep-plin → mjesečno: stranice HEP-Plina za kupce (popis iz izbornika naslovnice)
  // scope=otpad → dnevno: aktualni rasporedi i obavijesti o odvozu otpada (Urbanizam d.o.o.)
  if (scope === 'otpad') {
    const urls = await otpadUrls();
    const stats = await runIngest({ deadlineMs: 200_000, onlyUrls: urls, discover: false });
    // Novi PDF raspored → Claude jednom očita obojeni kalendar (datume po zonama).
    const kalendar = await syncOtpadKalendar(urls);
    return new Response(JSON.stringify({ ok: true, scope, urls: urls.length, stats, kalendar }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // scope=vodovod → mjesečno, nakon struje: Vodovod-Osijek (Podružnica Valpovo) + cjenik
  if (scope === 'vodovod') {
    const stranice = await syncVodovodStranice();
    const obavijesti = await syncVodovodObavijesti().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
    return new Response(JSON.stringify({ ok: true, scope, stranice, obavijesti }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // scope=hep-ods → mjesečno, nakon plina: zatvoren popis stranica HEP ODS-a (struja)
  if (scope === 'hep-ods') {
    // Cijene struje i plina (HEP ih objavljuje kao sliku i PDF) — lib/ingest/hepCijene.ts
    const cijene = await syncHepCijene();
    const stats = await runIngest({ deadlineMs: 180_000, onlyUrls: HEP_ODS_URLS });
    return new Response(JSON.stringify({ ok: true, scope, urls: HEP_ODS_URLS.length, cijene, stats }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (scope === 'hep-plin') {
    const urls = await hepPlinUrls();
    const stats = await runIngest({ deadlineMs: 280_000, onlyUrls: urls });
    return new Response(JSON.stringify({ ok: true, scope, urls: urls.length, stats }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // scope=valpovstina → SAMO sinkronizacija valpovstina.info (svaka 2 sata, 6–22 h):
  // najave (prekidi struje, događanja) mijenjaju se tijekom dana. Lagano, bez crawla.
  if (scope === 'valpovstina') {
    // Uz portal i raspored pokopa (Urbanizam) — mijenja se tijekom dana.
    const pokopi = await syncPokopi().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
    // Obavijesti Vodovoda-Osijek o prekidima vode u Valpovu (mijenjaju se tijekom dana).
    const vodovod = await syncVodovodObavijesti().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
    try {
      const valpovstina = await syncValpovstina();
      return new Response(JSON.stringify({ ok: true, scope, valpovstina, pokopi, vodovod }), {
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (e) {
      console.error('[ingest] valpovstina.info nije sinkroniziran:', e);
      return new Response(JSON.stringify({ ok: false, scope, error: e instanceof Error ? e.message : String(e) }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }
  const isDaily = scope === 'daily' || scope === 'homepage';
  // Najciljanije: ?only=url1,url2 obrađuje SAMO te stranice (+ PDF/slike koje na
  // njima otkrije) i forsira obradu — npr. stranica Službenih glasnika i svi njezini
  // PDF-ovi, bez trošenja vremena na ostatak sjedišta.
  const onlyParam = params.get('only');
  const onlyUrls = onlyParam
    ? onlyParam.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  // Ciljano ručno pokretanje: ?hosts=domena1,domena2 obrađuje SAMO te domene i
  // forsira osvježavanje (freshDays=0) — brzo povlačenje pojedinih izvora.
  const hostsParam = params.get('hosts');
  const explicitHosts = hostsParam
    ? hostsParam.split(',').map((s) => s.trim()).filter(Boolean)
    : null;
  const onlyHosts = explicitHosts ?? undefined; // dnevno i nedjeljno = SVI izvori
  const freshDays = explicitHosts ? 0 : isDaily ? config.dailyFreshDays : undefined;

  const startedAt = Date.now();

  // Turistički vodič (visitlogic-mvp): samo u redovnim (cron) prolazima, ne kod
  // ciljanih ?only= / ?hosts= pokretanja. Greška se bilježi, ingest se nastavlja.
  let tourist: TouristSyncStats | { error: string } | undefined;
  if (!onlyUrls && !explicitHosts && config.touristSourceUrl) {
    try {
      tourist = await syncTouristDocs(await fetchTouristDb());
    } catch (e) {
      console.error('[ingest] Turistički vodič nije sinkroniziran:', e);
      tourist = { error: e instanceof Error ? e.message : String(e) };
    }
  }

  // valpovstina.info (sekundarni izvor): samo aktualne objave o Valpovu; istekle se brišu.
  let valpovstina: ValpovstinaSyncStats | { error: string } | undefined;
  if (!onlyUrls && !explicitHosts) {
    try {
      valpovstina = await syncValpovstina();
    } catch (e) {
      console.error('[ingest] valpovstina.info nije sinkroniziran:', e);
      valpovstina = { error: e instanceof Error ? e.message : String(e) };
    }
  }

  // 280 s vlastitog limita (umanjeno za vrijeme sinkronizacije vodiča) ostavlja
  // prostor za uredno zatvaranje prije 300 s.
  const deadlineMs = 280_000 - (Date.now() - startedAt);
  const stats = await runIngest({ deadlineMs, onlyUrls, onlyHosts, freshDays });

  const scopeLabel = onlyUrls ? 'only' : (scope ?? (explicitHosts ? 'hosts' : 'full'));
  return new Response(JSON.stringify({ ok: true, scope: scopeLabel, tourist, valpovstina, stats }), {
    headers: { 'Content-Type': 'application/json' },
  });
}

export const GET = handle;   // Vercel Cron poziva GET
export const POST = handle;  // ručno pokretanje (curl)
