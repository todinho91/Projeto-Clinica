const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { runMigrations, splitSqlStatements } = require('../scripts/db/migrator');
function response() { return { statusCode:0, status(n){this.statusCode=n;return this;}, json(body){this.body=body;return this;} }; }

async function verifyIdentityUpgrade(connection, migrationsDir) {
    const previous = await fs.mkdtemp(path.join(os.tmpdir(), 'vitalis-identity-upgrade-'));
    try {
        for (const file of await fs.readdir(migrationsDir)) {
            if (/^\d{3}_.*\.sql$/.test(file) && Number(file.slice(0,3)) < 20)
                await fs.copyFile(path.join(migrationsDir,file),path.join(previous,file));
        }
        const logger = { info() {} };
        await runMigrations({connection,migrationsDir:previous,logger});
        const [user] = await connection.execute(
            "INSERT INTO usuarios (nome,email,senha_hash,status,motivo_bloqueio) VALUES (?,?,?,'ativo','nenhum')",
            ['Legado Sintético','legado.56r@example.test',randomBytes(32).toString('hex')]);
        await connection.execute(`INSERT INTO identidades_profissionais
            (usuario_id,tipo_profissional,conselho_tipo,conselho_numero,conselho_uf,status_verificacao)
            VALUES (?,'Psicologia','CRP','009876','PR','suspensa')`,[user.insertId]);
        const [clinic] = await connection.execute("INSERT INTO clinicas (nome,slug) VALUES ('Consultório Legado','legado-56r')");
        await connection.execute("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel,status) VALUES (?,?,'profissional','ativo')",[clinic.insertId,user.insertId]);
        const [professional] = await connection.execute(`INSERT INTO profissionais
            (clinica_id,usuario_id,nome_exibicao,tipo_profissional,conselho_tipo,conselho_numero)
            VALUES (?,?,'Perfil Legado','Psicologia','CRP','009876')`,[clinic.insertId,user.insertId]);
        await connection.execute("INSERT INTO consultorios_profissionais (clinica_id,titular_usuario_id) VALUES (?,?)",[clinic.insertId,user.insertId]);
        const [patient] = await connection.execute("INSERT INTO pacientes (clinica_id,nome) VALUES (?,'Paciente Sintético Legado')",[clinic.insertId]);
        const [appointment] = await connection.execute(`INSERT INTO consultas
            (clinica_id,paciente_id,profissional_id,inicio_em,fim_em,status,criado_por_usuario_id)
            VALUES (?,?,?,'2025-01-01 10:00:00','2025-01-01 10:30:00','realizada',?)`,
            [clinic.insertId,patient.insertId,professional.insertId,user.insertId]);
        await connection.execute(`INSERT INTO consultas_historico
            (clinica_id,consulta_id,versao,acao,status_novo,inicio_novo,fim_novo,alterado_por_usuario_id)
            VALUES (?,?,1,'agendada','realizada','2025-01-01 10:00:00','2025-01-01 10:30:00',?)`,
            [clinic.insertId,appointment.insertId,user.insertId]);
        // Executa somente o primeiro DDL da 020 para simular uma falha real no schema descartável.
        const sql = await fs.readFile(path.join(migrationsDir,'020_professional_identity_capabilities.sql'),'utf8');
        await connection.query(splitSqlStatements(sql)[0]);
        await assert.rejects(runMigrations({connection,migrationsDir,logger}), /MIGRATION_020_PARTIAL/);
        await connection.query(`ALTER TABLE identidades_profissionais
            DROP INDEX uk_identidade_crp_regional, DROP COLUMN profissao_codigo,
            DROP COLUMN conselho_regional, DROP COLUMN nome_exibicao, MODIFY conselho_uf CHAR(2) NOT NULL`);
        const [[before]] = await connection.execute(
            'SELECT * FROM identidades_profissionais WHERE usuario_id=?',[user.insertId]);
        await runMigrations({connection,migrationsDir,logger});
        const [[after]] = await connection.execute(
            'SELECT * FROM identidades_profissionais WHERE usuario_id=?',[user.insertId]);
        for (const [key,value] of Object.entries(before)) assert.deepEqual(after[key],value);
        assert.equal(after.profissao_codigo,null);
        assert.equal(after.registro_chave,null);
        const again = await runMigrations({connection,migrationsDir,logger});
        assert.equal(again.applied.length,0);
        const [[ledger]] = await connection.execute(
            "SELECT checksum FROM schema_migrations WHERE version='020_professional_identity_capabilities.sql'");
        await connection.execute("DELETE FROM schema_migrations WHERE version='020_professional_identity_capabilities.sql'");
        try {
            await assert.rejects(runMigrations({connection,migrationsDir,logger}), /MIGRATION_020_PARTIAL/);
        } finally {
            await connection.execute('INSERT INTO schema_migrations (version,checksum) VALUES (?,?)',
                ['020_professional_identity_capabilities.sql',ledger.checksum]);
        }
        return Number(user.insertId);
    } finally { await fs.rm(previous,{recursive:true,force:true}); }
}
async function verifyIdentitySecurity({connection, controllers, operatorUserId, reviewerUserId, legacyUserId}) {
    const snapshot = async () => {
        const tables = ['consultorios_profissionais','clinica_usuarios','pacientes','consultas','consultas_historico','prontuario_registros','prontuario_versoes'];
        const result = {};
        for (const table of tables) {
            const [rows] = await connection.query(`SELECT t.* FROM \`${table}\` t
                JOIN consultorios_profissionais cp ON cp.clinica_id=t.clinica_id
                WHERE cp.titular_usuario_id=? ORDER BY t.clinica_id`,[legacyUserId]);
            result[table] = rows.map(row => {
                if (table === 'clinica_usuarios') { const {sessao_versao,atualizado_em,...stable} = row; return stable; }
                return row;
            });
        }
        return result;
    };
    const before = await snapshot();
    const body = {tipo_profissional:'Psicologia',conselho_tipo:'CRP',conselho_regional:'08',
        conselho_numero:'009876',nome_exibicao:'Psicóloga Legado',fonte:'CFP_CRP',
        justificativa:'Consulta sintética na fonte oficial'};
    const regularize = async actor => {
        const r=response(); await controllers.practice.regularizeIdentity({
            userId:actor,auth:{authVersion:1},params:{userId:String(legacyUserId)},body},r); return r;
    };
    assert.equal((await regularize(legacyUserId)).statusCode,403);
    await connection.query("CREATE TRIGGER identity_regularization_failure BEFORE INSERT ON auditoria_plataforma FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic failure'");
    try { assert.equal((await regularize(operatorUserId)).statusCode,500); }
    finally { await connection.query('DROP TRIGGER identity_regularization_failure'); }
    const [[unchanged]] = await connection.execute('SELECT profissao_codigo FROM identidades_profissionais WHERE usuario_id=?',[legacyUserId]);
    assert.equal(unchanged.profissao_codigo,null);
    assert.equal((await regularize(operatorUserId)).statusCode,200);
    const verify = async actor => {
        const r=response(); await controllers.practice.verifyIdentity({userId:actor,auth:{authVersion:1},
            params:{userId:String(legacyUserId)},body:{status_verificacao:'verificada',fonte:'CFP_CRP',
                justificativa:'Revisão sintética independente'}},r); return r;
    };
    assert.equal((await verify(operatorUserId)).statusCode,403);
    assert.equal((await verify(reviewerUserId)).statusCode,200);
    const [[updated]] = await connection.execute('SELECT profissao_codigo,status_verificacao,registro_chave FROM identidades_profissionais WHERE usuario_id=?',[legacyUserId]);
    assert.equal(updated.profissao_codigo,'PSICOLOGIA'); assert.equal(updated.status_verificacao,'verificada');
    assert.equal(updated.registro_chave,'009876');
    assert.equal((await regularize(operatorUserId)).statusCode,409);
    const register = async (email,regional,number) => {
        const r=response(); await controllers.auth.registerProfessional({body:{
            nome:'Profissional Sintético',email,senha:'senha-sintetica-56r',
            ...body,conselho_regional:regional,conselho_numero:number}},r); return r.statusCode;
    };
    const simultaneous = await Promise.all([
        register('concorrente.a.56r@example.test','08','CRP-08/001234'),
        register('concorrente.b.56r@example.test','08','001234')
    ]);
    assert.deepEqual(simultaneous.sort(),[201,409]);
    assert.equal(await register('regional.56r@example.test','09','001234'),201);
    assert.equal(await register('legado.conflito.56r@example.test','08','009876'),409);
    assert.deepEqual(await snapshot(),before);
    const [[profile]] = await connection.execute(`SELECT p.nome_exibicao,p.tipo_profissional,p.conselho_tipo,p.conselho_numero
        FROM profissionais p JOIN consultorios_profissionais cp ON cp.clinica_id=p.clinica_id
        AND cp.titular_usuario_id=p.usuario_id WHERE p.usuario_id=?`,[legacyUserId]);
    assert.deepEqual(profile,{nome_exibicao:'Psicóloga Legado',tipo_profissional:'Psicologia',conselho_tipo:'CRP',conselho_numero:'009876'});
    for (const [index,raw] of ['000123','CRP-08/000123','08/000123'].entries()) {
        const [u] = await connection.execute("INSERT INTO usuarios (nome,email,senha_hash,status,motivo_bloqueio) VALUES (?,?,?,'ativo','nenhum')",
            ['Legado Comparação','comparacao'+index+'@example.test','synthetic-fixture-hash']);
        await connection.execute("INSERT INTO identidades_profissionais (usuario_id,tipo_profissional,conselho_tipo,conselho_numero,conselho_uf) VALUES (?,'Psicologia','CRP',?,NULL)",[u.insertId,raw]);
        assert.equal(await register('colisao'+index+'@example.test','08','000123'),409,raw);
        await connection.execute('DELETE FROM identidades_profissionais WHERE usuario_id=?',[u.insertId]);
    }
    const medical = async (email,uf,number) => {
        const r=response(); await controllers.auth.registerProfessional({body:{nome:'Medicina Sintética',
            email,senha:'senha-sintetica-56r',tipo_profissional:'Medicina',conselho_tipo:'CRM',
            conselho_uf:uf,conselho_numero:number}},r); return r.statusCode;
    };
    const concurrentCRM=await Promise.all([
        medical('crm-a.56r@example.test','SP','CRM-SP 123456P'),
        medical('crm-b.56r@example.test','SP','123456P')
    ]);
    assert.deepEqual(concurrentCRM.sort(),[201,409]);
    assert.equal(await medical('crm-rj.56r@example.test','RJ','123456P'),201);
    const [[audit]] = await connection.execute("SELECT COUNT(*) AS total FROM auditoria_plataforma WHERE acao='identidade_profissional_regularizada' AND entidade_id=?",[legacyUserId]);
    assert.equal(Number(audit.total),1);
}
module.exports = { verifyIdentityUpgrade, verifyIdentitySecurity };
