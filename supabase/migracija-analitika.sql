-- ===========================================================================
-- Analitika pitanja (stranica /admin) — jednokratna migracija
-- Pokrenuti u Supabase → SQL Editor → New query → zalijepiti → Run.
-- Sigurno za ponovno pokretanje (IF NOT EXISTS). Ne briše i ne mijenja postojeće zapise.
-- ===========================================================================

-- Nova obilježja zapisa razgovora (popunjava ih /api/chat od trenutka migracije)
alter table conversation_logs add column if not exists zemlja     text;     -- ISO kod zemlje (Vercel geolokacija IP-a), npr. HR
alter table conversation_logs add column if not exists uredaj     text;     -- mobitel | tablet | racunalo
alter table conversation_logs add column if not exists redni_broj smallint; -- koje je ovo pitanje u razgovoru (1, 2, 3 …)

-- Zaštita prijave administratora: neuspjeli pokušaji (samo sažetak IP adrese, briše se nakon 24 h)
create table if not exists admin_pokusaji (
  ip      text        not null,
  vrijeme timestamptz not null default now()
);
create index if not exists admin_pokusaji_ip_idx on admin_pokusaji (ip, vrijeme desc);
alter table admin_pokusaji enable row level security;  -- pristup samo service-role ključem (poslužitelj)
