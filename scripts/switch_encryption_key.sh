#!/usr/bin/env bash
# Replaces ENCRYPTION_KEY in .env with a new random key and re-encrypts the access tokens of
# linked banks with it, so no bank has to be linked again. Keys are never printed.
#
# Keel must be running. Pass the same -f options you start it with:
#   scripts/switch_encryption_key.sh [-f FILE]...
#   scripts/switch_encryption_key.sh --undo BACKUP_FOLDER [-f FILE]...
#
# It is safe to stop at any point, and running it again finishes the job: .env holds the old
# key as ENCRYPTION_KEY_PREVIOUS until every token is on the new one, and Keel reads both.
set -euo pipefail
umask 077
# With -f options, compose looks for .env in the folder of the first file, which is this one.
cd "$(dirname "$0")/.."

# Patterns for the key lines in .env, in every form compose accepts.
line_start='^[[:space:]]*(export[[:space:]]+)?'
previous_key_line="${line_start}ENCRYPTION_KEY_PREVIOUS[[:space:]]*="
any_key_line="${line_start}ENCRYPTION_KEY(_PREVIOUS)?[[:space:]]*="
app_services=(backend celery-worker celery-beat)

fail() {
  echo "Stopped: $*" >&2
  exit 1
}

undo_folder=
if [ "${1:-}" = --undo ]; then
  [ -s "${2:-}/encryption-key" ] || fail "--undo needs the backup folder made by the switch."
  undo_folder=$2
  shift 2
fi
compose=(docker compose "$@")

# Removes the .env lines that match a pattern and adds any lines given after it, in one step so
# that a crash can't leave half a file. The copy keeps the file's permissions.
rewrite_env() {
  local pattern=$1
  shift
  cp -p .env .env.key-switch-tmp
  {
    grep -vE "$pattern" .env || [ $? -eq 1 ]
    [ $# -eq 0 ] || printf '%s\n' "$@"
  } >.env.key-switch-tmp
  mv .env.key-switch-tmp .env
}

# Runs reencrypt_tokens.py (with any options given) on each database that has bank connections.
# .env is shared by the development and the real database, so both have to move together.
for_each_database() {
  local db
  for db in $databases; do
    echo -n "  $db: "
    "${compose[@]}" exec -T -e DATABASE_URL="${database_url%/*}/$db" backend \
      uv run python scripts/reencrypt_tokens.py "$@" </dev/null || return 1
  done
}

query() {
  "${compose[@]}" exec -T postgres psql -U keel -d "$1" -tAc "$2" </dev/null
}

[ -f .env ] || fail "there is no .env file here. Copy .env.example to .env first."
[ ! -L .env ] || fail ".env is a link to another file, which this script doesn't support."
# Exported variables win over .env, so Keel would ignore the keys written there.
[ -z "${ENCRYPTION_KEY+set}${ENCRYPTION_KEY_PREVIOUS+set}" ] ||
  fail "ENCRYPTION_KEY is set in this terminal. Open a new one where it isn't."

database_url=$("${compose[@]}" exec -T backend printenv DATABASE_URL </dev/null) ||
  fail "Keel isn't running. Start it, then run this again. Nothing was changed."
"${compose[@]}" config | grep -F "DATABASE_URL: $database_url" >/dev/null ||
  fail "Keel was started with different -f options. Pass the same ones here. Nothing was changed."

# Databases that exist and have their tables. The results go through variables so that a failed
# query stops the script instead of leaving a database out.
databases=
candidates=$(query postgres "SELECT datname FROM pg_database WHERE datname IN ('keel', 'keel_prod')")
for db in $candidates; do
  has_table=$(query "$db" "SELECT to_regclass('plaid_items')")
  [ -z "$has_table" ] || databases="$databases $db"
done
[ -n "$databases" ] || fail "no Keel database was found. Nothing was changed."

if grep -qE "${previous_key_line}[[:space:]]*[^[:space:]]" .env; then
  [ -z "$undo_folder" ] || fail "a switch is unfinished. Run this without --undo first, then undo it."
  echo "Finishing the switch already started in .env."
else
  echo "Checking that every bank connection is readable now:"
  for_each_database --check || fail "nothing was changed."

  old_key=$("${compose[@]}" exec -T backend printenv ENCRYPTION_KEY </dev/null)
  if [ -n "$undo_folder" ]; then
    new_key=$(cat "$undo_folder/encryption-key")
  else
    new_key=$("${compose[@]}" exec -T backend python -c "import secrets; print(secrets.token_urlsafe(48))" </dev/null)
  fi
  [ -n "$old_key" ] && [ -n "$new_key" ] || fail "a key is empty. Nothing was changed."
  # Keys are written in single quotes, where only a single quote has a meaning.
  case $old_key$new_key in *\'*) fail "a key contains a single quote. Nothing was changed." ;; esac

  backup_folder=$(mktemp -d "$HOME/keel-key-switch-$(date +%Y%m%d-%H%M%S)-XXXX")
  echo "Backing up to $backup_folder"
  for db in $databases; do
    "${compose[@]}" exec -T postgres pg_dump -U keel -Fc "$db" </dev/null >"$backup_folder/$db.dump"
    # Listing the contents fails on a damaged or cut-off file header.
    "${compose[@]}" exec -T postgres pg_restore --list <"$backup_folder/$db.dump" >/dev/null
  done
  cp .env "$backup_folder/env"
  printf '%s\n' "$old_key" >"$backup_folder/encryption-key"

  rewrite_env "$any_key_line" "ENCRYPTION_KEY='$new_key'" "ENCRYPTION_KEY_PREVIOUS='$old_key'"
fi

unfinished="the switch isn't finished, but Keel can read both keys. Run this script again to finish it."

# Everything that uses the key restarts before any token changes, so that no background sync is
# left running with only the old key.
echo "Restarting Keel with both keys"
"${compose[@]}" up -d --wait "${app_services[@]}" || fail "$unfinished"
echo "Moving bank connections to the new key:"
for_each_database || fail "$unfinished"

echo "Restarting Keel with only the new key"
rewrite_env "$previous_key_line"
"${compose[@]}" up -d --wait "${app_services[@]}" ||
  fail "every bank connection is on the new key, but Keel didn't restart. Start it as usual."
echo "Checking the result:"
for_each_database --check || fail "the result couldn't be checked. Don't link or unlink banks yet."

echo "Done. Every bank connection uses the key now in .env."
if [ -n "${backup_folder:-}" ]; then
  echo "To go back: scripts/switch_encryption_key.sh --undo $backup_folder $*"
fi
