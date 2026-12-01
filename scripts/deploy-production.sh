#!/usr/bin/env bash
set -euo pipefail

if [[ $# == 1 && ${SSH_ORIGINAL_COMMAND:-} =~ ^deploy\ ([0-9a-f]{40})$ ]]; then
  revision=${BASH_REMATCH[1]}
  unset SSH_ORIGINAL_COMMAND
  exec sudo -n -- "$0" "$1" "$revision"
elif [[ $# == 2 && -z ${SSH_ORIGINAL_COMMAND:-} && $2 =~ ^[0-9a-f]{40}$ ]]; then
  revision=$2
else
  printf 'Usage: %s <production-checkout> <commit-sha>\n' "$0" >&2
  exit 2
fi

cd -- "$1"
if [[ $(git rev-parse --show-toplevel) != "$(pwd -P)" ]]; then
  printf 'Use the root of the production checkout.\n' >&2
  exit 1
fi
exec 9>"$(git rev-parse --git-path d21-production-deploy.lock)"
flock 9

tracked_changes=$(git status --porcelain --untracked-files=no)
if [[ -n $tracked_changes ]]; then
  printf 'The production checkout has tracked edits.\n' >&2
  exit 1
fi

upstream=https://github.com/dvadsatjeden/community-api.git
verify_current_main_or_exit() {
  local main_revision
  git fetch --no-tags "$upstream" refs/heads/main
  main_revision=$(git rev-parse FETCH_HEAD)
  if [[ $main_revision != "$revision" ]]; then
    printf 'Skipping %s. Current upstream main is %s.\n' "$revision" "$main_revision"
    exit 0
  fi
}

verify_current_main_or_exit

checkout_revision=$(git rev-parse HEAD)
if ! git merge-base --is-ancestor "$checkout_revision" "$revision"; then
  printf 'Deployment stopped. Checkout %s is outside the history of %s.\n' \
    "$checkout_revision" "$revision" >&2
  exit 1
fi

read_running_images() {
  local api_container web_container
  api_container=$(docker compose ps --status running -q community-api)
  web_container=$(docker compose ps --status running -q community-app)
  if [[ -z $api_container || -z $web_container ]]; then
    printf 'Both production services must be running in this Compose project.\n' >&2
    return 1
  fi
  api_image=$(docker inspect --format '{{.Image}}' "$api_container")
  web_image=$(docker inspect --format '{{.Image}}' "$web_container")
}

deployment_record=$(git rev-parse --git-path d21-production-images)
read_running_images
previous_revision=unknown
if [[ -f $deployment_record ]] &&
  read -r recorded_revision recorded_api recorded_web <"$deployment_record" &&
  [[ $recorded_revision =~ ^[0-9a-f]{40}$ && $recorded_api == "$api_image" && $recorded_web == "$web_image" ]]; then
  previous_revision=$recorded_revision
fi

stamp=$(date -u +%Y%m%dT%H%M%SZ)
api_rollback="community-api:rollback-$stamp"
web_rollback="community-app:rollback-$stamp"
docker image tag "$api_image" "$api_rollback"
docker image tag "$web_image" "$web_rollback"
printf 'Running images saved as %s and %s (deployed revision: %s).\n' \
  "$api_rollback" "$web_rollback" "$previous_revision"

git switch --detach --no-overwrite-ignore "$revision"
docker compose build community-api
docker compose build --build-arg "DEPLOY_REVISION=$revision" community-app
verify_current_main_or_exit
bash scripts/backup.sh
docker compose up -d --no-build --pull never --wait --wait-timeout 180 community-api community-app

read_running_images
record_temp=$(mktemp "${deployment_record}.XXXXXX")
trap 'rm -f -- "$record_temp"' EXIT
printf '%s %s %s\n' "$revision" "$api_image" "$web_image" >"$record_temp"
mv -f -- "$record_temp" "$deployment_record"

expected_build_id=$(printf '%s' "$revision" | sha256sum)
expected_build_id=${expected_build_id:0:10}

curl --fail --silent --show-error --retry 5 --retry-all-errors --max-time 10 \
  https://api.dvadsatjeden.org/health | python3 -c '
import json, sys
health = json.load(sys.stdin)
sys.exit(not (health.get("ok") is True and health.get("service") == "community-api"))
'
for attempt in {1..6}; do
  if curl --fail --silent --show-error --max-time 10 \
    https://app.dvadsatjeden.org/assets/community-app.version.json |
    python3 -c 'import json, sys; sys.exit(json.load(sys.stdin).get("buildId") != sys.argv[1])' "$expected_build_id"; then
    printf 'Deployed %s (PWA build %s).\n' "$revision" "$expected_build_id"
    exit 0
  fi
  if [[ $attempt != 6 ]]; then
    sleep 5
  fi
done

printf 'Production did not report PWA build %s. Check the service and rollback images.\n' "$expected_build_id" >&2
exit 1
