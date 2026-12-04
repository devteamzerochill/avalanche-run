-- Bot review (DECISIONS 108): how human each race winner's and each checked solo run's
-- inputs looked, written by the race server (server/humanity.mjs). Every scored ride is
-- kept, flagged or not, so the thresholds can be set from real play; a flag asks a person
-- to look and never changes a result. Read it in the database (or a later admin page).
-- On zerochill.com this is drizzle migration 0369_avalanche_ride_signals (applied 2026-12-04).
create table public.avalanche_ride_signals (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('race', 'solo')),
  user_id uuid not null,
  race_id text,            -- race rides
  run_key text,            -- solo rides (the score's idempotency key)
  seed bigint not null,
  metrics jsonb not null,  -- seconds, changesPerSec, distinctTx, maxHoldS, nearMisses, edgeSd, jumps, leadSd
  flagged boolean not null default false,
  reasons text[] not null default '{}',
  reviewed text,           -- a reviewer's note, filled in by hand
  created_at timestamptz not null default now(),
  unique nulls not distinct (kind, user_id, race_id, run_key) -- race rows leave run_key empty, solo rows race_id: equal empties so a repeat is skipped
);
create index avalanche_ride_signals_flagged on public.avalanche_ride_signals (created_at desc) where flagged;
alter table public.avalanche_ride_signals enable row level security;
revoke all on table public.avalanche_ride_signals from public, anon, authenticated;

create function public.avalanche_ride_signal(p_kind text, p_user uuid, p_race text, p_key text, p_seed bigint, p_metrics jsonb, p_flagged boolean, p_reasons text[])
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform _race_guard();
  if p_kind not in ('race', 'solo') or p_user is null or p_metrics is null then
    raise exception 'bad ride signal' using errcode = '22023';
  end if;
  insert into avalanche_ride_signals (kind, user_id, race_id, run_key, seed, metrics, flagged, reasons)
  values (p_kind, p_user, nullif(p_race, ''), nullif(p_key, ''), p_seed, p_metrics, coalesce(p_flagged, false), coalesce(p_reasons, '{}'))
  on conflict (kind, user_id, race_id, run_key) do nothing;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.avalanche_ride_signal(text, uuid, text, text, bigint, jsonb, boolean, text[]) from public, anon, authenticated;
grant execute on function public.avalanche_ride_signal(text, uuid, text, text, bigint, jsonb, boolean, text[]) to service_role, authenticated; -- _race_guard decides
