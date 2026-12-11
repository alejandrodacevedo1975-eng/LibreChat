#!/usr/bin/env bash
# HIGHLANDER — restauración VERIFICADA de un respaldo de MongoDB con mongorestore.
# Seguridad por defecto:
# - Restaura en una base NUEVA (<base>_restore_<fecha>), nunca sobre la original.
# - Restaurar sobre la base original o usar --drop exige --confirm "SOBRESCRIBIR <base_destino>".
# - Conexión SOLO por entorno: RESTORE_MONGO_URI (clúster aislado, recomendado) o MONGO_URI.
#   Nunca se imprime ni va en la línea de comandos (archivo de configuración temporal 0600).
# - Verifica sha256 contra el manifiesto ANTES de restaurar y compara conteos DESPUÉS.
# Uso:
#   RESTORE_MONGO_URI=... bash scripts/highlander/restore-mongo.sh --archive /respaldos/LibreChat-...archive.gz \
#     [--manifest archivo.manifest.json] [--target-db nombre] [--drop --confirm "SOBRESCRIBIR nombre"]
# Códigos de salida: 0 verificado, 1 uso, 2 integridad/herramienta, 3 conteos no coinciden.
set -euo pipefail
umask 077

die() { echo "ERROR: $*" >&2; exit "${2:-1}"; }
redact() { sed -E 's#mongodb(\+srv)?://[^[:space:]"]+#mongodb://[OCULTO]#g'; }

ARCHIVE=""
MANIFEST=""
TARGET_DB=""
CONFIRM=""
DROP=false
MONGORESTORE_BIN="${MONGORESTORE_BIN:-mongorestore}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --archive) ARCHIVE="${2:?falta valor para --archive}"; shift 2 ;;
    --manifest) MANIFEST="${2:?falta valor para --manifest}"; shift 2 ;;
    --target-db) TARGET_DB="${2:?falta valor para --target-db}"; shift 2 ;;
    --confirm) CONFIRM="${2:?falta valor para --confirm}"; shift 2 ;;
    --drop) DROP=true; shift ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) die "opción desconocida: $1" ;;
  esac
done

URI="${RESTORE_MONGO_URI:-${MONGO_URI:-}}"
[[ -n "$URI" ]] || die "defina RESTORE_MONGO_URI (o MONGO_URI) en el entorno"
[[ -n "$ARCHIVE" && -f "$ARCHIVE" ]] || die "indique --archive con un archivo existente"
MANIFEST="${MANIFEST:-$ARCHIVE.manifest.json}"
[[ -f "$MANIFEST" ]] || die "no existe el manifiesto $MANIFEST"
command -v "$MONGORESTORE_BIN" >/dev/null 2>&1 || die "no se encontró mongorestore (MongoDB Database Tools)" 2
command -v node >/dev/null 2>&1 || die "se requiere node" 2
command -v sha256sum >/dev/null 2>&1 || die "se requiere sha256sum" 2

