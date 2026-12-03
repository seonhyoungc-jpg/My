-- =====================================================================
-- 수정 요청: 쓰다가 "이건 이렇게 바뀌면 좋겠다" 싶을 때 화면에서 바로 적어두는 메모
-- (모아서 Claude에게 붙여넣으면 고쳐줌)
-- =====================================================================
create table if not exists change_requests (
  id          bigint generated always as identity primary key,
  page        text,                                   -- 어느 화면에서 적었나 (예: /trades/new?kind=매출)
  page_title  text,
  content     text not null check (length(trim(content)) > 0),
  status      text not null default '대기' check (status in ('대기','완료')),
  created_by  uuid default current_user_id(),
  created_at  timestamptz not null default now(),
  done_at     timestamptz
);
alter table change_requests enable row level security;
drop policy if exists staff_all on change_requests;
create policy staff_all on change_requests for all to authenticated using (is_staff()) with check (is_staff());
grant select, insert, update, delete on change_requests to authenticated;
revoke all on change_requests from anon;
