-- =====================================================================
-- 판매 채널: 도매 / 스마트스토어(고메365) / 공구
--   trades.channel        전표가 어느 채널 매출인지
--   group_buys            공구 (진행자·기간·수수료율)
--   trade_items.ext_ref   스마트스토어 상품주문번호 (같은 주문 두 번 들어가는 것 방지)
--   channel_products      스마트스토어 상품명 ↔ 우리 상품 연결 (한 번 연결하면 다음부터 자동)
-- =====================================================================

create table if not exists group_buys (
  id                 bigint generated always as identity primary key,
  name               text not null,                         -- 예: 12월 양갈비 공구 (OO님)
  leader_partner_id  bigint references partners(id),        -- 공구 진행자 (인플루언서·카페 등)
  start_date         date,
  end_date           date,
  commission_rate    numeric(5,2) not null default 0,       -- 진행자 수수료 % (매출 공급가액 기준)
  status             text not null default '준비' check (status in ('준비','진행','마감','정산완료')),
  memo               text,
  created_at         timestamptz not null default now()
);

alter table trades add column if not exists channel text not null default '도매'
  check (channel in ('도매','스마트스토어','공구','기타'));
alter table trades add column if not exists group_buy_id bigint references group_buys(id);
create index if not exists trades_channel_idx on trades (channel);
create index if not exists trades_group_buy_idx on trades (group_buy_id);

alter table trade_items add column if not exists ext_ref text;
create unique index if not exists trade_items_ext_ref_uq on trade_items (ext_ref) where ext_ref is not null;

create table if not exists channel_products (
  id          bigint generated always as identity primary key,
  channel     text not null default '스마트스토어',
  ext_name    text not null,                -- 스마트스토어 상품명 / 옵션
  product_id  bigint not null references products(id),
  unit_qty    numeric(10,3) not null default 1 check (unit_qty > 0),  -- 1개 팔면 몇 kg 빠지는지
  unique (channel, ext_name)
);

-- ---------- 뷰에 채널 정보 붙이기 (맨 뒤에 열 추가) ----------
create or replace view v_trade_lines with (security_invoker = true) as
select
  ti.id, ti.trade_id, t.trade_no, t.kind, t.trade_date, t.partner_id,
  pa.name  as partner_name, pa.biz_no as partner_biz_no,
  ti.line_no, ti.product_id, p.code as product_code, p.name as product_name,
  p.species, p.cut, p.origin, p.unit, p.tax_type,
  ti.trace_no, ti.box_qty, ti.qty, ti.unit_price, ti.supply_amount, ti.vat,
  ti.supply_amount + ti.vat as total_amount,
  ti.memo,
  kind_stock_sign(t.kind) * ti.qty as stock_qty,
  t.channel, t.group_buy_id, ti.ext_ref
from trade_items ti
join trades   t  on t.id  = ti.trade_id
join products p  on p.id  = ti.product_id
join partners pa on pa.id = t.partner_id;

create or replace view v_trades with (security_invoker = true) as
select
  t.id, t.trade_no, t.kind, t.trade_date, t.partner_id, pa.name as partner_name,
  t.memo, t.created_at,
  coalesce(count(ti.id), 0)              as line_count,
  coalesce(sum(ti.qty), 0)               as total_qty,
  coalesce(sum(ti.box_qty), 0)           as total_box,
  coalesce(sum(ti.supply_amount), 0)     as supply_amount,
  coalesce(sum(ti.vat), 0)               as vat,
  coalesce(sum(ti.supply_amount + ti.vat), 0) as total_amount,
  (select string_agg(distinct p.name, ', ')
     from trade_items x join products p on p.id = x.product_id
    where x.trade_id = t.id)             as product_names,
  t.channel, t.group_buy_id, gb.name as group_buy_name
from trades t
join partners pa on pa.id = t.partner_id
left join group_buys gb on gb.id = t.group_buy_id
left join trade_items ti on ti.trade_id = t.id
group by t.id, pa.name, gb.name;

create or replace view v_profit_lines with (security_invoker = true) as
select
  l.trade_id, l.trade_no, l.kind, l.trade_date, l.partner_id, l.partner_name,
  l.product_id, l.product_code, l.product_name, l.species,
  kind_balance_sign(l.kind) * l.qty            as qty,
  kind_balance_sign(l.kind) * l.supply_amount  as sales,
  round(kind_balance_sign(l.kind) * l.qty * c.avg_cost) as cost,
  kind_balance_sign(l.kind) * l.supply_amount
    - round(kind_balance_sign(l.kind) * l.qty * c.avg_cost) as profit,
  l.channel, l.group_buy_id
from v_trade_lines l
join v_product_cost c on c.product_id = l.product_id
where l.kind in ('매출','매출반품');

