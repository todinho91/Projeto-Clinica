#!/usr/bin/env bash
set -euo pipefail
umask 077
sha=${1:-}
scenario=${2:-vazio}
[[ $scenario == vazio || $scenario == preenchido ]] || { echo 'Cenário deve ser vazio ou preenchido.' >&2; exit 1; }
[[ $sha =~ ^[0-9a-f]{40}$ ]] || { echo 'Informe o SHA completo da PR.' >&2; exit 1; }
repo=$(git rev-parse --show-toplevel)
[[ $(git -C "$repo" rev-parse HEAD) == "$sha" ]] || { echo 'SHA divergente.' >&2; exit 1; }
for cmd in mysql node npm python3 ss curl; do command -v "$cmd" >/dev/null; done
node -e 'if (+process.versions.node.split(".")[0]!==22)process.exit(1)' || { echo 'Ative Node.js 22, por exemplo nvm use 22, e execute novamente.' >&2; exit 1; }
for port in 3000 5500; do
    if ss -H -ltn "sport = :$port" | grep -q .; then echo "Porta $port ocupada." >&2; exit 1; fi
done
read -r -p 'Usuário MySQL 8 local para banco descartável: ' dbuser
read -r -s -p 'Senha MySQL local: ' dbpass; echo
read -r -p 'Porta MySQL [3306]: ' dbport
dbport=${dbport:-3306}
[[ $dbport =~ ^[0-9]+$ ]] || exit 1
export MYSQL_PWD=$dbpass
mysql_local() { mysql --protocol=TCP -h 127.0.0.1 -P "$dbport" -u "$dbuser" --batch --skip-column-names "$@"; }
[[ $(mysql_local -e 'SELECT VERSION()') == 8.* ]] || { echo 'Exige MySQL 8.' >&2; exit 1; }
# CREATE TRIGGER em instalações com binlog pode exigir configuração do servidor.
binlog=$(mysql_local -e 'SELECT CONCAT(@@GLOBAL.log_bin, ":", @@GLOBAL.log_bin_trust_function_creators)')
echo "MySQL log_bin:trust_function_creators = $binlog"
if [[ $binlog == 1:0 ]]; then
    echo 'Aviso: a migration 021 pode falhar com erro 1419 ao criar triggers.'
    echo 'Use um MySQL 8 descartável configurado na inicialização com --log-bin-trust-function-creators=1.'
    echo 'Em servidor compartilhado, consulte o DBA. Registre o valor original antes de qualquer alteração manual e restaure-o depois.'
