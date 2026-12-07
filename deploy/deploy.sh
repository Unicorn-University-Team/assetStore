#!/usr/bin/env bash
# Rebuilds and restarts the stack after the code on the server was updated.
# Run by the Deploy job in .github/workflows/ci.yml (through AWS SSM); by hand: cd ~/assetStore && deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

echo "Deploying $(git log --oneline -1)"
# One image at a time: building all services in parallel needs more memory than the server has.
for image in identity catalog community notifier caddy; do
  docker compose build "$image" </dev/null
done
docker compose up -d --remove-orphans </dev/null

SERVICES="identity catalog community notifier"
# Prints the services that are not healthy (yet).
unhealthy() {
  for service in $SERVICES; do
    [ "$(docker compose ps --format '{{.Health}}' "$service" </dev/null)" = healthy ] || echo "$service"
  done
}
for _ in $(seq 1 60); do
  [ -z "$(unhealthy)" ] && break
  sleep 3
done
docker compose ps --format '{{.Service}}: {{.Status}}' </dev/null
if [ -n "$(unhealthy)" ]; then
  for service in $(unhealthy); do
    echo "$service is not healthy, last log lines:"
    docker compose logs --tail 40 "$service" </dev/null
  done
  exit 1
fi

# Old images and build cache would slowly fill the server's disk.
# The build cache keeps only the 2 GB used most recently, so the next build stays fast.
docker image prune -f >/dev/null
docker builder prune -f --reserved-space 2gb >/dev/null

# Disk more than 70% full: drop the whole build cache and all unused images too.
# Nothing is lost, the next build only takes longer.
used=$(df --output=pcent / | tail -1 | tr -dc '0-9')
if [ "$used" -gt 70 ]; then
  echo "Disk ${used}% full, removing all build cache and unused images"
  docker builder prune -af >/dev/null
  docker image prune -af >/dev/null
fi
df -h / | tail -1
echo "Done"
