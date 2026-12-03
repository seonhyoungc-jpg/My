#!/usr/bin/env bash
# 로컬 테스트용: Supabase와 같은 구조의 DB(Postgres) + API(PostgREST)를 도커로 띄웁니다.
# 사용법:  bash erp/dev/local.sh        (처음부터 새로 만들기)
#          bash erp/dev/local.sh stop   (끄기)
set -euo pipefail
cd "$(dirname "$0")/.."

NET=erp-net
SECRET=local-dev-secret-local-dev-secret-0123456789

if [[ "${1:-}" == "stop" ]]; then
  docker rm -f erp-db erp-api >/dev/null 2>&1 || true
  exit 0
fi

docker network create $NET >/dev/null 2>&1 || true
docker rm -f erp-db erp-api >/dev/null 2>&1 || true

docker run -d --name erp-db --network $NET -p 54322:5432 \
  -e POSTGRES_PASSWORD=postgres postgres:17-alpine >/dev/null
until docker exec erp-db pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
sleep 1

psql() { docker exec -i erp-db psql -v ON_ERROR_STOP=1 -q -U postgres "$@"; }

# Supabase가 기본으로 갖고 있는 역할(role)을 흉내냅니다.
psql <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role authenticator login password 'authpass' noinherit;
grant anon, authenticated to authenticator;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
grant usage on schema public to anon, authenticated;
SQL

for f in supabase/migrations/*.sql; do
  echo "migrate: $f"; psql < "$f"
done
psql -c "grant all on all tables in schema public to authenticated; grant all on all sequences in schema public to authenticated;"
# 테스트용 로그인(아래 JWT의 sub)을 직원 명단에 등록
psql -c "insert into staff (user_id, name, role) values ('00000000-0000-0000-0000-000000000001', '테스트 사장', '사장') on conflict do nothing;"

if [[ "${SEED:-1}" == "1" ]]; then
  echo "seed: supabase/seed.sql"; psql < supabase/seed.sql
fi

docker run -d --name erp-api --network $NET -p 3000:3000 \
  -e PGRST_DB_URI="postgres://authenticator:authpass@erp-db:5432/postgres" \
  -e PGRST_DB_SCHEMAS=public \
  -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="$SECRET" \
  postgrest/postgrest:v12.2.8 >/dev/null

until curl -s -o /dev/null http://localhost:3000/; do sleep 1; done

# 로그인한 직원 역할(authenticated)로 들어가는 테스트용 열쇠(JWT)
TOKEN=$(node -e '
const c=require("crypto"),s=process.argv[1];
const b=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
const h=b({alg:"HS256",typ:"JWT"}),p=b({role:"authenticated",sub:"00000000-0000-0000-0000-000000000001",exp:2000000000});
console.log(h+"."+p+"."+c.createHmac("sha256",s).update(h+"."+p).digest("base64url"));' "$SECRET")

cat > web/.env.local <<EOF
# 로컬 테스트용 (bash erp/dev/local.sh 가 자동으로 만듦)
VITE_SUPABASE_URL=http://localhost:5173
VITE_SUPABASE_ANON_KEY=$TOKEN
VITE_LOCAL_DEV=1
EOF
echo "OK: DB=localhost:54322  API=localhost:3000  (web/.env.local 생성)"
