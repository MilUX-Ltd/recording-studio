#!/bin/sh
# Turns a studio in Docker on and off, and says what is wrong. Run it on the server, in the project's folder:
#   sh deploy/studio.sh on | off | status | code | token
# It works out from .env whether this is a home server, a cloud server or one half of a split.
set -eu
cd "$(dirname "$0")/.."
[ -f .env ] || { echo 'There is no .env file here yet. Start with: cp .env.example .env'; exit 1; }

# Reads one setting without running the file, because it is not a script. Docker reads .env the same way.
setting() { sed -n "s/^$1=//p" .env | tail -1 | tr -d '\r' | sed "s/^[\"']//; s/[\"']\$//"; }
DOMAIN=$(setting DOMAIN)
WEB=https://$DOMAIN
BIND=$(setting APP_BIND)
HERE=http://${BIND:-127.0.0.1}:3000
if [ -n "$(setting APP_UPSTREAM)" ]; then PARTS='caddy turn' STUDIO=no
elif [ -n "$BIND" ]; then PARTS='app' STUDIO=yes
elif [ -n "$(setting TUNNEL_TOKEN)" ]; then PARTS='app tunnel' STUDIO=yes
elif grep -q '^TURN_URLS=[[:space:]]*$' .env; then PARTS='app' STUDIO=yes
else PARTS='app caddy turn' STUDIO=yes; fi

dc() { docker compose --profile tunnel "$@"; }
answers() { curl -fsS -m 8 "$1/healthz" > /dev/null 2>&1; }
running() { dc ps --status running --services 2> /dev/null | grep -qx "$1"; }

# Does the address exist? A public service is asked first. Looking it up here too early would make this network remember "no" for up to an hour.
exists() {
  found=$(curl -fsS -m 8 -H 'accept: application/dns-json' "https://cloudflare-dns.com/dns-query?name=$DOMAIN&type=A" 2> /dev/null) || return 0
  case "$found" in *'"Answer"'*) return 0 ;; *) return 1 ;; esac
}
# Says whether guests can get in, and if not, what is most likely to be wrong.
outside() {
  exists || { echo "$WEB does not exist yet. Add the route in Cloudflare, or the DNS record for a cloud server."; return 1; }
  n=0
  while :; do
    code=0
    curl -fsS -m 10 "$WEB/healthz" > /dev/null 2>&1 || code=$?
    n=$((n + 1))
    [ "$code" != 0 ] && [ "$n" -lt "$1" ] || break
    sleep 5
  done
  case "$code" in
    0) echo "Guests can reach $WEB"; return 0 ;;
    6) echo "This network cannot find $WEB, although it may exist. It can remember an older answer for up to an hour. Test from a phone that is not on this Wi-Fi." ;;
    *) echo "$WEB does not answer." ;;
  esac
  return 1
}

tunnel_state() {
  [ -n "$(setting TUNNEL_TOKEN)" ] || return 0
  running tunnel || { echo 'The tunnel is off.'; return 0; }
  # The newest of the lines that settle it, because an old connection may have ended.
  log=$(dc logs --no-log-prefix --tail 500 tunnel 2>&1 | grep -E 'Registered tunnel connection|token is not valid|Unauthorized' | tail -1 || true)
  case "$log" in
    *'Registered tunnel connection'*) echo 'The tunnel is connected to Cloudflare.' ;;
    *'token is not valid'*|*Unauthorized*) echo 'Cloudflare refused the tunnel token. Copy it again, then run: sh deploy/studio.sh token' ;;
    *) echo 'The tunnel is on but has not connected yet.' ;;
  esac
}

case "${1:-status}" in on|off|status|code|token)
  # Without this, a Docker that refuses would look like a studio that is off.
  dc ps -q > /dev/null || { echo 'Docker did not answer, so nothing was done. Its own message is above. If it says permission denied, let your account use Docker first.'; exit 1; } ;;
esac

