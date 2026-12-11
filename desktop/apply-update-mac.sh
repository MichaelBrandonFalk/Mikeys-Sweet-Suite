#!/bin/sh
set -eu

pid=$1
stage=$2
bundle=$3
target=$4
inode=$5
status=$6
backup="$stage/previous.app"

write_status() {
  printf '%s\n' "$1" > "$status.tmp"
  /bin/mv -f "$status.tmp" "$status"
}

count=0
while kill -0 "$pid" 2>/dev/null; do
  count=$((count + 1))
  if [ "$count" -ge 120 ]; then
    write_status "Update stopped because Sweet Suite did not close."
    exit 1
  fi
  sleep 1
done

if [ -L "$target" ] || [ "$(/usr/bin/stat -f %i "$target" 2>/dev/null || true)" != "$inode" ]; then
  write_status "Update stopped because the installed app changed."
  exit 1
fi

if ! /bin/mv "$target" "$backup"; then
  write_status "Could not replace Sweet Suite. The original is still installed."
  /usr/bin/open "$target" || true
  exit 1
fi

if ! /bin/mv "$bundle" "$target"; then
  if /bin/mv "$backup" "$target"; then
    write_status "Could not install the update. The original was restored."
    /usr/bin/open "$target" || true
  else
    write_status "Could not restore the previous Sweet Suite. Its backup is at $backup"
  fi
  exit 1
fi

write_status "The update is installed. Open Sweet Suite and follow any macOS prompts."
receipt="$stage/restarted"
if /usr/bin/open "$target" --args --sweet-suite-update-receipt "$receipt"; then
  count=0
  while [ ! -f "$receipt" ] && [ "$count" -lt 30 ]; do
    count=$((count + 1))
    sleep 1
  done
  if [ -f "$receipt" ]; then
    /bin/rm -rf -- "$stage"
  fi
fi
