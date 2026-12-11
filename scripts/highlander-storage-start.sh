#!/bin/sh
set -eu

# Railway mounts volumes as root at runtime. Only initialize the two
# storage directories, then relinquish privileges before starting Node.
if [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" = "/data" ]; then
  if ! awk '$5 == "/data" { found=1 } END { exit !found }' /proc/self/mountinfo; then
    echo "HIGHLANDER: expected persistent mount /data is missing" >&2
    exit 1
  fi
  chmod 0711 /data
  if [ -L /data/highlander-demo-budget ]; then exit 1; fi
  mkdir -p /data/highlander-demo-budget
  chown node:node /data/highlander-demo-budget
  chmod 0700 /data/highlander-demo-budget
  # Private state for COMMAND, the chat BUILDER and the engineering queue.
  for name in highlander-command highlander-autonomy highlander-queue; do
    target="/data/$name"
    if [ -L "$target" ]; then
      echo "HIGHLANDER: unsafe storage directory" >&2
      exit 1
    fi
    mkdir -p "$target"
    chown node:node "$target"
    chmod 0700 "$target"
  done
  for name in images uploads; do
    target="/data/$name"
    if [ -L "$target" ]; then
      echo "HIGHLANDER: unsafe storage directory" >&2
      exit 1
    fi
    mkdir -p "$target"
    chown node:node "$target"
    chmod 0700 "$target"
    case "$name" in
      images) legacy=/app/client/public/images ;;
      uploads) legacy=/app/uploads ;;
    esac
    if [ -L "$legacy" ]; then
      [ "$(readlink "$legacy")" = "$target" ] || exit 1
    else
      # A clean deployment should have empty directories. Never remove
      # or silently replace existing local files.
      if ! rmdir "$legacy"; then
        echo "HIGHLANDER: existing local files require migration" >&2
        exit 1
      fi
      ln -s "$target" "$legacy"
    fi
  done
elif [ -n "${RAILWAY_VOLUME_MOUNT_PATH:-}" ]; then
  echo "HIGHLANDER: unexpected volume mount; expected /data" >&2
  exit 1
fi

exec su-exec node:node docker-entrypoint.sh "$@"