case "${1:-status}" in
  on)
    # shellcheck disable=SC2086 # PARTS is a list of our own words.
    dc up -d --no-deps $PARTS
    if [ "$STUDIO" = yes ]; then
      n=0
      until answers "$HERE"; do
        n=$((n + 1))
        [ "$n" -lt 60 ] || { echo 'The studio did not start. See why with: docker compose logs app'; exit 1; }
        sleep 1
      done
      echo 'The studio is on.'
    fi
    if [ "$PARTS" = app ] && [ -z "$BIND" ]; then
      echo 'It has no tunnel yet, so guests cannot reach it. Next: sh deploy/studio.sh token'
      exit 0
    fi
    reach=0
    outside "${STUDIO_WAIT:-12}" || reach=1
    tunnel_state
    exit "$reach" ;;

  off)
    if [ "$STUDIO" = yes ] && running app && [ "${2:-}" != --anyway ]; then
      dc exec -T app node --disable-warning=ExperimentalWarning server/busy.ts || {
        echo 'Left on. To turn it off regardless: sh deploy/studio.sh off --anyway'
        echo "People's computers keep what they recorded, and send the rest when it is on again."
        exit 1
      }
    fi
    dc stop
    echo 'The studio is off. It stays off if the server restarts.' ;;

  status)
    if [ "$STUDIO" = yes ]; then
      running app || { echo 'The studio is off. Turn it on with: sh deploy/studio.sh on'; exit 1; }
      if answers "$HERE"; then echo 'The studio is on.'; else echo 'The studio is starting, or has a fault. See: docker compose logs app'; fi
    fi
    tunnel_state
    reach=0
    outside 1 || reach=1
    [ "$STUDIO" = no ] || dc exec -T app node --disable-warning=ExperimentalWarning server/busy.ts || true
    exit "$reach" ;;

  code)
    curl -fsS -m 8 "$HERE/api/status" 2> /dev/null | grep -q '"needsSetup":true' || { echo 'There is no code to use. Either the first account has been made, or the studio is off.'; exit 1; }
    echo 'Whoever has this code can make the first account, so keep it to yourself.'
    dc logs --no-log-prefix app | grep 'setup code' | tail -1 ;;

  token)
    # Typed or pasted here, never shown, and never on a command line where others on this machine could see it.
    if [ -t 0 ]; then
      trap 'stty echo' EXIT
      trap 'exit 1' INT TERM
      stty -echo
      printf "Paste the command from Cloudflare, or just the token, then press Return. It stays hidden: "
    fi
    IFS= read -r token || [ -n "$token" ]
    [ ! -t 0 ] || { stty echo; echo; }
    token=$(printf %s "$token" | tr -s '[:space:]' '\n' | grep '^ey' | tail -1 | tr -d "\"'" || true)
    case "$token" in
      *[!A-Za-z0-9_=+/-]*|'') echo 'That does not hold a tunnel token, which starts with ey. If you saw stars in the middle, use the copy button on the page. Nothing has changed.'; exit 1 ;;
    esac
    [ "${#token}" -ge 60 ] || { echo 'That token is too short, so part of it is missing. Use the copy button on the page. Nothing has changed.'; exit 1; }
    umask 077
    { grep -v '^TUNNEL_TOKEN=' .env || true; printf 'TUNNEL_TOKEN=%s\n' "$token"; } > .env.new
    # Written into the same file, so that it still belongs to the same person.
    cat .env.new > .env
    rm .env.new
    chmod 600 .env
    dc up -d --no-deps tunnel
    n=0
    while [ "$n" -lt "${STUDIO_WAIT:-12}" ]; do
      case "$(tunnel_state)" in *'has not connected yet'*) ;; *) break ;; esac
      n=$((n + 1))
      sleep 2
    done
    tunnel_state ;;

  *) echo 'sh deploy/studio.sh on | off | status | code | token'; exit 2 ;;
esac
