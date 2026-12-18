const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { runMigrations } = require('../scripts/db/migrator');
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
        const [[before]] = await connection.execute(
            'SELECT * FROM identidades_profissionais WHERE usuario_id=?',[user.insertId]);
        await runMigrations({connection,migrationsDir,logger});
        const [[after]] = await connection.execute(
            'SELECT * FROM identidades_profissionais WHERE usuario_id=?',[user.insertId]);
        for (const [key,value] of Object.entries(before)) assert.deepEqual(after[key],value);
        assert.equal(after.profissao_codigo,null);
        assert.equal(after.registro_chave,null);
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
async function verifyIdentitySecurity({connection, controllers, operatorUserId, legacyUserId}) {
    const body = {tipo_profissional:'Psicologia',conselho_tipo:'CRP',conselho_regional:'08',
        conselho_numero:'009876',nome_exibicao:'Psicóloga Legado',fonte:'CFP_CRP',
        justificativa:'Consulta sintética na fonte oficial'};
    const regularize = async actor => {
        const r=response(); await controllers.practice.regularizeIdentity({
            userId:actor,params:{userId:String(legacyUserId)},body},r); return r;
    };
    assert.equal((await regularize(legacyUserId)).statusCode,403);
    await connection.query("CREATE TRIGGER identity_regularization_failure BEFORE INSERT ON auditoria_plataforma FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic failure'");
    try { assert.equal((await regularize(operatorUserId)).statusCode,500); }
    finally { await connection.query('DROP TRIGGER identity_regularization_failure'); }
    const [[unchanged]] = await connection.execute('SELECT profissao_codigo FROM identidades_profissionais WHERE usuario_id=?',[legacyUserId]);
    assert.equal(unchanged.profissao_codigo,null);
    assert.equal((await regularize(operatorUserId)).statusCode,200);
    const [[updated]] = await connection.execute('SELECT profissao_codigo,status_verificacao,registro_chave FROM identidades_profissionais WHERE usuario_id=?',[legacyUserId]);
    assert.equal(updated.profissao_codigo,'PSICOLOGIA'); assert.equal(updated.status_verificacao,'pendente');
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
    const [[audit]] = await connection.execute("SELECT COUNT(*) AS total FROM auditoria_plataforma WHERE acao='identidade_profissional_regularizada' AND entidade_id=?",[legacyUserId]);
    assert.equal(Number(audit.total),1);
}
module.exports = { verifyIdentityUpgrade, verifyIdentitySecurity };
