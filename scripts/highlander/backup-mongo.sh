#!/usr/bin/env bash
# HIGHLANDER — respaldo de MongoDB con mongodump.
# - Lee la conexión SOLO de la variable de entorno MONGO_URI; nunca la imprime ni la pasa por
#   línea de comandos (va en un archivo de configuración temporal 0600 que se borra al salir).
# - Genera <base>-<fecha>.archive.gz + manifiesto JSON con conteos por colección y sha256.
# - Opcional: cifrado con GPG (--gpg-recipient) y archivo de estado para el panel admin
#   (HIGHLANDER_BACKUP_STATUS_FILE).
# Uso:
#   MONGO_URI=... bash scripts/highlander/backup-mongo.sh --out /respaldos [--db LibreChat] [--gpg-recipient ID]
# No ejecutar contra producción sin autorización del propietario.
set -euo pipefail
umask 077

die() { echo "ERROR: $*" >&2; exit "${2:-1}"; }
redact() { sed -E 's#mongodb(\+srv)?://[^[:space:]"]+#mongodb://[OCULTO]#g'; }

OUT_DIR="./respaldos-highlander"
DB_NAME=""
GPG_RECIPIENT="${HIGHLANDER_BACKUP_GPG_RECIPIENT:-}"
MONGODUMP_BIN="${MONGODUMP_BIN:-mongodump}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT_DIR="${2:?falta valor para --out}"; shift 2 ;;
    --db) DB_NAME="${2:?falta valor para --db}"; shift 2 ;;
    --gpg-recipient) GPG_RECIPIENT="${2:?falta valor para --gpg-recipient}"; shift 2 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) die "opción desconocida: $1" ;;
  esac
done

[[ -n "${MONGO_URI:-}" ]] || die "defina MONGO_URI en el entorno (no se acepta como argumento)"
command -v "$MONGODUMP_BIN" >/dev/null 2>&1 || die "no se encontró mongodump (MongoDB Database Tools)"
command -v node >/dev/null 2>&1 || die "se requiere node para el manifiesto"
command -v sha256sum >/dev/null 2>&1 || die "se requiere sha256sum"
if [[ -n "$DB_NAME" && ! "$DB_NAME" =~ ^[A-Za-z0-9_-]{1,63}$ ]]; then die "nombre de base inválido"; fi

if [[ -z "$DB_NAME" ]]; then
  # Nombre de la base desde la ruta de la URI, sin imprimir la URI.
  DB_NAME="$(MONGO_URI="$MONGO_URI" node -e '
    const u = process.env.MONGO_URI; const m = u.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/);
    process.stdout.write(m && m[1] ? decodeURIComponent(m[1]) : "");')"
  [[ -n "$DB_NAME" ]] || die "la URI no indica base de datos; use --db"
  [[ "$DB_NAME" =~ ^[A-Za-z0-9_-]{1,63}$ ]] || die "nombre de base inválido en la URI"
fi

mkdir -p "$OUT_DIR"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
CONFIG="$WORK/mongodump.yaml"
# YAML con comillas simples: se duplican las comillas simples de la URI.
printf "uri: '%s'\n" "${MONGO_URI//\'/\'\'}" > "$CONFIG"
chmod 600 "$CONFIG"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE="$OUT_DIR/${DB_NAME}-${STAMP}.archive.gz"
LOG="$WORK/mongodump.log"

echo "Respaldando base '$DB_NAME' en $ARCHIVE ..."
STATUS=0
"$MONGODUMP_BIN" --config="$CONFIG" --db="$DB_NAME" --archive="$ARCHIVE" --gzip 2> "$WORK/raw.log" || STATUS=$?
redact < "$WORK/raw.log" > "$LOG"
rm -f "$WORK/raw.log"
if [[ $STATUS -ne 0 ]]; then
  tail -n 20 "$LOG" >&2 || true
  rm -f "$ARCHIVE"
  die "mongodump falló (código $STATUS)" 2
fi
[[ -s "$ARCHIVE" ]] || die "el archivo de respaldo está vacío" 2

# Conteos por colección según el propio mongodump («done dumping db.col (N documents)»).
COUNTS="$WORK/counts.tsv"
grep -Eo 'done dumping [^ ]+ \([0-9]+ documents?\)' "$LOG" \
  | sed -E 's/done dumping ([^ ]+) \(([0-9]+) documents?\)/\1\t\2/' > "$COUNTS" || true
[[ -s "$COUNTS" ]] || echo "AVISO: mongodump no informó conteos; el manifiesto quedará sin colecciones." >&2

ENCRYPTED=false
if [[ -n "$GPG_RECIPIENT" ]]; then
  command -v gpg >/dev/null 2>&1 || die "se pidió cifrado pero no hay gpg"
  gpg --batch --yes --trust-model always --recipient "$GPG_RECIPIENT" --output "$ARCHIVE.gpg" --encrypt "$ARCHIVE"
  rm -f "$ARCHIVE"
  ARCHIVE="$ARCHIVE.gpg"
  ENCRYPTED=true
fi

SHA="$(sha256sum "$ARCHIVE" | cut -d' ' -f1)"
MANIFEST="$ARCHIVE.manifest.json"
DB_NAME="$DB_NAME" ARCHIVE="$ARCHIVE" SHA="$SHA" ENCRYPTED="$ENCRYPTED" COUNTS="$COUNTS" node -e '
  const fs = require("fs");
  const lines = fs.readFileSync(process.env.COUNTS, "utf8").split("\n").filter(Boolean);
  const db = process.env.DB_NAME;
  const collections = lines.map((l) => { const [ns, n] = l.split("\t");
    return { name: ns.startsWith(db + ".") ? ns.slice(db.length + 1) : ns, count: Number(n) }; });
  const manifest = { format: "highlander-mongo-backup-v1", createdAt: new Date().toISOString(), database: db,
    archive: process.env.ARCHIVE, sha256: process.env.SHA, encrypted: process.env.ENCRYPTED === "true",
    gzip: true, collections, restoreVerifiedAt: null };
  process.stdout.write(JSON.stringify(manifest, null, 2) + "\n");' > "$MANIFEST"

if [[ -n "${HIGHLANDER_BACKUP_STATUS_FILE:-}" ]]; then
  cp "$MANIFEST" "$HIGHLANDER_BACKUP_STATUS_FILE.tmp" && mv "$HIGHLANDER_BACKUP_STATUS_FILE.tmp" "$HIGHLANDER_BACKUP_STATUS_FILE"
fi

TOTAL="$(awk -F'\t' '{s+=$2} END {print s+0}' "$COUNTS")"
echo "Respaldo listo: $ARCHIVE"
echo "Manifiesto: $MANIFEST (colecciones: $(wc -l < "$COUNTS" | tr -d ' '), documentos: $TOTAL, sha256: $SHA)"