fi
db=vitalis_finance_b2_test
created=0
api= web= work=
cleanup() {
    [[ -z $api ]] || kill "$api" 2>/dev/null || true
    [[ -z $web ]] || kill "$web" 2>/dev/null || true
    [[ -z $api ]] || wait "$api" 2>/dev/null || true
    [[ -z $web ]] || wait "$web" 2>/dev/null || true
    [[ -z $work ]] || rm -f "$work/acesso.txt"
    if [[ $created == 1 ]]; then
        echo "Removendo somente o banco descartável criado por este processo: $db"
        MYSQL_PWD=$dbpass mysql_local -e "DROP DATABASE \`$db\`" || echo "Remova manualmente o banco descartável $db." >&2
    fi
    # O diretório é criado exclusivamente por este processo via mktemp.
    if [[ -n $work && -d $work ]]; then rm -rf -- "$work"; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
# Sem IF NOT EXISTS. Nunca reutiliza nem migra um banco existente.
mysql_local -e "CREATE DATABASE \`$db\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
created=1
unset MYSQL_PWD
export DB_HOST=127.0.0.1 DB_PORT=$dbport DB_USER=$dbuser DB_PASSWORD=$dbpass DB_DATABASE=$db
export NODE_ENV=test FINANCE_SYNTHETIC_API=1 PORT=3000 HOST=127.0.0.1
export JWT_SECRET="$(node -p 'require("node:crypto").randomBytes(48).toString("hex")')"
export FINANCE_OPERATION_KEY="$(node -p 'require("node:crypto").randomBytes(48).toString("hex")')"
export PATIENT_CPF_ENCRYPTION_KEY="$(node -p 'require("node:crypto").randomBytes(32).toString("base64")')"
export PATIENT_CPF_INDEX_KEY="$(node -p 'require("node:crypto").randomBytes(32).toString("base64")')"
export PATIENT_CPF_KEY_ID=synthetic-b3 MAIL_PROVIDER=disabled
export APP_PUBLIC_ORIGIN=http://127.0.0.1:5500 CORS_ORIGINS=http://127.0.0.1:5500,http://127.0.0.1:5501
export VITALIS_FIXTURE_PASSWORD="$(node -p 'require("node:crypto").randomBytes(18).toString("hex")')"
work=$(mktemp -d "${TMPDIR:-/tmp}/vitalis-ui01.XXXXXXXX")
cd "$repo/backend/node modules"
echo "Logs locais: $work"
if ! npm ci >"$work/npm.log" 2>&1; then
    echo "Falha na instalação. Consulte $work/npm.log" >&2
    tail -n 30 "$work/npm.log" >&2
    exit 1
fi
if ! npm run db:migrate >"$work/migrations.log" 2>&1; then
    echo "Falha nas migrations. Consulte $work/migrations.log" >&2
    tail -n 40 "$work/migrations.log" >&2
    if [[ $binlog == 1:0 ]] || grep -Eqi '1419|SUPER privilege|log_bin_trust_function_creators' "$work/migrations.log"; then
        echo 'Diagnóstico: verifique log_bin e log_bin_trust_function_creators com o DBA.' >&2
        echo 'Prefira instância descartável iniciada com --log-bin-trust-function-creators=1.' >&2
        echo 'Se o DBA optar por alteração temporária, deve registrar e restaurar o valor global original após a homologação.' >&2
        echo 'O script não altera configurações globais nem concede privilégios.' >&2
    fi
    exit 1
fi
node <<'NODE'
const pool=require('./config/database'), bcrypt=require('bcryptjs');
(async()=>{
 const [[db]]=await pool.query('SELECT DATABASE() db');
 if(db.db!=='vitalis_finance_b2_test')throw Error('Banco inesperado');
 const hash=await bcrypt.hash(process.env.VITALIS_FIXTURE_PASSWORD,10);
 const [c]=await pool.execute("INSERT INTO clinicas (nome,slug,timezone) VALUES ('Consultório sintético','finance-b3','America/Sao_Paulo')");
 const [u]=await pool.execute("INSERT INTO usuarios (nome,email,senha_hash) VALUES ('Titular sintético','titular.b3@example.test',?)",[hash]);
 await pool.execute("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel) VALUES (?,?,'profissional')",[c.insertId,u.insertId]);
 await pool.execute("INSERT INTO identidades_profissionais (usuario_id,tipo_profissional,conselho_tipo,conselho_numero,conselho_uf,status_verificacao) VALUES (?,'Medicina','CRM','999991','PR','verificada')",[u.insertId]);
 const [prof]=await pool.execute("INSERT INTO profissionais (clinica_id,usuario_id,nome_exibicao) VALUES (?,?,'Titular sintético')",[c.insertId,u.insertId]);
 const [patient]=await pool.execute("INSERT INTO pacientes (clinica_id,nome) VALUES (?,'Paciente sintético B3')",[c.insertId]);
 await pool.execute("INSERT INTO consultas (clinica_id,paciente_id,profissional_id,inicio_em,fim_em,criado_por_usuario_id) VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 DAY),DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 DAY)+INTERVAL 30 MINUTE,?)",[c.insertId,patient.insertId,prof.insertId,u.insertId]);
 await pool.execute("INSERT INTO consultorios_profissionais (clinica_id,titular_usuario_id) VALUES (?,?)",[c.insertId,u.insertId]);
 await pool.execute("INSERT INTO consultorio_locais (clinica_id,nome,endereco_linha,cidade,uf) VALUES (?,'Sala sintética','Rua sintética','Cidade','PR')",[c.insertId]);
 const [s]=await pool.execute("INSERT INTO usuarios (nome,email,senha_hash) VALUES ('Secretária sintética','secretaria.b3@example.test',?)",[hash]);
 await pool.execute("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel) VALUES (?,?,'secretaria')",[c.insertId,s.insertId]);
 // Clínica separada para homologar os papéis vinculados sem alterar o titular autônomo.
 const [clinic]=await pool.execute("INSERT INTO clinicas (nome,slug,timezone) VALUES ('Clínica sintética UI-R1','clinica-ui-r1','America/Sao_Paulo')");
 for(const [email,role,name] of [
   ['admin.ui@example.test','administrador','Administrador sintético'],
   ['secretaria.ui@example.test','secretaria','Secretária vinculada sintética'],
   ['profissional.ui@example.test','profissional','Profissional vinculado sintético'],
   ['paciente.ui@example.test','paciente','Paciente vinculado sintético']]){
   const [user]=await pool.execute("INSERT INTO usuarios (nome,email,senha_hash) VALUES (?,?,?)",[name,email,hash]);
   await pool.execute("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel) VALUES (?,?,?)",[clinic.insertId,user.insertId,role]);
   if(role==='profissional')await pool.execute("INSERT INTO profissionais (clinica_id,usuario_id,nome_exibicao) VALUES (?,?,?)",[clinic.insertId,user.insertId,name]);
   if(role==='paciente')await pool.execute("INSERT INTO pacientes (clinica_id,usuario_id,nome) VALUES (?,?,?)",[clinic.insertId,user.insertId,name]);
 }
})().catch(()=>{console.error('Falha na fixture.');process.exitCode=1;}).finally(()=>pool.end());
NODE
printf 'Titular: titular.b3@example.test\nSecretária: secretaria.b3@example.test\nAdministrador: admin.ui@example.test\nSecretária vinculada: secretaria.ui@example.test\nProfissional vinculado: profissional.ui@example.test\nPaciente: paciente.ui@example.test\nSenha sintética: %s\n' "$VITALIS_FIXTURE_PASSWORD" >"$work/acesso.txt"
unset VITALIS_FIXTURE_PASSWORD
node server.js >"$work/api.log" 2>&1 & api=$!
for i in {1..40}; do
    kill -0 "$api" 2>/dev/null || { echo "API falhou. Consulte $work/api.log" >&2; tail -n 30 "$work/api.log" >&2; exit 1; }
    if curl -s -o /dev/null http://127.0.0.1:3000/api/auth/login; then break; fi
    sleep 1
done
python3 -m http.server 5500 --bind 127.0.0.1 --directory "$repo" >"$work/web.log" 2>&1 & web=$!
kill -0 "$web" 2>/dev/null || { echo "Servidor web falhou. Consulte $work/web.log" >&2; exit 1; }
if [[ $scenario == preenchido ]]; then
    node "$repo/scripts/seed-ui-01.cjs" "$work/acesso.txt" || { echo 'Falha ao preparar cenário sintético.' >&2; exit 1; }
fi
echo "Cenário: $scenario"
echo "Abra http://127.0.0.1:5500/"
echo "Acessos sintéticos em $work/acesso.txt"
echo "Ctrl+C encerra os servidores e remove o banco criado."
wait "$api" "$web"
