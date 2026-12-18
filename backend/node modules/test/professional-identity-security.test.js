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
const psy = { nome_exibicao:'Perfil Sintético', tipo_profissional:'Psicologia', conselho_tipo:'CRP', conselho_regional:'08', conselho_numero:'000123' };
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

test('rotas reais respeitam papel, titularidade e capacidades do contexto', async t => {
    const app = require('../server');
    let role='secretaria', practiceContext=true, owner=false;
    t.mock.method(pool,'execute',async sql => {
        if (/FROM clinica_usuarios cu/.test(sql)) return [[{
            clinica_id:20,papel:role,sessao_versao:1,clinica_nome:'Consultório sintético',
            consultorio_id:practiceContext?20:null,consultorio_titular_usuario_id:owner?7:8,
            identidade_profissional_status:'verificada',identidade_vinculo_status:owner?'verificada':null,
            consultorio_titular:owner?1:0,gerenciar_disponibilidade:0
        }]];
        if (/SELECT profissao_codigo, status_verificacao/.test(sql))
            return [[{profissao_codigo:'PSICOLOGIA',status_verificacao:'verificada'}]];
        if (/FROM especialidades e/.test(sql)) return [[]];
        if (/FROM clinicas WHERE id/.test(sql)) return [[{id:20,nome:'Sintético',status:'ativa'}]];
        throw Error('Consulta inesperada no teste');
    });
    const server=app.listen(0,'127.0.0.1');
    await new Promise(resolve=>server.once('listening',resolve));
    t.after(()=>server.close());
    const base='http://127.0.0.1:'+server.address().port;
    const token=jwt.sign({sub:'7',token_type:'clinic',clinic_id:20,membership_version:1},jwtSecret);
    const get=path=>fetch(base+'/api'+path,{headers:{Authorization:'Bearer '+token}});
    assert.equal((await get('/especialidades/gestao')).status,200);
    assert.equal((await get('/clinica/configuracoes')).status,403);
    let capabilities=await (await get('/profissionais/capacidades')).json();
    assert.equal(capabilities.disponiveis.gerenciar_consultorio,false);
    role='profissional'; owner=true;
    assert.equal((await get('/especialidades/gestao')).status,200);
    capabilities=await (await get('/profissionais/capacidades')).json();
    assert.equal(capabilities.disponiveis.gerenciar_consultorio,true);
    assert.ok(capabilities.futuros.includes('medical_records'));
    role='administrador'; owner=false;
    assert.equal((await get('/clinica/configuracoes')).status,403);
    practiceContext=false;
    assert.equal((await get('/clinica/configuracoes')).status,200);
});

test('legados CRP e CRM preservam equivalências explícitas e ambiguidades', async () => {
    const crp=professionalIdentity({...psy,conselho_numero:'000123'});
    const crm=professionalIdentity({...med,conselho_numero:'12345P'});
    for (const [identity,raw,expected] of [
        [crp,'000123',false],[crp,'CRP-08/000123',false],[crp,'08/000123',false],
        [crp,'CRP-09/000123',true],[crp,'000124',true],[crp,'000123-1',true],
        [crm,'12345P',false],[crm,'CRM-SP 12345P',false],[crm,'CRM-RJ 12345P',true],
        [crm,'12345',true]
    ]) {
        const db={execute:async sql=>/mutex/.test(sql)?[[{id:1}]]:[[{conselho_numero:raw}]]};
        assert.equal(await lockAndCheckRegistration(db,identity),expected,raw);
    }
});
test('porta do banco é compartilhada e valida configuração do laboratório', async () => {
    const {loadDatabaseConfig}=require('../scripts/db/config');
    const env={DB_HOST:'127.0.0.1',DB_PORT:'3307',DB_USER:'fixture',DB_PASSWORD:'fixture',
        DB_DATABASE:'vitalis_consultorios_56r_unit_test',HOST:'127.0.0.1',
        VITALIS_LAB_EXPECT_DATABASE:'vitalis_consultorios_56r_unit_test',VITALIS_LAB_EXPECT_PORT:'3307'};
    assert.equal(loadDatabaseConfig(env).port,3307);
    assert.throws(()=>loadDatabaseConfig({...env,DB_PORT:'0'}));
    const {checkLabDatabase}=require('../support/lab-database-check');
    const db={query:async()=>[[{db:env.DB_DATABASE,version:'8.0.46',port:3307}]]};
    assert.equal((await checkLabDatabase(db,env)).port,3307);
    await assert.rejects(checkLabDatabase(db,{...env,DB_PORT:'3306'}));
});
