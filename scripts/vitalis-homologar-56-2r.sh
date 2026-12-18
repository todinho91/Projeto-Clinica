#!/usr/bin/env bash
set -euo pipefail
umask 077
sha=${1:-}
[[ $sha =~ ^[0-9a-f]{40}$ ]] || { echo 'Informe o SHA candidato completo.' >&2; exit 1; }
repo=$(git rev-parse --show-toplevel)
[[ $(git -C "$repo" rev-parse HEAD) == "$sha" ]] || { echo 'HEAD diferente do candidato.' >&2; exit 1; }
command -v ss >/dev/null
command -v curl >/dev/null
command -v mysql >/dev/null
command -v node >/dev/null
command -v python3 >/dev/null
node -e 'if (+process.versions.node.split(".")[0] !== 22) process.exit(1)' || { echo 'Use Node.js 22.' >&2; exit 1; }
for port in 3000 5500; do
    if ss -H -ltn "sport = :$port" | grep -q .; then echo "Porta $port ocupada." >&2; exit 1; fi
done
read -r -p 'Usuário MySQL local autorizado a criar banco descartável: ' dbuser
read -r -s -p 'Senha MySQL local: ' dbpass; echo
read -r -p 'Porta MySQL local [3306]: ' dbport
dbport=${dbport:-3306}
[[ $dbport =~ ^[0-9]+$ ]] || exit 1
export MYSQL_PWD=$dbpass
mysql_local() { mysql --protocol=TCP -h 127.0.0.1 -P "$dbport" -u "$dbuser" --batch --skip-column-names "$@"; }
version=$(mysql_local -e 'SELECT VERSION()')
[[ $version == 8.* ]] || { echo 'MySQL 8 obrigatório.' >&2; exit 1; }
db="vitalis_consultorios_56r_$(date -u +%Y%m%d%H%M%S)_${RANDOM}_test"
[[ $db =~ ^vitalis_consultorios_[a-z0-9_]+_test$ ]] || exit 1
# CREATE sem IF NOT EXISTS impede reutilizar um banco existente.
mysql_local -e "CREATE DATABASE \`$db\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
selected=$(mysql_local "$db" -e 'SELECT DATABASE()')
[[ $selected == "$db" ]] || exit 1
count=$(mysql_local "$db" -e 'SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()')
[[ $count == 0 ]] || exit 1
unset MYSQL_PWD
dir=$(mktemp -d "${TMPDIR:-/tmp}/vitalis-56r.XXXXXXXX")
git clone --quiet --no-hardlinks --no-checkout "$repo" "$dir/repo"
git -C "$dir/repo" checkout --quiet --detach "$sha"
export DB_HOST=127.0.0.1 DB_PORT="$dbport" DB_USER="$dbuser" DB_PASSWORD="$dbpass" DB_DATABASE="$db"
export JWT_SECRET="$(node -p 'require("node:crypto").randomBytes(48).toString("hex")')"
export PATIENT_CPF_ENCRYPTION_KEY="$(node -p 'require("node:crypto").randomBytes(32).toString("base64")')"
export PATIENT_CPF_INDEX_KEY="$(node -p 'require("node:crypto").randomBytes(32).toString("base64")')"
export PATIENT_CPF_KEY_ID=homologacao-56r MAIL_PROVIDER=disabled PORT=3000 HOST=127.0.0.1
export VITALIS_LAB_EXPECT_DATABASE="$db" VITALIS_LAB_EXPECT_PORT="$dbport"
export APP_PUBLIC_ORIGIN=http://127.0.0.1:5500
cd "$dir/repo/backend/node modules"
npm ci >"$dir/npm-ci.log" 2>&1
node -e "const p=require('./config/database');require('./support/lab-database-check').checkLabDatabase(p).then(r=>console.log(r)).finally(()=>p.end()).catch(()=>process.exitCode=1)" >"$dir/preflight.log" 2>&1
npm run db:migrate >"$dir/migrations.log" 2>&1
node server.js >"$dir/api.log" 2>&1 & api=$!
trap 'kill "$api" ${web:-} 2>/dev/null || true' EXIT INT TERM
ready=0
for attempt in {1..60}; do
    kill -0 "$api" 2>/dev/null || { echo 'API não iniciou.' >&2; exit 1; }
    if curl --silent --fail --max-time 1 http://127.0.0.1:3000/__vitalis_lab_ready >/dev/null; then ready=1; break; fi
    sleep 1
done
[[ $ready == 1 ]] || { echo 'API sem prontidão.' >&2; exit 1; }
export VITALIS_FIXTURE_PASSWORD="$(node -p 'require("node:crypto").randomBytes(18).toString("hex")')"
node <<'NODE'
const pool=require('./config/database');
const bcrypt=require('bcryptjs');
(async()=>{
 const hash=await bcrypt.hash(process.env.VITALIS_FIXTURE_PASSWORD,12);
 const [r]=await pool.execute("INSERT INTO usuarios (nome,email,senha_hash,status,motivo_bloqueio) VALUES (?,?,?,'ativo','nenhum')",
 ['Operador Sintético','operador.homologacao@example.test',hash]);
 await pool.execute("INSERT INTO operadores_plataforma (usuario_id,status) VALUES (?,'ativo')",[r.insertId]);
 const [reviewer]=await pool.execute("INSERT INTO usuarios (nome,email,senha_hash,status,motivo_bloqueio) VALUES (?,?,?,'ativo','nenhum')",
 ['Revisor Sintético','revisor.homologacao@example.test',hash]);
 await pool.execute("INSERT INTO operadores_plataforma (usuario_id,status) VALUES (?,'ativo')",[reviewer.insertId]);
})().finally(()=>pool.end()).catch(()=>{process.exitCode=1;});
NODE
printf 'Operador: operador.homologacao@example.test\nRevisor: revisor.homologacao@example.test\nSenha comum: %s\nBanco: %s\nSHA: %s\n' "$VITALIS_FIXTURE_PASSWORD" "$db" "$sha" >"$dir/acesso-local.txt"
unset VITALIS_FIXTURE_PASSWORD
python3 -m http.server 5500 --bind 127.0.0.1 --directory "$dir/repo" >"$dir/web.log" 2>&1 & web=$!
for attempt in {1..30}; do
    kill -0 "$web" 2>/dev/null || { echo 'Servidor web não iniciou.' >&2; exit 1; }
    if curl --silent --fail --max-time 1 http://127.0.0.1:5500/login.html >/dev/null; then break; fi
    sleep 1
done
curl --silent --fail --max-time 2 http://127.0.0.1:5500/login.html >/dev/null
echo "Abra http://127.0.0.1:5500/login.html"
echo "Evidências e acesso sintético em $dir. Banco novo: $db"
echo 'Ctrl+C encerra os servidores. Banco e arquivos ficam preservados para inspeção.'
wait
