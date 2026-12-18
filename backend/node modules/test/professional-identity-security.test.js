const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
Object.assign(process.env, { DB_HOST:'127.0.0.1', DB_USER:'fixture', DB_PASSWORD:'fixture',
    DB_DATABASE:'fixture', JWT_SECRET:randomBytes(32).toString('hex'), MAIL_PROVIDER:'disabled' });
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { jwtSecret } = require('../config/environment');
const optional = require('../middleware/optionalAuth');
const { professionalIdentity, registrationNumber, lockAndCheckRegistration } = require('../support/professional-identity');
const workspaceManager = require('../middleware/workspaceManager');
const practice = require('../controllers/consultorioController');
function response() { return { statusCode:0, status(n){this.statusCode=n;return this;}, json(body){this.body=body;return this;} }; }
const psy = { tipo_profissional:'Psicologia', conselho_tipo:'CRP', conselho_regional:'08', conselho_numero:'000123' };
const med = { tipo_profissional:'Medicina', conselho_tipo:'CRM', conselho_uf:'SP', conselho_numero:'12345P' };
test('registro conserva zeros, sufixos e jurisdição e só remove prefixo explícito correspondente', () => {
    assert.equal(professionalIdentity({...psy, conselho_numero:'CRP-08/000123'}).registrationKey, '000123');
    assert.equal(professionalIdentity({...psy, conselho_numero:'123'}).registrationKey, '123');
    assert.equal(professionalIdentity({...med, conselho_numero:'CRM-SP 12345p'}).registrationKey, '12345P');
    assert.equal(professionalIdentity({...med, conselho_numero:'EME123'}).registrationKey, 'EME123');
    assert.equal(professionalIdentity({...psy, conselho_numero:'CRP-09/000123'}), null);
    assert.equal(registrationNumber('000123-1','CRP','08').key, '000123-1');
});
test('comparação serializada considera região, legado ambíguo e registros distintos', async () => {
    const identity = professionalIdentity(psy);
    for (const [row, allowed] of [
        [{registro_chave:'000123',registro_jurisdicao:'08'}, false],
        [{registro_chave:'000123',registro_jurisdicao:'09'}, true],
        [{conselho_numero:'000123',conselho_regional:null}, false],
        [{conselho_numero:'000124',conselho_regional:null}, true]
    ]) {
        const calls=[];
        const db={execute:async sql => {calls.push(sql); return /mutex/.test(sql) ? [[{id:1}]] : [[row]];}};
        assert.equal(await lockAndCheckRegistration(db,identity),allowed);
        assert.match(calls[0], /FOR UPDATE/); assert.match(calls[1], /FOR UPDATE/);
    }
});
test('aceite opcional rejeita versões revogadas e limita legado à versão inicial', async t => {
    let version=1;
    t.mock.method(pool,'execute',async()=>[[{auth_versao:version}]]);
    const token = v => jwt.sign({sub:'7',token_type:'identity',...(v===undefined?{}:{auth_version:v})},jwtSecret);
    async function check(value,expected) {
        const res=response(); let next=false;
        await optional({headers:value?{authorization:'Bearer '+value}:{}},res,()=>{next=true;});
        assert.equal(next,expected);
    }
    await check(null,true); await check(token(1),true); await check(token(),true);
    version=2; await check(token(1),false); await check(token(),false); await check(token(2),true);
    version=3; await check(token(2),false); await check(token(3),true);
});
test('gestão institucional não concede poderes em consultório a administrador ou secretária', () => {
    for (const role of ['administrador','operador','profissional']) {
        const res=response(); let next=false;
        workspaceManager('administrador','secretaria')({tenant:{role,isPractice:true}},res,()=>{next=true;});
        assert.equal(next,false); assert.equal(res.statusCode,403);
    }
});
test('regularização exige fonte, justificativa e não permite autoaprovação', async () => {
    const res=response();
    await practice.regularizeIdentity({userId:7,params:{userId:'7'},body:{...psy,fonte:'CFP_CRP',justificativa:'Consulta sintética'}},res);
    assert.equal(res.statusCode,403);
    const bad=response();
    await practice.regularizeIdentity({userId:8,params:{userId:'7'},body:{...psy,fonte:'CFM_CRM',justificativa:'Consulta sintética'}},bad);
    assert.equal(bad.statusCode,400);
});

test('secretaria preserva operações administrativas expressamente permitidas', () => {
    let next=false;
    workspaceManager('administrador','secretaria')({tenant:{role:'secretaria',isPractice:true}},response(),()=>{next=true;});
    assert.equal(next,true);
});
