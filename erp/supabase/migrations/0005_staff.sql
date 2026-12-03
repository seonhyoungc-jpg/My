-- =====================================================================
-- 직원 명단: 여기 등록된 사람만 장부를 볼 수 있습니다.
-- (Supabase는 기본으로 아무나 회원가입이 되기 때문에, "로그인만 하면 다 보임"은 위험)
--
-- 직원 추가:  insert into staff (user_id, name) select id, '홍길동' from auth.users where email = '직원@메일';
-- 직원 빼기:  delete from staff where name = '홍길동';
-- =====================================================================
create table if not exists staff (
  user_id     uuid primary key,
  name        text not null,
  role        text not null default '직원' check (role in ('사장','직원')),
  created_at  timestamptz not null default now()
);

-- 지금 로그인한 사람이 직원 명단에 있나? (명단 표 자체는 잠가두고 이 함수로만 확인)
create or replace function is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where user_id = current_user_id())
$$;
revoke execute on function is_staff() from public;
grant  execute on function is_staff() to authenticated;

alter table staff enable row level security;
drop policy if exists staff_read on staff;
create policy staff_read on staff for select to authenticated using (is_staff());

-- 모든 장부 표: "로그인한 사람" → "직원 명단에 있는 사람"
do $$
declare t text;
begin
  foreach t in array array['company','products','partners','trades','trade_items','payments',
                           'stock_adjustments','tax_invoices','group_buys','channel_products'] loop
    execute format('drop policy if exists staff_all on %I', t);
    execute format('create policy staff_all on %I for all to authenticated using (is_staff()) with check (is_staff())', t);
  end loop;
end $$;

drop policy if exists own_shortcuts on shortcuts;
create policy own_shortcuts on shortcuts for all to authenticated
  using (user_id = current_user_id() and is_staff()) with check (user_id = current_user_id() and is_staff());
