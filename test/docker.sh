#!/bin/sh
# Runs the commands in docs/HOSTING.md as they are printed there. It deletes this project's Docker volumes, so it only runs on a build machine.
set -eu
[ "${CI:-}" = true ] || { echo 'This deletes the studio in Docker on this computer. It is only for a build machine.'; exit 1; }
HERE=http://localhost:3000
say() { echo "== $1"; }
up() {
  docker compose up -d --build app
  for _ in $(seq 60); do curl -fsS "$HERE/healthz" > /dev/null 2>&1 && return; sleep 1; done
  docker compose logs app
  exit 1
}
post() { curl -fsS -b jar -c jar -H "origin: $HERE" -H 'content-type: application/json' -d "$2" "$HERE$1"; }

say 'Start'
cp .env.example .env
sed -i "s/^TURN_SECRET=.*/TURN_SECRET=$(openssl rand -hex 32)/" .env
up
CODE=$(sh deploy/studio.sh code | sed -n 's/.*[Ss]etup code[^:]*: *\([A-Za-z0-9_-]*\).*/\1/p' | tail -1)
post /api/setup "{\"token\":\"$CODE\",\"name\":\"Holly\",\"email\":\"holly@example.com\",\"password\":\"correct horse battery\"}"
post /api/sessions '{"title":"Kept in the backup"}'

say 'The relay starts and stays up'
docker compose up -d --no-deps turn
sleep 5
[ "$(docker compose ps --status running --services | grep -c '^turn$')" = 1 ] || { docker compose logs turn; exit 1; }

say 'Off waits for a recording'
sh deploy/studio.sh code | grep 'no code to use'
sql() { docker compose exec -T app node --disable-warning=ExperimentalWarning -e "new (require('node:sqlite').DatabaseSync)('/data/studio.db').exec(process.argv[1])" "$1"; }
sql "INSERT INTO takes (id, session_id, number, started_at) SELECT 'busy', id, 1, 1 FROM sessions"
if sh deploy/studio.sh off; then exit 1; fi
sql "DELETE FROM takes WHERE id = 'busy'"
sh deploy/studio.sh off
[ -z "$(docker compose ps --status running --services)" ]
docker compose up -d --no-deps app
for _ in $(seq 60); do curl -fsS "$HERE/healthz" > /dev/null 2>&1 && break; sleep 1; done

say 'Back up'
docker compose stop app
docker compose run --rm --no-deps -T --entrypoint tar app -czf - -C /data . > studio-data.tgz
docker compose run --rm --no-deps -T --entrypoint tar app -cf - -C /recordings . > studio-recordings.tar

say 'Lose everything'
docker compose down -v

say 'Restore'
docker compose build app
docker compose run --rm --no-deps -T --entrypoint tar app -xzf - -C /data < studio-data.tgz
docker compose run --rm --no-deps -T --entrypoint tar app -xf - -C /recordings < studio-recordings.tar
up
rm jar
post /api/login '{"email":"holly@example.com","password":"correct horse battery"}'
curl -fsS -b jar "$HERE/api/sessions" | grep 'Kept in the backup'
if docker compose logs app | grep 'recordings are not in'; then exit 1; fi

say 'Reset a password'
NEW=$(docker compose exec -T app node server/cli.ts set "Holly" holly@example.com | sed -n 's/.*password: //p')
post /api/login "{\"email\":\"holly@example.com\",\"password\":\"$NEW\"}"
docker compose down -v
