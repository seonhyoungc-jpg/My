-- =====================================================================
-- 고메 유통관리시스템 — 데이터베이스 구조 (Supabase / PostgreSQL)
--
-- 쉽게 말하면 "장부 9권"을 만드는 파일입니다.
--   company           회사 정보 (거래명세서 맨 위에 찍히는 우리 회사)
--   products          상품 대장
--   partners          거래처 대장
--   trades            전표 (매입·매출·반품 한 건 = 한 장)
--   trade_items       전표 안의 품목 줄
--   payments          수금·지급 (돈 받고 준 기록)
--   stock_adjustments 재고 조정 (파손·감량·실사 차이)
--   tax_invoices      세금계산서·계산서 발행 기록
--
-- 재고·미수금·이익은 따로 적지 않고, 위 기록을 더해서 "자동 계산"합니다(v_ 로 시작하는 뷰).
-- =====================================================================

-- ---------- 1. 회사 정보 (한 줄만 존재) ----------
create table if not exists company (
  id          int primary key default 1 check (id = 1),
  name        text not null default '우리 회사',
  biz_no      text,          -- 사업자등록번호
  ceo         text,
  address     text,
  phone       text,
  fax         text,
  biz_type    text,          -- 업태
  biz_item    text,          -- 종목
  bank_info   text,          -- 거래명세서 하단에 찍을 입금 계좌
  updated_at  timestamptz not null default now()
);
insert into company (id) values (1) on conflict do nothing;

-- ---------- 2. 상품 ----------
create table if not exists products (
  id          bigint generated always as identity primary key,
  code        text not null unique,
  name        text not null,
  species     text not null default '양' check (species in ('양','소','돼지','닭','기타')),
  cut         text,                      -- 부위 (예: 숄더랙, 프렌치랙)
  origin      text,                      -- 원산지 (예: 호주산, 국내산)
  storage     text not null default '냉동' check (storage in ('냉장','냉동','상온')),
  unit        text not null default 'kg',
  tax_type    text not null default '면세' check (tax_type in ('면세','과세')),
  buy_price   numeric(12,2) not null default 0,   -- 기본 매입단가
  sell_price  numeric(12,2) not null default 0,   -- 기본 매출단가
  is_active   boolean not null default true,
  memo        text,
  created_at  timestamptz not null default now()
);

-- ---------- 3. 거래처 ----------
create table if not exists partners (
  id              bigint generated always as identity primary key,
  code            text not null unique,
  name            text not null,
  kind            text not null default '매출처' check (kind in ('매입처','매출처','공통')),
  biz_no          text,
  ceo             text,
  biz_type        text,
  biz_item        text,
  phone           text,
  email           text,          -- 세금계산서 받을 메일
  address         text,
  opening_balance numeric(14,0) not null default 0,  -- 기초잔액: +면 받을 돈, -면 줄 돈
  credit_limit    numeric(14,0),                     -- 외상 한도
  is_active       boolean not null default true,
  memo            text,
  created_at      timestamptz not null default now()
);