-- 공구별 성적표
create or replace view v_group_buy_summary with (security_invoker = true) as
select
  g.id, g.name, g.leader_partner_id, pa.name as leader_name, g.start_date, g.end_date,
  g.commission_rate, g.status, g.memo,
  count(distinct pl.trade_id)        as trade_count,
  coalesce(sum(pl.qty), 0)           as qty,
  coalesce(sum(pl.sales), 0)         as sales,
  coalesce(sum(pl.cost), 0)          as cost,
  coalesce(sum(pl.profit), 0)        as profit,
  round(coalesce(sum(pl.sales), 0) * g.commission_rate / 100) as commission,
  coalesce(sum(pl.profit), 0) - round(coalesce(sum(pl.sales), 0) * g.commission_rate / 100) as net_profit
from group_buys g
left join partners pa on pa.id = g.leader_partner_id
left join v_profit_lines pl on pl.group_buy_id = g.id
group by g.id, pa.name;

-- ---------- 전표 저장 함수: 채널·공구·외부주문번호까지 저장 ----------
create or replace function save_trade(p jsonb) returns bigint
language plpgsql as $$
declare
  v_id      bigint := nullif(p->>'id', '')::bigint;
  v_kind    text   := p->>'kind';
  v_date    date   := coalesce(nullif(p->>'trade_date','')::date, current_date);
  v_channel text   := coalesce(nullif(p->>'channel',''), '도매');
  v_gb      bigint := nullif(p->>'group_buy_id','')::bigint;
  v_prefix  text;
  v_seq     int;
  v_no      text;
  it        jsonb;
  n         int := 0;
  v_tax     text;
  v_supply  numeric;
  v_vat     numeric;
begin
  if v_kind not in ('매입','매출','매입반품','매출반품') then
    raise exception '전표 종류가 올바르지 않습니다: %', v_kind;
  end if;
  if jsonb_array_length(coalesce(p->'items','[]'::jsonb)) = 0 then
    raise exception '품목이 한 줄 이상 있어야 합니다';
  end if;
  if v_kind like '매입%' then v_channel := '도매'; v_gb := null; end if;  -- 채널은 매출 쪽에만
  if v_channel <> '공구' then v_gb := null; end if;

  if v_id is null then
    v_prefix := case v_kind when '매입' then 'P' when '매출' then 'S'
                            when '매입반품' then 'PR' else 'SR' end
                || to_char(v_date, 'YYYYMMDD') || '-';
    perform pg_advisory_xact_lock(hashtext(v_prefix));
    select coalesce(max(substring(trade_no from length(v_prefix) + 1)::int), 0) + 1
      into v_seq from trades where trade_no like v_prefix || '%';
    v_no := v_prefix || lpad(v_seq::text, 3, '0');
    insert into trades (trade_no, kind, trade_date, partner_id, memo, channel, group_buy_id)
    values (v_no, v_kind, v_date, (p->>'partner_id')::bigint, p->>'memo', v_channel, v_gb)
    returning id into v_id;
  else
    update trades set kind = v_kind, trade_date = v_date, partner_id = (p->>'partner_id')::bigint,
           memo = p->>'memo', channel = v_channel, group_buy_id = v_gb, updated_at = now()
     where id = v_id;
    if not found then raise exception '전표를 찾을 수 없습니다: %', v_id; end if;
    delete from trade_items where trade_id = v_id;
  end if;

  for it in select * from jsonb_array_elements(p->'items') loop
    n := n + 1;
    select tax_type into v_tax from products where id = (it->>'product_id')::bigint;
    if v_tax is null then raise exception '%번째 줄: 상품을 찾을 수 없습니다', n; end if;
    v_supply := coalesce(nullif(it->>'supply_amount','')::numeric,
                         round((it->>'qty')::numeric * (it->>'unit_price')::numeric));
    v_vat    := coalesce(nullif(it->>'vat','')::numeric,
                         case when v_tax = '과세' then round(v_supply * 0.1) else 0 end);
    insert into trade_items (trade_id, line_no, product_id, trace_no, box_qty, qty,
                             unit_price, supply_amount, vat, memo, ext_ref)
    values (v_id, n, (it->>'product_id')::bigint, nullif(trim(it->>'trace_no'), ''),
            coalesce(nullif(it->>'box_qty','')::numeric, 0), (it->>'qty')::numeric,
            coalesce(nullif(it->>'unit_price','')::numeric, 0), v_supply, v_vat,
            nullif(it->>'memo',''), nullif(trim(it->>'ext_ref'), ''));
  end loop;
  return v_id;
end $$;

-- ---------- 보안 ----------
do $$
declare t text;
begin
  foreach t in array array['group_buys','channel_products'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists staff_all on %I', t);
    execute format('create policy staff_all on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;
revoke execute on function save_trade(jsonb) from public;
grant  execute on function save_trade(jsonb) to authenticated;
