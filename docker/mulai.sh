#!/bin/sh
S=/tmp/ts.sock
tailscaled --tun=userspace-networking --statedir=/var/lib/tailscale --socket=$S --port=41643 &
P=$!
trap 'kill $P; wait $P; exit 0' TERM INT
sleep 4
{
  tailscale --socket=$S up --hostname=aksesnas
  tailscale --socket=$S funnel --bg 4328
  tailscale --socket=$S funnel status
} > /config/login-tailscale.txt 2>&1 &
wait $P