-- ---------- 4. 전표 (머리) ----------
create table if not exists trades (
  id          bigint generated always as identity primary key,
  trade_no    text not null unique,                 -- 예: S20261203-001
  kind        text not null check (kind in ('매입','매출','매입반품','매출반품')),
  trade_date  date not null default current_date,
  partner_id  bigint not null references partners(id),
  memo        text,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists trades_date_idx on trades (trade_date);
create index if not exists trades_partner_idx on trades (partner_id);

-- ---------- 5. 전표 품목 줄 ----------
create table if not exists trade_items (
  id             bigint generated always as identity primary key,
  trade_id       bigint not null references trades(id) on delete cascade,
  line_no        int not null default 1,
  product_id     bigint not null references products(id),
  trace_no       text,                       -- 이력번호(국내산) / 수입유통식별번호(수입산)
  box_qty        numeric(10,2) not null default 0,
  qty            numeric(12,3) not null check (qty > 0),   -- 수량(kg 등 상품 단위)
  unit_price     numeric(12,2) not null default 0,
  supply_amount  numeric(14,0) not null default 0,  -- 공급가액
  vat            numeric(14,0) not null default 0,  -- 부가세 (면세면 0)
  memo           text
);
create index if not exists trade_items_trade_idx on trade_items (trade_id);
create index if not exists trade_items_product_idx on trade_items (product_id);
create index if not exists trade_items_trace_idx on trade_items (trace_no);

-- ---------- 6. 수금·지급 ----------
create table if not exists payments (
  id          bigint generated always as identity primary key,
  pay_date    date not null default current_date,
  kind        text not null check (kind in ('수금','지급')),
  partner_id  bigint not null references partners(id),
  amount      numeric(14,0) not null check (amount <> 0),
  method      text not null default '계좌이체' check (method in ('현금','계좌이체','카드','어음','상계','기타')),
  memo        text,
  created_at  timestamptz not null default now()
);
create index if not exists payments_partner_idx on payments (partner_id, pay_date);

-- ---------- 7. 재고 조정 ----------
create table if not exists stock_adjustments (
  id          bigint generated always as identity primary key,
  adj_date    date not null default current_date,
  product_id  bigint not null references products(id),
  trace_no    text,
  qty         numeric(12,3) not null check (qty <> 0),  -- +는 늘림, -는 줄임
  reason      text not null default '실사 차이',
  created_at  timestamptz not null default now()
);

-- ---------- 8. 세금계산서·계산서 발행 기록 ----------
create table if not exists tax_invoices (
  id             bigint generated always as identity primary key,
  direction      text not null check (direction in ('매출','매입')),
  doc_type       text not null check (doc_type in ('세금계산서','계산서')),  -- 과세=세금계산서, 면세=계산서
  partner_id     bigint not null references partners(id),
  issue_date     date not null,
  period_from    date,
  period_to      date,
  supply_amount  numeric(14,0) not null,
  vat            numeric(14,0) not null default 0,
  status         text not null default '발행대기' check (status in ('발행대기','발행완료','취소')),
  approval_no    text,           -- 국세청 승인번호
  memo           text,
  created_at     timestamptz not null default now()
);

-- =====================================================================
-- 계산 규칙 (뷰)
-- =====================================================================

-- 전표 종류별 "부호": 재고에 + 인지 -, 거래처 잔액에 + 인지 -
--   매입     : 재고 +, 잔액 - (줄 돈이 늘어남)
--   매입반품 : 재고 -, 잔액 +
--   매출     : 재고 -, 잔액 + (받을 돈이 늘어남)
--   매출반품 : 재고 +, 잔액 -
create or replace function kind_stock_sign(k text) returns int
language sql immutable as $$
  select case k when '매입' then 1 when '매출반품' then 1 else -1 end
$$;
create or replace function kind_balance_sign(k text) returns int
language sql immutable as $$
  select case k when '매출' then 1 when '매입반품' then 1 else -1 end
$$;

-- 전표 품목을 한 줄씩 펼친 기본 뷰
create or replace view v_trade_lines with (security_invoker = true) as
select
  ti.id, ti.trade_id, t.trade_no, t.kind, t.trade_date, t.partner_id,
  pa.name  as partner_name, pa.biz_no as partner_biz_no,
  ti.line_no, ti.product_id, p.code as product_code, p.name as product_name,
  p.species, p.cut, p.origin, p.unit, p.tax_type,
  ti.trace_no, ti.box_qty, ti.qty, ti.unit_price, ti.supply_amount, ti.vat,
  ti.supply_amount + ti.vat as total_amount,
  ti.memo,
  kind_stock_sign(t.kind) * ti.qty as stock_qty
from trade_items ti
join trades   t  on t.id  = ti.trade_id
join products p  on p.id  = ti.product_id
join partners pa on pa.id = t.partner_id;

-- 전표 목록 (합계 포함)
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
    where x.trade_id = t.id)             as product_names
from trades t
join partners pa on pa.id = t.partner_id
left join trade_items ti on ti.trade_id = t.id
group by t.id, pa.name;

-- 상품별 평균 매입단가 (가중평균: 매입금액 합 / 매입수량 합, 반품 차감)
create or replace view v_product_cost with (security_invoker = true) as
select
  p.id as product_id,
  case when sum(case when t.kind in ('매입','매입반품') then kind_stock_sign(t.kind) * ti.qty end) > 0
       then sum(case when t.kind in ('매입','매입반품') then kind_stock_sign(t.kind) * ti.supply_amount end)
          / sum(case when t.kind in ('매입','매입반품') then kind_stock_sign(t.kind) * ti.qty end)
       else p.buy_price end as avg_cost
