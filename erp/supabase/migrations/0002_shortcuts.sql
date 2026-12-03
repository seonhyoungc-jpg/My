-- =====================================================================
-- 바로가기 (예전 프로그램의 ★관리 ★추가 ★삭제)
-- 사람마다 자기 바로가기를 따로 가집니다. PC·휴대폰 어디서나 같게 보입니다.
-- =====================================================================

-- 지금 로그인한 사람의 id (Supabase 로그인 정보에서 꺼냄)
create or replace function current_user_id() returns uuid
language sql stable as $$
  select nullif(coalesce(
    current_setting('request.jwt.claims', true)::jsonb ->> 'sub',
    current_setting('request.jwt.claim.sub', true)
  ), '')::uuid
$$;

create table if not exists shortcuts (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default current_user_id(),
  path        text not null,           -- 예: /trades/new?kind=매출
  label       text not null,           -- 바로가기에 보일 이름
  sort        int  not null default 0,
  created_at  timestamptz not null default now(),
  unique (user_id, path)
);

alter table shortcuts enable row level security;
drop policy if exists own_shortcuts on shortcuts;
create policy own_shortcuts on shortcuts for all to authenticated
  using (user_id = current_user_id()) with check (user_id = current_user_id());

-- 전표 작성자 기록도 같은 함수로 (이전 버전은 최신 Supabase에서 비어 있을 수 있었음)
alter table trades alter column created_by set default current_user_id();