read_manifest() { MANIFEST="$MANIFEST" node -e '
  const m = JSON.parse(require("fs").readFileSync(process.env.MANIFEST, "utf8"));
  const key = process.argv[1];
  if (key === "counts") { for (const c of m.collections || []) console.log(c.name + "\t" + c.count); }
  else process.stdout.write(String(m[key] ?? ""));' "$1"; }

SOURCE_DB="$(read_manifest database)"
EXPECTED_SHA="$(read_manifest sha256)"
ENCRYPTED="$(read_manifest encrypted)"
[[ "$SOURCE_DB" =~ ^[A-Za-z0-9_-]{1,63}$ ]] || die "manifiesto sin base válida" 2
[[ "$EXPECTED_SHA" =~ ^[a-f0-9]{64}$ ]] || die "manifiesto sin sha256 válido" 2

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET_DB="${TARGET_DB:-${SOURCE_DB}_restore_${STAMP}}"
[[ "$TARGET_DB" =~ ^[A-Za-z0-9_-]{1,63}$ ]] || die "nombre de base destino inválido"

if [[ "$TARGET_DB" == "$SOURCE_DB" || "$DROP" == true ]]; then
  [[ "$CONFIRM" == "SOBRESCRIBIR $TARGET_DB" ]] || die "restaurar sobre '$TARGET_DB' o usar --drop exige --confirm \"SOBRESCRIBIR $TARGET_DB\" (y autorización del propietario)"
  echo "AVISO: se escribirá sobre la base '$TARGET_DB' con confirmación explícita." >&2
fi

ACTUAL_SHA="$(sha256sum "$ARCHIVE" | cut -d' ' -f1)"
[[ "$ACTUAL_SHA" == "$EXPECTED_SHA" ]] || die "sha256 no coincide con el manifiesto: archivo alterado o incompleto" 2
echo "Integridad OK (sha256 coincide)."

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
INPUT="$ARCHIVE"
if [[ "$ENCRYPTED" == "true" ]]; then
  command -v gpg >/dev/null 2>&1 || die "respaldo cifrado y no hay gpg" 2
  gpg --batch --yes --output "$WORK/archive.gz" --decrypt "$ARCHIVE"
  INPUT="$WORK/archive.gz"
fi

CONFIG="$WORK/mongorestore.yaml"
printf "uri: '%s'\n" "${URI//\'/\'\'}" > "$CONFIG"
chmod 600 "$CONFIG"

ARGS=(--config="$CONFIG" --archive="$INPUT" --gzip --nsInclude="${SOURCE_DB}.*"
  --nsFrom="${SOURCE_DB}.*" --nsTo="${TARGET_DB}.*")
[[ "$DROP" == true ]] && ARGS+=(--drop)

echo "Restaurando '$SOURCE_DB' -> '$TARGET_DB' ..."
STATUS=0
"$MONGORESTORE_BIN" "${ARGS[@]}" 2> "$WORK/raw.log" || STATUS=$?
redact < "$WORK/raw.log" > "$WORK/restore.log"
rm -f "$WORK/raw.log"
if [[ $STATUS -ne 0 ]]; then
  tail -n 20 "$WORK/restore.log" >&2 || true
  die "mongorestore falló (código $STATUS)" 2
fi

# «finished restoring db.col (N documents, F failures)»
grep -Eo 'finished restoring [^ ]+ \([0-9]+ documents?, [0-9]+ failures?\)' "$WORK/restore.log" \
  | sed -E 's/finished restoring ([^ ]+) \(([0-9]+) documents?, ([0-9]+) failures?\)/\1\t\2\t\3/' > "$WORK/restored.tsv" || true
read_manifest counts > "$WORK/expected.tsv"

REPORT="$ARCHIVE.restore-$STAMP.json"
RESULT=0
TARGET_DB="$TARGET_DB" EXPECTED="$WORK/expected.tsv" RESTORED="$WORK/restored.tsv" node -e '
  const fs = require("fs");
  const read = (f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t"));
  const target = process.env.TARGET_DB;
  const restored = new Map(read(process.env.RESTORED).map(([ns, n, f]) =>
    [ns.startsWith(target + ".") ? ns.slice(target.length + 1) : ns, { count: Number(n), failures: Number(f) }]));
  const rows = read(process.env.EXPECTED).map(([name, n]) => {
    const r = restored.get(name);
    return { name, expected: Number(n), restored: r ? r.count : null, failures: r ? r.failures : null,
      ok: !!r && r.count === Number(n) && r.failures === 0 };
  });
  const ok = rows.length > 0 && rows.every((r) => r.ok);
  process.stdout.write(JSON.stringify({ verifiedAt: new Date().toISOString(), targetDatabase: target, ok, collections: rows }, null, 2) + "\n");
  process.exitCode = ok ? 0 : 3;' > "$REPORT" || RESULT=$?

if [[ $RESULT -ne 0 ]]; then
  echo "VERIFICACIÓN FALLIDA: conteos distintos al manifiesto o con fallos. Detalle: $REPORT" >&2
  exit 3
fi

if [[ -n "${HIGHLANDER_BACKUP_STATUS_FILE:-}" && -f "$HIGHLANDER_BACKUP_STATUS_FILE" ]]; then
  STATUS_FILE="$HIGHLANDER_BACKUP_STATUS_FILE" SHA="$ACTUAL_SHA" node -e '
    const fs = require("fs"); const f = process.env.STATUS_FILE;
    const m = JSON.parse(fs.readFileSync(f, "utf8"));
    if (m.sha256 === process.env.SHA) { m.restoreVerifiedAt = new Date().toISOString();
      fs.writeFileSync(f + ".tmp", JSON.stringify(m, null, 2) + "\n"); fs.renameSync(f + ".tmp", f); }'
fi

echo "Restauración VERIFICADA en '$TARGET_DB' (conteos = manifiesto). Informe: $REPORT"