from products p
left join trade_items ti on ti.product_id = p.id
left join trades t on t.id = ti.trade_id
group by p.id, p.buy_price;

-- 상품별 현재 재고
create or replace view v_stock with (security_invoker = true) as
with moves as (
  select ti.product_id, kind_stock_sign(t.kind) * ti.qty as qty,
         kind_stock_sign(t.kind) * ti.box_qty as box_qty
    from trade_items ti join trades t on t.id = ti.trade_id
  union all
  select product_id, qty, 0 from stock_adjustments
)
select
  p.id as product_id, p.code, p.name, p.species, p.cut, p.origin, p.storage, p.unit, p.is_active,
  coalesce(sum(m.qty), 0)     as qty,
  coalesce(sum(m.box_qty), 0) as box_qty,
  round(c.avg_cost, 2)        as avg_cost,
  round(coalesce(sum(m.qty), 0) * c.avg_cost) as stock_value
from products p
left join moves m on m.product_id = p.id
join v_product_cost c on c.product_id = p.id
group by p.id, c.avg_cost;

-- 이력번호별 재고 (축산물 이력제)
create or replace view v_stock_by_trace with (security_invoker = true) as
with moves as (
  select ti.product_id, coalesce(nullif(trim(ti.trace_no), ''), '(이력번호 없음)') as trace_no,
         kind_stock_sign(t.kind) * ti.qty as qty,
         case when t.kind = '매입' then t.trade_date end as in_date
    from trade_items ti join trades t on t.id = ti.trade_id
  union all
  select product_id, coalesce(nullif(trim(trace_no), ''), '(이력번호 없음)'), qty, null
    from stock_adjustments
)
select
  m.product_id, p.code, p.name, p.species, p.origin, m.trace_no,
  sum(m.qty) as qty,
  min(m.in_date) as first_in_date
from moves m join products p on p.id = m.product_id
group by m.product_id, p.code, p.name, p.species, p.origin, m.trace_no;

-- 거래처 원장: 전표 + 수금/지급을 날짜순으로, 잔액 누계 포함
create or replace view v_ledger with (security_invoker = true) as
with entries as (
  select t.partner_id, t.trade_date as entry_date, t.created_at, '전표'::text as source, t.id as source_id,
         t.kind, t.trade_no as ref_no,
         coalesce(sum(ti.supply_amount + ti.vat), 0) as amount,
         kind_balance_sign(t.kind) * coalesce(sum(ti.supply_amount + ti.vat), 0) as delta,
         t.memo
    from trades t left join trade_items ti on ti.trade_id = t.id
   group by t.id
  union all
  select partner_id, pay_date, created_at, '수금지급', id, kind, method, amount,
         case kind when '수금' then -amount else amount end, memo
    from payments
)
select e.*, pa.name as partner_name,
       pa.opening_balance + sum(e.delta) over (
         partition by e.partner_id order by e.entry_date, e.created_at, e.source, e.source_id
         rows between unbounded preceding and current row) as balance
from entries e join partners pa on pa.id = e.partner_id;

-- 거래처별 잔액 (미수금 / 미지급)
create or replace view v_partner_balance with (security_invoker = true) as
select
  pa.id as partner_id, pa.code, pa.name, pa.kind, pa.phone, pa.credit_limit, pa.is_active,
  pa.opening_balance,
  coalesce(sum(case when e.kind = '매출'     then e.amount end), 0) as sales,
  coalesce(sum(case when e.kind = '매출반품' then e.amount end), 0) as sales_return,
  coalesce(sum(case when e.kind = '수금'     then e.amount end), 0) as received,
  coalesce(sum(case when e.kind = '매입'     then e.amount end), 0) as purchases,
  coalesce(sum(case when e.kind = '매입반품' then e.amount end), 0) as purchase_return,
  coalesce(sum(case when e.kind = '지급'     then e.amount end), 0) as paid,
  pa.opening_balance + coalesce(sum(e.delta), 0) as balance,   -- +받을 돈 / -줄 돈
  max(e.entry_date) as last_date
from partners pa
left join (
  select partner_id, entry_date, kind, amount, delta from v_ledger
) e on e.partner_id = pa.id
group by pa.id;

