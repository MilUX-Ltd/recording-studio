#!/bin/sh
# Name one address: otherwise coturn may also offer Docker's internal ones, which no guest can reach.
IP="${LOCAL_IP:-$(hostname -I | cut -d' ' -f1)}"
# Only relays to public addresses, so the relay cannot be used to reach a private network behind it.
exec turnserver -n --log-file=stdout --use-auth-secret --static-auth-secret="$TURN_SECRET" --realm="$DOMAIN" \
  --listening-ip="$IP" --relay-ip="$IP" --external-ip="${EXTERNAL_IP:-$(detect-external-ip)}/$IP" --listening-port=3478 --min-port=49160 --max-port=49359 \
  --fingerprint --no-cli --no-tls --no-dtls --no-tcp-relay --no-multicast-peers --user-quota=24 --total-quota=200 \
  --denied-peer-ip=0.0.0.0-0.255.255.255 --denied-peer-ip=10.0.0.0-10.255.255.255 --denied-peer-ip=100.64.0.0-100.127.255.255 \
  --denied-peer-ip=127.0.0.0-127.255.255.255 --denied-peer-ip=169.254.0.0-169.254.255.255 --denied-peer-ip=172.16.0.0-172.31.255.255 \
  --denied-peer-ip=192.168.0.0-192.168.255.255 --denied-peer-ip=::1 --denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff \
  --denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
