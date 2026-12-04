-- Advertise the payout rules to servers that understand podium settlement.
create or replace function public.race_open(p_race text, p_seed bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v jsonb;
begin
  perform _race_guard();
  insert into avalanche_races (id, seed, entry_fee, prize_pct)
  select p_race, p_seed, entry_fee, prize_pct from avalanche_race_config
  returning jsonb_build_object('id', id, 'fee', entry_fee, 'prize_pct', prize_pct, 'podium', true) into v;
  return v;
end $$;

create function public.race_settle_podium(p_race text, p_results jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r avalanche_races;
  riders integer;
  updated integer;
  shares integer[];
  fee integer;
  recipient uuid;
  standings jsonb := '{}'::jsonb;
  winners uuid[];
  winner_prize integer;
  row record;
begin
  perform _race_guard();
  select * into r from avalanche_races where id = p_race for update;
  if not found or r.status <> 'racing' then
    return jsonb_build_object('ok', false, 'reason', 'not racing');
  end if;
  select count(*) into riders from avalanche_race_entries where race_id = p_race;
  if riders < 2 or jsonb_array_length(p_results) is distinct from riders then
    raise exception 'incomplete race standings';
  end if;

  update avalanche_race_entries e
  set place = s.place, death_tick = s.death_tick, distance = s.distance
  from jsonb_to_recordset(p_results) s(user_id uuid, place integer, death_tick integer, distance integer)
  where e.race_id = p_race and e.user_id = s.user_id;
  get diagnostics updated = row_count;
  if updated <> riders or exists (
    select 1 from (
      select place, rank() over (order by place) as expected
      from avalanche_race_entries where race_id = p_race
    ) ranked where place is distinct from expected
  ) then
    raise exception 'invalid race standings';
  end if;

  fee := case when riders = 2 then 0 else r.pot / 10 end;
  -- Keep whole-Shard rounding in the podium. Third gets the remainder.
  shares := case when riders = 2 then array[r.pot] else
    array[r.pot / 2, r.pot * 3 / 4 - r.pot / 2, r.pot - fee - r.pot * 3 / 4] end;

  -- A tie pools the prizes for the ranks it occupies. A stable UUID order
  -- allocates any indivisible Shards without increasing the house fee.
  for row in
    with ranked as (
      select user_id, place, count(*) over (partition by place) as tied,
        row_number() over (partition by place order by user_id) as member
      from avalanche_race_entries where race_id = p_race
    ), pools as (
      select ranked.*, coalesce((select sum(shares[i::integer])
        from generate_series(place::bigint, place + tied - 1) as slot(i)), 0) as pool
      from ranked
    )
    select user_id, (pool / tied + case when member <= pool % tied then 1 else 0 end)::integer as amount
    from pools where pool > 0
  loop
    if row.amount > 0 then
      perform shards_credit(row.user_id, row.amount, 'avalanche race ' || p_race || ' prize');
      update avalanche_race_entries set prize = row.amount where race_id = p_race and user_id = row.user_id;
      standings := standings || jsonb_build_object(row.user_id::text, row.amount);
    end if;
  end loop;

  select array_agg(user_id order by user_id), min(prize) into winners, winner_prize
  from avalanche_race_entries where race_id = p_race and place = 1;
  select house_user into recipient from avalanche_race_config where id = 1;
  if recipient is not null and fee > 0 then
    perform shards_credit(recipient, fee, 'avalanche race ' || p_race || ' house fee');
  end if;
  update avalanche_races set status = 'settled', settled_at = now(), prize = r.pot - fee,
    house = case when recipient is null then 0 else fee end,
    burned = case when recipient is null then fee else 0 end
  where id = p_race;
  return jsonb_build_object('ok', true, 'pot', r.pot, 'prize', r.pot - fee,
    'each', winner_prize, 'winners', winners, 'payouts', standings,
    'house', case when recipient is null then 0 else fee end,
    'burned', case when recipient is null then fee else 0 end);
end $$;

revoke all on function public.race_settle_podium(text, jsonb) from public, anon, authenticated;
grant execute on function public.race_settle_podium(text, jsonb) to service_role, authenticated;
