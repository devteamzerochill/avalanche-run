-- Run with psql against local Supabase after applying the podium migration.
-- Uses the local stand-in wallet and rolls back every test race and balance.
begin;
select set_config('request.jwt.claim.role', 'service_role', true);

do $$
declare
  players uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  house uuid := gen_random_uuid();
  p uuid;
  race_id text;
  places integer[];
  expected integer[];
  result jsonb;
  rider_count integer;
  slot integer;
  prior_house integer;
  prior_balances integer[];
begin
  foreach p in array players || house loop
    insert into auth.users(id, email) values (p, p || '@example.test');
  end loop;
  update avalanche_race_config set house_user = house, entry_fee = 10 where id = 1;

  for slot in 1..4 loop
    case slot
      when 1 then places := array[1,2]; expected := array[20,0];
      when 2 then places := array[1,1]; expected := array[10,10];
      when 3 then places := array[1,2,3]; expected := array[15,7,5];
      when 4 then places := array[1,2,2,4]; expected := array[20,8,8,0];
    end case;
    rider_count := cardinality(places);
    race_id := 'test-podium-' || gen_random_uuid();
    prior_house := shards_balance(house);
    prior_balances := array(select shards_balance(player) from unnest(players) with ordinality p(player, i) order by i);
    assert (race_open(race_id, 42)->>'podium')::boolean, 'missing podium capability';
    for i in 1..rider_count loop
      assert (race_check_in(race_id, players[i])->>'ok')::boolean, 'check-in failed';
    end loop;
    perform race_start(race_id);

    result := race_settle_podium(race_id, (select jsonb_agg(jsonb_build_object(
      'user_id', players[i], 'place', places[i], 'death_tick', 60, 'distance', 100
    )) from generate_series(1, rider_count) i));
    assert (result->>'ok')::boolean, 'settlement failed';
    for i in 1..rider_count loop
      assert coalesce((result->'payouts'->>players[i]::text)::integer, 0) = expected[i],
        'unexpected prize in scenario ' || slot || ', player ' || i;
      assert shards_balance(players[i]) = prior_balances[i] - 10 + expected[i], 'wallet movement differs from prize';
    end loop;
    assert shards_balance(house) - prior_house = case when rider_count = 2 then 0 else rider_count end,
      'unexpected Zero Chill fee in scenario ' || slot;
    assert not (race_settle_podium(race_id, '[]')->>'ok')::boolean, 'duplicate settlement paid';
  end loop;
  raise notice 'Passed duel, tied duel, podium, tied podium, and duplicate settlement checks';
end $$;
rollback;
