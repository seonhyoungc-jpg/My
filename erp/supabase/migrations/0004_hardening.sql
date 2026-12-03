-- 보안 다듬기 (Supabase 보안 점검 결과 반영)
-- 1) 함수가 엉뚱한 스키마의 같은 이름 표를 보지 않도록 search_path 고정
alter function public.kind_stock_sign(text)   set search_path = public;
alter function public.kind_balance_sign(text) set search_path = public;
alter function public.current_user_id()       set search_path = public;
alter function public.save_trade(jsonb)       set search_path = public;

-- 2) 로그인 안 한 사람(anon)은 전표 저장 함수를 아예 못 부르게 (표 잠금(RLS)으로도 막혀 있지만 한 겹 더)
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.save_trade(jsonb) from anon;
  end if;
end $$;
