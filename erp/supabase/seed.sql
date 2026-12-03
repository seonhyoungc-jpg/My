-- 테스트용 샘플 데이터 (실제 운영 DB에는 넣지 않습니다)
update company set name = '(주)초이유통', ceo = '홍길동', biz_no = '000-00-00000',
  address = '서울시 ○○구 ○○로 1', phone = '02-000-0000', biz_type = '도소매', biz_item = '축산물',
  bank_info = '○○은행 000-000000-00-000 (주)초이유통' where id = 1;

insert into products (code, name, species, cut, origin, storage, tax_type, buy_price, sell_price) values
 ('L001', '양갈비 프렌치랙', '양', '프렌치랙', '호주산', '냉동', '면세', 28000, 36000),
 ('L002', '양갈비 숄더랙',   '양', '숄더랙',   '호주산', '냉동', '면세', 18000, 24000),
 ('L003', '양꼬치용 어깨살', '양', '어깨살',   '호주산', '냉동', '면세', 14000, 19000),
 ('B001', '한우 등심 1+',    '소', '등심',     '국내산', '냉장', '면세', 95000, 120000),
 ('K001', '한돈 삼겹살',     '돼지','삼겹살',  '국내산', '냉장', '면세', 21000, 27000),
 ('X001', '양념 소스 세트',  '기타', null,      '국내산', '상온', '과세', 5000, 8000);

insert into partners (code, name, kind, biz_no, ceo, phone, opening_balance) values
 ('V001', '호주미트코리아', '매입처', '111-11-11111', '김수입', '02-111-1111', -2000000),
 ('V002', '한우농가유통',   '매입처', '222-22-22222', '박한우', '031-222-2222', 0),
 ('C001', '양꼬치 명가',    '매출처', '333-33-33333', '이사장', '010-3333-3333', 500000),
 ('C002', '스테이크하우스', '매출처', '444-44-44444', '최셰프', '010-4444-4444', 0),
 ('C003', '고메365 스마트스토어', '공통', null, null, null, 0);

select save_trade('{"kind":"매입","trade_date":"2026-11-02","partner_id":1,"items":[
  {"product_id":1,"trace_no":"AU-2611-0001","box_qty":10,"qty":100,"unit_price":28000},
  {"product_id":2,"trace_no":"AU-2611-0002","box_qty":8,"qty":80,"unit_price":18000},
  {"product_id":3,"trace_no":"AU-2611-0003","box_qty":12,"qty":120,"unit_price":14000}]}');
select save_trade('{"kind":"매입","trade_date":"2026-11-05","partner_id":2,"items":[
  {"product_id":4,"trace_no":"002123456789","box_qty":2,"qty":30,"unit_price":95000},
  {"product_id":5,"trace_no":"L02611050012","box_qty":3,"qty":40,"unit_price":21000}]}');
select save_trade('{"kind":"매출","trade_date":"2026-11-10","partner_id":3,"items":[
  {"product_id":3,"trace_no":"AU-2611-0003","box_qty":4,"qty":40,"unit_price":19000},
  {"product_id":2,"trace_no":"AU-2611-0002","box_qty":2,"qty":20,"unit_price":24000},
  {"product_id":6,"qty":5,"unit_price":8000}]}');
select save_trade('{"kind":"매출","trade_date":"2026-11-20","partner_id":4,"items":[
  {"product_id":1,"trace_no":"AU-2611-0001","box_qty":3,"qty":30,"unit_price":36000},
  {"product_id":4,"trace_no":"002123456789","box_qty":1,"qty":12,"unit_price":120000}]}');
select save_trade('{"kind":"매출반품","trade_date":"2026-11-21","partner_id":4,"items":[
  {"product_id":1,"trace_no":"AU-2611-0001","qty":2,"unit_price":36000}]}');
select save_trade('{"kind":"매출","trade_date":"2026-12-02","partner_id":3,"items":[
  {"product_id":3,"trace_no":"AU-2611-0003","box_qty":3,"qty":30,"unit_price":19000},
  {"product_id":5,"trace_no":"L02611050012","qty":10,"unit_price":27000}]}');

insert into payments (pay_date, kind, partner_id, amount, method, memo) values
 ('2026-11-15', '수금', 3, 1000000, '계좌이체', '11월 중순 입금'),
 ('2026-11-30', '지급', 1, 5000000, '계좌이체', '11월분 일부 지급');

insert into stock_adjustments (adj_date, product_id, trace_no, qty, reason) values
 ('2026-11-28', 2, 'AU-2611-0002', -0.8, '해동 감량');

-- 판매 채널 샘플 (0003_channels.sql 이후)
insert into partners (code, name, kind, phone) values ('C004', '양고기러버 (공구 진행자)', '공통', '010-5555-5555');
insert into group_buys (name, leader_partner_id, start_date, end_date, commission_rate, status)
  select '12월 양갈비 공구', id, '2026-12-01', '2026-12-07', 10, '진행' from partners where code = 'C004';
select save_trade(jsonb_build_object('kind','매출','trade_date','2026-12-02','channel','공구',
  'group_buy_id', (select id from group_buys limit 1), 'partner_id', (select id from partners where code='C003'),
  'items', '[{"product_id":1,"trace_no":"AU-2611-0001","qty":15,"unit_price":34000}]'::jsonb));
