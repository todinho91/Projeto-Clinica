const assert = require('node:assert/strict');

async function verifyProfessionalIdentity({ setup, controllers, operatorId, response }) {
    const tenant = require('../middleware/tenant');
    const identityOnly = require('../middleware/identityOnly');
    const registration = response();
    await controllers.auth.registerProfessional({ body: {
        nome: 'Psicóloga Sintética', nome_exibicao: 'Psicóloga de Teste',
        email: 'psicologia.identidade@example.test', senha: 'senha-sintetica-identidade',
        tipo_profissional: 'Psicologia', conselho_tipo: 'CRP',
        conselho_regional: '08', conselho_numero: '000099'
    } }, registration);
    assert.equal(registration.statusCode, 201);
    const [[user]] = await setup.execute('SELECT id, auth_versao FROM usuarios WHERE email=?',
        ['psicologia.identidade@example.test']);
    const userId = Number(user.id);
    const provision = async () => {
        const res = response();
        await controllers.practice.provision({ userId, auth:{authVersion:1}, body: {
            nome: 'Consultório Sintético Psicologia', slug: 'psicologia-sintetica',
            timezone: 'America/Sao_Paulo', nome_exibicao: 'Psicóloga de Teste'
        } }, res);
        return res;
    };
    const verify = async (status, source, actor = operatorId) => {
        const res = response();
        await controllers.practice.verifyIdentity({ userId: actor, auth:{authVersion:1}, params: { userId: String(userId) },
            body: { status_verificacao: status, fonte: source, justificativa: 'Consulta sintética de teste' }
        }, res);
        return res;
    };
    assert.equal((await provision()).statusCode, 403);
    assert.equal((await verify('verificada', 'CFP_CRP', userId)).statusCode, 403);
    assert.equal((await verify('verificada', 'CFM_CRM')).statusCode, 400);
    const decisions = await Promise.all([verify('verificada', 'CFP_CRP'), verify('verificada', 'CFP_CRP')]);
    assert.deepEqual(decisions.map(r => r.statusCode).sort(), [200, 409]);
    const practice = await provision();
    assert.equal(practice.statusCode, 201);
    const clinicId = Number(practice.body.id);
    const [[membership]] = await setup.execute(
        'SELECT sessao_versao FROM clinica_usuarios WHERE clinica_id=? AND usuario_id=?', [clinicId, userId]);
    const clinicRequest = { userId, auth: { tokenType: 'clinic', clinicId,
        membershipVersion: Number(membership.sessao_versao) } };
    const oldIdentity = { userId, auth: { tokenType: 'identity', authVersion: Number(user.auth_versao) } };
    // Uma falha de auditoria precisa desfazer a mudança de estado e a revogação.
    await setup.query("CREATE TRIGGER identity_test_failure BEFORE INSERT ON verificacoes_identidade_profissional FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic audit failure'");
    try { assert.equal((await verify('suspensa', 'ADMINISTRATIVA')).statusCode, 500); }
    finally { await setup.query('DROP TRIGGER identity_test_failure'); }
    const [[stillVerified]] = await setup.execute(
        'SELECT status_verificacao FROM identidades_profissionais WHERE usuario_id=?', [userId]);
    assert.equal(stillVerified.status_verificacao, 'verificada');
    assert.equal((await verify('suspensa', 'ADMINISTRATIVA')).statusCode, 200);
    const denied = response(); let allowed = false;
    await identityOnly(oldIdentity, denied, () => { allowed = true; });
    assert.equal(denied.statusCode, 401); assert.equal(allowed, false);
    const suspended = response();
    await tenant(clinicRequest, suspended, () => { allowed = true; });
    assert.equal(suspended.statusCode, 403);
    assert.equal((await verify('verificada', 'CFP_CRP')).statusCode, 200);
    const after = response();
    await tenant(clinicRequest, after, () => { allowed = true; });
    assert.equal(after.statusCode, 403, 'token antigo não recupera acesso após reativação');
    const oldAfter = response();
    await identityOnly(oldIdentity, oldAfter, () => { allowed = true; });
    assert.equal(oldAfter.statusCode, 401);
    const [[audit]] = await setup.execute(
        'SELECT COUNT(*) AS total FROM verificacoes_identidade_profissional WHERE usuario_id=?', [userId]);
    assert.equal(Number(audit.total), 3);
    const [[current]] = await setup.execute('SELECT auth_versao FROM usuarios WHERE id=?',[userId]);
    const selection = response();
    const [, suspension] = await Promise.all([
        controllers.auth.selectClinic({userId,auth:{authVersion:Number(current.auth_versao)},
            body:{clinica_id:clinicId}},selection),
        verify('suspensa','ADMINISTRATIVA')
    ]);
    if (suspension.statusCode === 409)
        assert.equal((await verify('suspensa','ADMINISTRATIVA')).statusCode,200);
    else assert.equal(suspension.statusCode,200);
    assert.ok([200,401,403,409].includes(selection.statusCode));
    if (selection.statusCode === 200) {
        const authenticate = require('../middleware/auth');
        const request = {headers:{authorization:'Bearer '+selection.body.token}};
        authenticate(request,response(),()=>{});
        const revoked = response(); let permitted=false;
        await tenant(request,revoked,()=>{permitted=true;});
        assert.equal(permitted,false); assert.equal(revoked.statusCode,403);
    }
    assert.equal((await verify('verificada','CFP_CRP')).statusCode,200);
    const stale = response();
    await controllers.auth.selectClinic({userId,auth:{authVersion:Number(current.auth_versao)},
        body:{clinica_id:clinicId}},stale);
    assert.equal(stale.statusCode,401);
    // A requisição já começou, mas sua transação só prossegue após suspensão e reativação.
    const pool = require('../config/database');
    const [[latest]] = await setup.execute('SELECT auth_versao FROM usuarios WHERE id=?',[userId]);
    const original = pool.getConnection.bind(pool);
    let release, entered;
    const gate = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    pool.getConnection = async () => { pool.getConnection = original; entered(); await gate; return original(); };
    const delayed = response();
    const pending = controllers.practice.provision({userId,auth:{authVersion:Number(latest.auth_versao)},
        body:{nome:'Consultório Atrasado',slug:'atrasado-sintetico',timezone:'America/Sao_Paulo',nome_exibicao:'Perfil Sintético'}},delayed);
    await started;
    try {
        assert.equal((await verify('suspensa','ADMINISTRATIVA')).statusCode,200);
        assert.equal((await verify('verificada','CFP_CRP')).statusCode,200);
    } finally { release(); pool.getConnection = original; }
    await pending;
    assert.equal(delayed.statusCode,401);


}
module.exports = { verifyProfessionalIdentity };