-- 매출 이익 (매출 줄마다 평균 매입단가로 원가 계산)
create or replace view v_profit_lines with (security_invoker = true) as
select
  l.trade_id, l.trade_no, l.kind, l.trade_date, l.partner_id, l.partner_name,
  l.product_id, l.product_code, l.product_name, l.species,
  kind_balance_sign(l.kind) * l.qty            as qty,
  kind_balance_sign(l.kind) * l.supply_amount  as sales,
  round(kind_balance_sign(l.kind) * l.qty * c.avg_cost) as cost,
  kind_balance_sign(l.kind) * l.supply_amount
    - round(kind_balance_sign(l.kind) * l.qty * c.avg_cost) as profit
from v_trade_lines l
join v_product_cost c on c.product_id = l.product_id
where l.kind in ('매출','매출반품');

-- 계산서 발행 대상: 거래처 × 월 × 과세구분 별 합계
create or replace view v_invoice_candidates with (security_invoker = true) as
select
  case when l.kind in ('매출','매출반품') then '매출' else '매입' end as direction,
  case l.tax_type when '과세' then '세금계산서' else '계산서' end   as doc_type,
  l.partner_id, l.partner_name, l.partner_biz_no,
  to_char(l.trade_date, 'YYYY-MM') as month,
  sum(case when l.kind in ('매출','매입') then 1 else -1 end * l.supply_amount) as supply_amount,
  sum(case when l.kind in ('매출','매입') then 1 else -1 end * l.vat)           as vat,
  count(distinct l.trade_id) as trade_count
from v_trade_lines l
group by 1, 2, l.partner_id, l.partner_name, l.partner_biz_no, 6;

-- =====================================================================
-- 전표 저장 함수: 머리 + 품목을 한 번에 저장 (중간에 실패하면 전부 취소)
-- =====================================================================
create or replace function save_trade(p jsonb) returns bigint
language plpgsql as $$
declare
  v_id     bigint := nullif(p->>'id', '')::bigint;
  v_kind   text   := p->>'kind';
  v_date   date   := coalesce(nullif(p->>'trade_date','')::date, current_date);
  v_prefix text;
  v_seq    int;
  v_no     text;
  it       jsonb;
  n        int := 0;
  v_tax    text;
  v_supply numeric;
  v_vat    numeric;
begin
  if v_kind not in ('매입','매출','매입반품','매출반품') then
    raise exception '전표 종류가 올바르지 않습니다: %', v_kind;
  end if;
  if jsonb_array_length(coalesce(p->'items','[]'::jsonb)) = 0 then
    raise exception '품목이 한 줄 이상 있어야 합니다';
  end if;

  if v_id is null then
    v_prefix := case v_kind when '매입' then 'P' when '매출' then 'S'
                            when '매입반품' then 'PR' else 'SR' end
                || to_char(v_date, 'YYYYMMDD') || '-';
    perform pg_advisory_xact_lock(hashtext(v_prefix));
    select coalesce(max(substring(trade_no from length(v_prefix) + 1)::int), 0) + 1
      into v_seq from trades where trade_no like v_prefix || '%';
    v_no := v_prefix || lpad(v_seq::text, 3, '0');
    insert into trades (trade_no, kind, trade_date, partner_id, memo, created_by)
    values (v_no, v_kind, v_date, (p->>'partner_id')::bigint, p->>'memo',
            nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
    returning id into v_id;
  else
    update trades set kind = v_kind, trade_date = v_date,
           partner_id = (p->>'partner_id')::bigint, memo = p->>'memo', updated_at = now()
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
                             unit_price, supply_amount, vat, memo)
    values (v_id, n, (it->>'product_id')::bigint, nullif(trim(it->>'trace_no'), ''),
            coalesce(nullif(it->>'box_qty','')::numeric, 0), (it->>'qty')::numeric,
            coalesce(nullif(it->>'unit_price','')::numeric, 0), v_supply, v_vat, nullif(it->>'memo',''));
  end loop;
  return v_id;
end $$;

-- =====================================================================
-- 보안: 로그인한 사람만 읽고 쓸 수 있게 (RLS)
-- 지금은 "로그인한 직원 = 전부 가능". 직원이 늘면 권한을 나눌 수 있게 여기만 고치면 됩니다.
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['company','products','partners','trades','trade_items',
                           'payments','stock_adjustments','tax_invoices'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists staff_all on %I', t);
    execute format('create policy staff_all on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

revoke execute on function save_trade(jsonb) from public;
grant  execute on function save_trade(jsonb) to authenticated;
