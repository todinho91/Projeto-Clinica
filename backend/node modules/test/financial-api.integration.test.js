const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

test('API financeira em MySQL 8 descartável', { skip: process.env.FINANCE_API_TEST !== '1', timeout: 300000 }, async () => {
    assert.equal(process.env.TEST_DB_HOST, '127.0.0.1');
    assert.equal(process.env.TEST_DB_DATABASE, 'vitalis_finance_b2_test');
    assert.equal(Number(process.env.TEST_DB_PORT || 3306), 3306);
    Object.assign(process.env, {
        NODE_ENV: 'test', FINANCE_SYNTHETIC_API: '1',
        DB_HOST: '127.0.0.1', DB_PORT: '3306', DB_DATABASE: process.env.TEST_DB_DATABASE,
        DB_USER: process.env.TEST_DB_USER, DB_PASSWORD: process.env.TEST_DB_PASSWORD,
        JWT_SECRET: randomBytes(32).toString('hex'), FINANCE_OPERATION_KEY: randomBytes(32).toString('hex')
    });
    const mysql = require('mysql2/promise');
    const { runMigrations } = require('../scripts/db/migrator');
    const c = await mysql.createConnection({ host: process.env.DB_HOST, port: 3306, user: process.env.DB_USER,
        password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, timezone: 'Z' });
    let server, pool;
    try {
        const [[info]] = await c.query('SELECT DATABASE() AS db, VERSION() AS version, @@port AS port');
        assert.equal(info.db, 'vitalis_finance_b2_test');
        assert.match(info.version, /^8\./);
        assert.equal(Number(info.port), 3306);
        const [[tables]] = await c.query('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()');
        assert.equal(Number(tables.n), 0, 'schema exclusivo e vazio');
        await runMigrations({ connection: c, migrationsDir: path.resolve(__dirname, '../../database/migrations'), logger: { info() {} } });
        const insert = async (sql, args) => (await c.execute(sql, args))[0].insertId;
        async function fixture(suffix) {
            const clinic = await insert("INSERT INTO clinicas (nome,slug,timezone) VALUES (?,?,'UTC')", ['Clínica ' + suffix, 'fin-' + suffix]);
            const user = await insert('INSERT INTO usuarios (nome,email,senha_hash) VALUES (?,?,?)', ['Titular ' + suffix, suffix + '@example.test', 'synthetic-only']);
            const member = await insert("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel) VALUES (?,?,'profissional')", [clinic, user]);
            await insert("INSERT INTO identidades_profissionais (usuario_id,tipo_profissional,conselho_tipo,conselho_numero,conselho_uf,status_verificacao) VALUES (?,'Medicina','CRM',?,'PR','verificada')", [user, suffix]);
            const professional = await insert("INSERT INTO profissionais (clinica_id,usuario_id,nome_exibicao) VALUES (?,?,'Sintético')", [clinic, user]);
            await insert('INSERT INTO consultorios_profissionais (clinica_id,titular_usuario_id) VALUES (?,?)', [clinic, user]);
            const local = await insert("INSERT INTO consultorio_locais (clinica_id,nome,endereco_linha,cidade,uf) VALUES (?,'Local','Rua sintética','Cidade','PR')", [clinic]);
            const patient = await insert("INSERT INTO pacientes (clinica_id,nome) VALUES (?,'Paciente sintético')", [clinic]);
            const consultation = await insert("INSERT INTO consultas (clinica_id,paciente_id,profissional_id,inicio_em,fim_em,criado_por_usuario_id) VALUES (?,?,?,'2030-01-01 12:00:00','2030-01-01 13:00:00',?)", [clinic, patient, professional, user]);
            return { clinic, user, member, local, consultation };
        }
        const a = await fixture('101'), b = await fixture('102');
        const auth = require('../controllers/authController');
        const app = require('../server');
        pool = require('../config/database');
        server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
        const base = 'http://127.0.0.1:' + server.address().port + '/api/financeiro/v1';
        const tokens=new Map();
        const token = f => {
            const key=f.clinic+':'+f.user;
            if(!tokens.has(key))tokens.set(key,auth.clinicToken(f.user,f.clinic,1,1));
            return tokens.get(key);
        };
        async function request(f, method, route, data, key, proof) {
            const res = await fetch(base + route, { method, headers: {
                Authorization: 'Bearer ' + token(f), 'Content-Type': 'application/json',
                ...(key ? { 'Idempotency-Key': key } : {}),
                ...(proof ? { 'Operation-Proof': proof } : {})
            }, ...(data ? { body: JSON.stringify(data) } : {}) });
            const body=await res.json();
            if(res.status===200 && method==='POST' && (route==='/obrigacoes' || /^\/operacoes\/[^/]+\/executar$/.test(route))) {
                const ack=await fetch(base+'/recuperacao/'+body.id+'/confirmar-leitura',{method:'POST',
                    headers:{Authorization:'Bearer '+token(f),'Content-Type':'application/json'},body:'{}'});
                assert.equal(ack.status,200);
            }
            return { status:res.status,body };
        }
        async function prepare(f, tipo) {
            const r = await request(f, 'POST', '/operacoes/preparar', { tipo });
            assert.equal(r.status, 200, JSON.stringify(r.body));
            return r.body;
        }
        async function run(f, tipo, dados, p = null, key = null) {
            p ||= await prepare(f, tipo);
            return request(f, 'POST', '/operacoes/' + tipo + '/executar',
                { dados, comprovante: p.comprovante }, key || p.id);
        }
        const secretaryUser = await insert('INSERT INTO usuarios (nome,email,senha_hash) VALUES (?,?,?)',
            ['Secretária sintética', 'secretaria@example.test', 'synthetic-only']);
        await insert("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel) VALUES (?,?,'secretaria')", [a.clinic, secretaryUser]);
        const secretary = { clinic: a.clinic, user: secretaryUser };
        assert.equal((await request(secretary, 'POST', '/operacoes/preparar', { tipo: 'criar' })).status, 403);
        assert.equal((await request(secretary, 'GET', '/caixa')).status, 403);
        const today = new Date().toISOString().slice(0, 10);
        const effective = () => new Date(Date.now() - 100).toISOString();
        const create = { natureza: 'receber', valor_centavos: '10000', competencia: today,
            descricao: 'Receita sintética', local_id: String(a.local), consulta_id: String(a.consultation) };
        const proof = await prepare(a, 'criar');
        let r = await request(a, 'POST', '/obrigacoes', create, proof.id, proof.comprovante);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const oid = r.body.eventos[0].obrigacao_id, cut = r.body.eventos[0].sequencia;
        await c.execute('UPDATE financeiro_idempotencia SET expira_em=UTC_TIMESTAMP() - INTERVAL 1 SECOND WHERE clinica_id=?', [a.clinic]);
        assert.equal((await run(a, 'criar', create, proof)).body.repetida, true);
        assert.equal((await run(a, 'criar', { ...create, valor_centavos: '10001' }, proof)).status, 409);
        assert.equal((await run(b, 'criar', create, proof)).status, 403);
        assert.equal((await request(b, 'GET', '/obrigacoes/' + oid)).status, 404);
        assert.equal((await run(a, 'criar', create)).status, 409);
        assert.equal((await run(a, 'criar', { ...create, valor_centavos: '10000001' })).status, 400);
        const payment = (id, versao, valor_centavos) => ({ id, versao, valor_centavos, meio: 'pix', efetivado_em: effective() });
        r = await run(a, 'baixar', payment(oid, 1, '3333'));
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const firstMovement = r.body.eventos[0].movimento_id;
        assert.equal((await run(a, 'substituir', { id: oid, versao: 2, motivo: 'Correção', substituta: { natureza: 'receber', valor_centavos: '12000', competencia: today, descricao: 'Revisão' } })).status, 409);
        r = await run(a, 'baixar', payment(oid, 2, '6667'));
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await run(a, 'baixar', payment(oid, 3, '1'))).status, 409);
        r = await run(a, 'retificar', { id: oid, versao: 3, local_id: null, motivo: 'Local corrigido' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const old = await request(a, 'GET', '/obrigacoes/' + oid + '?corte=' + cut);
        assert.equal(old.body.obrigacao.local_id, String(a.local));
        assert.equal(old.body.obrigacao.pago_centavos, '0');
        r = await run(a, 'estornar', { id: firstMovement, versao: 4, valor_centavos: '3333',
            efetivado_em: effective(), confirmacao: true, motivo: 'Devolução sintética' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await run(a, 'estornar', { id: firstMovement, versao: 5, valor_centavos: '1',
            efetivado_em: effective(), confirmacao: true, motivo: 'Excesso' })).status, 409);
        const expense = { natureza: 'pagar', valor_centavos: '5000', competencia: today, descricao: 'Despesa sintética' };
        r = await run(a, 'criar', expense);
        const eid = r.body.eventos[0].obrigacao_id;
        const concurrent = await Promise.all([run(a, 'baixar', payment(eid, 1, '3000')), run(a, 'baixar', payment(eid, 1, '3000'))]);
        assert.deepEqual(concurrent.map(x => x.status).sort(), [200, 409]);
        const em = concurrent.find(x => x.status === 200).body.eventos[0].movimento_id;
        assert.equal((await run(a, 'baixar', payment(eid, 2, '2000'))).status, 200);
        assert.equal((await run(a, 'estornar', { id: em, versao: 3, valor_centavos: '3000',
            efetivado_em: effective(), confirmacao: true, motivo: 'Devolução' })).status, 200);
        const cash = await request(a, 'GET', '/caixa');
        assert.equal(cash.body.caixa.saldo_centavos, '4667');
        // Alterações clínicas não produzem lançamentos financeiros.
        await c.execute("UPDATE consultas SET inicio_em=inicio_em+INTERVAL 1 DAY,fim_em=fim_em+INTERVAL 1 DAY WHERE clinica_id=? AND id=?", [a.clinic, a.consultation]);
        assert.deepEqual((await request(a, 'GET', '/caixa')).body, cash.body);
        await c.execute("UPDATE consultas SET status='cancelada' WHERE clinica_id=? AND id=?", [a.clinic, a.consultation]);
        assert.deepEqual((await request(a, 'GET', '/caixa')).body, cash.body);
        r = await run(a, 'criar', { ...expense, valor_centavos: '100' });
        const empty = r.body.eventos[0].obrigacao_id;
        assert.equal((await run(a, 'cancelar', { id: empty, versao: 1, motivo: 'Cancelamento' })).status, 200);
        r = await run(a, 'substituir', { id: empty, versao: 2, motivo: 'Substituição',
            substituta: { ...expense, valor_centavos: '200' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        // Falha de auditoria deve desfazer operação, evento e sequência.
        const rollbackProof = await prepare(a, 'criar');
        await c.query("CREATE TRIGGER fin_test_audit_fail BEFORE INSERT ON auditoria FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic failure'");
        try { assert.equal((await run(a, 'criar', expense, rollbackProof)).status, 500); }
        finally { await c.query('DROP TRIGGER fin_test_audit_fail'); }
        assert.equal((await request(a, 'GET', '/operacoes/' + rollbackProof.id)).status, 404);
        assert.equal((await run(a, 'criar', expense, rollbackProof)).status, 200);
        await require('../support/financial-scale-integration').scale({ c, tenant: b, otherTenant: a, request, run, day: today });
        // O escritor de suspensão bloqueia a mesma identidade e invalida a sessão.
        const blocker = await mysql.createConnection({ host: process.env.DB_HOST, user: process.env.DB_USER,
            password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE });
        const suspendedProof = await prepare(a, 'criar');
        try {
            await blocker.beginTransaction();
            await blocker.execute('SELECT id FROM usuarios WHERE id=? FOR UPDATE', [a.user]);
            await blocker.execute('SELECT usuario_id FROM identidades_profissionais WHERE usuario_id=? FOR UPDATE', [a.user]);
            const pending = run(a, 'criar', expense, suspendedProof);
            await new Promise(resolve => setTimeout(resolve, 150));
            await blocker.execute("UPDATE identidades_profissionais SET status_verificacao='suspensa' WHERE usuario_id=?", [a.user]);
            await blocker.execute('UPDATE usuarios SET auth_versao=auth_versao+1 WHERE id=?', [a.user]);
            await blocker.execute('UPDATE clinica_usuarios SET sessao_versao=sessao_versao+1 WHERE usuario_id=?', [a.user]);
            await blocker.commit();
            const denied = await pending;
            assert.ok([401, 403, 409].includes(denied.status), JSON.stringify(denied));
            assert.equal((await c.execute('SELECT id FROM financeiro_operacoes WHERE clinica_id=? AND id=?', [a.clinic, suspendedProof.id]))[0].length, 0);
        } finally { await blocker.rollback().catch(() => {}); await blocker.end(); }
        assert.ok([401, 403].includes((await request(a, 'GET', '/caixa')).status));
        assert.equal((await request(b, 'GET', '/caixa')).body.caixa.saldo_centavos, '-2000');
        // B3: modalidade é auditada atomicamente e herdada pelo estorno.
        const cards = await fixture('104');
        const createdCard = await run(cards, 'criar', expense);
        const cardId = createdCard.body.eventos[0].obrigacao_id;
        const cardBody = { id: cardId, versao: 1, valor_centavos: '2000', meio: 'cartao',
            modalidade_cartao: 'credito', efetivado_em: effective() };
        assert.equal((await run(cards, 'baixar', { ...cardBody, meio: 'pix' })).status, 400);
        const cardPayment = await run(cards, 'baixar', cardBody);
        assert.equal(cardPayment.status, 200, JSON.stringify(cardPayment.body));
        const cardMove = cardPayment.body.eventos[0].movimento_id;
        assert.equal((await run(cards, 'estornar', { id: cardMove, versao: 2, valor_centavos: '500',
            efetivado_em: effective(), confirmacao: true, motivo: 'Devolução sintética' })).status, 200);
        const cardLedger = await request(cards, 'GET', '/movimentos');
        assert.deepEqual(cardLedger.body.movimentos.map(m => m.modalidade_cartao), ['credito','credito']);
        const summary = await request(cards, 'GET', '/resumo?inicio=' + today + '&fim=' + today);
        assert.equal(summary.body.competencia_e_caixa.despesas_pagas, '1500');
        assert.equal(summary.body.competencia_e_caixa.a_pagar, '3500');
        assert.equal(summary.body.saldo_caixa, '-1500');
        const periodLedger = await request(cards, 'GET', '/movimentos?inicio=' + today + '&fim=' + today);
        assert.equal(periodLedger.body.movimentos.length, 2);
        assert.equal((await request(cards, 'GET', '/movimentos?inicio=2026-02-30&fim=2026-03-01')).status, 400);
        assert.ok([401,403].includes((await request(a, 'GET', '/capacidade')).status));
        assert.equal((await request(secretary, 'GET', '/capacidade')).status, 403);
        assert.equal((await request(b, 'GET', '/obrigacoes/' + cardId + '/historico')).status, 404);
        const hist = await request(cards, 'GET', '/obrigacoes/' + cardId + '/historico?limite=2');
        assert.equal(hist.body.eventos.length, 2);
        assert.ok(hist.body.proximo_apos);
        const hist2 = await request(cards, 'GET', '/obrigacoes/' + cardId + '/historico?limite=2&corte=' + hist.body.corte + '&apos=' + encodeURIComponent(hist.body.proximo_apos));
        assert.equal(hist2.body.eventos.length, 1);
        assert.equal((await request(cards, 'GET', '/locais')).status, 200);
        assert.equal((await request(cards, 'GET', '/consultas')).status, 200);
        assert.equal((await request(cards, 'GET', '/resumo?inicio=2026-02-30&fim=2026-03-01')).status, 400);
        const sessionFixture = await fixture('103');
        const bcrypt = require('bcryptjs');
        await c.execute('UPDATE usuarios SET senha_hash=?,auth_versao=3 WHERE id=?',
            [await bcrypt.hash('senha-sintetica-123', 10), sessionFixture.user]);
        const api = 'http://127.0.0.1:' + server.address().port + '/api';
        async function authCall(route, body, token) {
            const response = await fetch(api + route, { method: 'POST', headers: {
                'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {})
            }, body: JSON.stringify(body) });
            return { status: response.status, body: await response.json() };
        }
        const login = await authCall('/auth/login', { email: '103@example.test', senha: 'senha-sintetica-123' });
        assert.equal(login.status, 200);
        const selected = await authCall('/auth/select-clinic', { clinica_id: sessionFixture.clinic }, login.body.token);
        assert.equal(selected.status, 200, JSON.stringify(selected.body));
        const decoded = require('jsonwebtoken').decode(selected.body.token);
        assert.equal(decoded.auth_version, 3);
        const finance = await fetch(api + '/financeiro/v1/caixa', { headers: { Authorization: 'Bearer ' + selected.body.token } });
        assert.equal(finance.status, 200);
        await c.execute('UPDATE usuarios SET auth_versao=auth_versao+1 WHERE id=?', [sessionFixture.user]);
        assert.equal((await authCall('/auth/select-clinic', { clinica_id: sessionFixture.clinic }, login.body.token)).status, 401);
        const revoked = await fetch(api + '/financeiro/v1/caixa', { headers: { Authorization: 'Bearer ' + selected.body.token } });
        assert.equal(revoked.status, 401);
    } finally {
        if (server) await new Promise(resolve => server.close(resolve));
        if (pool) await pool.end();
        await c.end();
    }
});
