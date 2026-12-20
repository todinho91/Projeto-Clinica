const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { runMigrations } = require('../scripts/db/migrator');

const enabled = process.env.FINANCE_SCHEMA_TEST === '1';
const migrationsDir = path.resolve(__dirname, '../../database/migrations');
const quiet = { info() {} };
const operation = '00000000-0000-4000-8000-000000000001';
const hash = 'a'.repeat(64);

test('fundação financeira em MySQL 8 descartável', { skip: !enabled }, async () => {
    // No discovery, cleanup or migration against an existing schema.
    assert.equal(process.env.TEST_DB_HOST, '127.0.0.1');
    assert.equal(process.env.TEST_DB_DATABASE, 'vitalis_finance_b1_ci_test');
    assert.ok(['fresh', 'upgrade', 'partial'].includes(process.env.FINANCE_SCHEMA_MODE));
    const mysql = require('mysql2/promise');
    const options = {
        host: '127.0.0.1', port: Number(process.env.TEST_DB_PORT || 3306),
        user: process.env.TEST_DB_USER, password: process.env.TEST_DB_PASSWORD,
        database: process.env.TEST_DB_DATABASE, multipleStatements: false,
        supportBigNumbers: true, bigNumberStrings: true
    };
    const c = await mysql.createConnection(options);
    let dir;
    const run = (source = migrationsDir) => runMigrations({ connection: c, migrationsDir: source, logger: quiet });
    try {
        const [[identity]] = await c.query('SELECT DATABASE() AS db, VERSION() AS version, @@port AS port');
        assert.equal(identity.db, options.database);
        assert.match(identity.version, /^8\./);
        assert.equal(Number(identity.port), options.port);
        const [[tables]] = await c.query('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()');
        assert.equal(Number(tables.n), 0, 'o schema precisa estar vazio');
        const mode = process.env.FINANCE_SCHEMA_MODE;
        let fixture;
        if (mode !== 'fresh') {
            dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vitalis-fin-migrations-'));
            for (const name of await fs.readdir(migrationsDir)) {
                if (/^\d{3}_.*\.sql$/.test(name) && name < '021') {
                    await fs.copyFile(path.join(migrationsDir, name), path.join(dir, name));
                }
            }
            await run(dir);
            const insert = async (sql, params = []) => (await c.execute(sql, params))[0].insertId;
            const clinic = await insert("INSERT INTO clinicas (nome,slug) VALUES ('Clínica sintética','fin-sintetica')");
            const user = await insert("INSERT INTO usuarios (nome,email,senha_hash) VALUES ('Titular sintético','fin@example.test','synthetic-only')");
            const membership = await insert("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel) VALUES (?,?,'profissional')", [clinic,user]);
            const professional = await insert("INSERT INTO profissionais (clinica_id,usuario_id,nome_exibicao) VALUES (?,?,'Profissional sintético')", [clinic,user]);
            const patient = await insert("INSERT INTO pacientes (clinica_id,nome) VALUES (?,'Paciente sintético')", [clinic]);
            const consultation = await insert("INSERT INTO consultas (clinica_id,paciente_id,profissional_id,inicio_em,fim_em,criado_por_usuario_id) VALUES (?,?,?,'2030-01-01 12:00:00','2030-01-01 13:00:00',?)", [clinic,patient,professional,user]);
            fixture = { clinic,user,membership,professional,patient,consultation };
            if (mode === 'partial') {
                await c.query('CREATE TABLE financeiro_sequencias (clinica_id BIGINT UNSIGNED PRIMARY KEY) ENGINE=InnoDB');
                await assert.rejects(run(), /MIGRATION_021_PARTIAL/);
                const [[ledger]] = await c.query("SELECT COUNT(*) n FROM schema_migrations WHERE version LIKE '021%'");
                const [[remaining]] = await c.query("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='financeiro_operacoes'");
                assert.equal(Number(ledger.n), 0);
                assert.equal(Number(remaining.n), 0);
                return;
            }
        }
        const result = await run();
        assert.ok(result.applied.includes('021_financial_foundation.sql'));
        const again = await run();
        assert.equal(again.applied.length, 0);
        if (!fixture) {
            const insert = async (sql, params = []) => (await c.execute(sql, params))[0].insertId;
            const clinic = await insert("INSERT INTO clinicas (nome,slug) VALUES ('Clínica sintética','fin-sintetica')");
            const user = await insert("INSERT INTO usuarios (nome,email,senha_hash) VALUES ('Titular sintético','fin@example.test','synthetic-only')");
            const membership = await insert("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel) VALUES (?,?,'profissional')", [clinic,user]);
            const professional = await insert("INSERT INTO profissionais (clinica_id,usuario_id,nome_exibicao) VALUES (?,?,'Profissional sintético')", [clinic,user]);
            const patient = await insert("INSERT INTO pacientes (clinica_id,nome) VALUES (?,'Paciente sintético')", [clinic]);
            const consultation = await insert("INSERT INTO consultas (clinica_id,paciente_id,profissional_id,inicio_em,fim_em,criado_por_usuario_id) VALUES (?,?,?,'2030-01-01 12:00:00','2030-01-01 13:00:00',?)", [clinic,patient,professional,user]);
            fixture = { clinic,user,membership,professional,patient,consultation };
        }
        const { clinic, membership, patient, consultation } = fixture;
        const [[preserved]] = await c.query('SELECT p.id FROM pacientes p JOIN consultas q ON q.clinica_id=p.clinica_id AND q.paciente_id=p.id WHERE q.id=? AND p.id=?', [consultation,patient]);
        assert.ok(preserved);
        const other = (await c.execute("INSERT INTO clinicas (nome,slug) VALUES ('Outra sintética','fin-outra')"))[0].insertId;
        const exec = (sql, params) => c.execute(sql, params);
        await exec('INSERT INTO financeiro_operacoes (clinica_id,id,tipo,hash_canonico,ator_vinculo_id) VALUES (?,?,?,?,?)', [clinic,operation,'criar',hash,membership]);
        await assert.rejects(exec('INSERT INTO financeiro_operacoes (clinica_id,id,tipo,hash_canonico,ator_vinculo_id) VALUES (?,?,?,?,?)', [other,operation,'criar',hash,membership]), { code: 'ER_NO_REFERENCED_ROW_2' });
        await assert.rejects(exec('INSERT INTO financeiro_operacoes (clinica_id,id,tipo,hash_canonico,ator_vinculo_id) VALUES (?,?,?,?,?)', [clinic,operation,'criar',hash,membership]), { code: 'ER_DUP_ENTRY' });
        const origin = (await exec('INSERT INTO financeiro_origens (clinica_id,consulta_id,operacao_id) VALUES (?,?,?)', [clinic,consultation,operation]))[0].insertId;
        await assert.rejects(exec('INSERT INTO financeiro_origens (clinica_id,consulta_id,operacao_id) VALUES (?,?,?)', [clinic,consultation,operation]), { code: 'ER_DUP_ENTRY' });
        const obligationSql = 'INSERT INTO financeiro_obrigacoes (clinica_id,origem_id,revisao,natureza,valor_centavos,competencia,descricao,operacao_id) VALUES (?,?,1,?,?,\'2030-01-01\',\'Sintético\',?)';
        await assert.rejects(exec(obligationSql, [clinic,origin,'receber',0,operation]), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
        const obligation = (await exec(obligationSql, [clinic,origin,'receber',12550,operation]))[0].insertId;
        await assert.rejects(exec(obligationSql, [clinic,origin,'receber',12550,operation]), { code: 'ER_DUP_ENTRY' });
        await exec('INSERT INTO financeiro_idempotencia (clinica_id,chave,operacao_id,expira_em) VALUES (?,?,?,?)', [clinic,'retry-key',operation,'2000-01-01 00:00:00']);
        await assert.rejects(exec('INSERT INTO financeiro_operacoes (clinica_id,id,tipo,hash_canonico,ator_vinculo_id) VALUES (?,?,?,?,?)', [clinic,operation,'criar',hash,membership]), { code: 'ER_DUP_ENTRY' });
        const movementSql = "INSERT INTO financeiro_movimentos (clinica_id,obrigacao_id,tipo,direcao,valor_centavos,meio,efetivado_utc,data_local,fuso,operacao_id) VALUES (?,?,'baixa','entrada',100,'pix','2030-01-01 12:00:00','2030-01-01','America/Sao_Paulo',?)";
        const movement = (await exec(movementSql, [clinic,obligation,operation]))[0].insertId;
        await assert.rejects(exec(movementSql, [other,obligation,operation]), { code: 'ER_NO_REFERENCED_ROW_2' });
        await exec('INSERT INTO financeiro_eventos (clinica_id,sequencia,ordinal,tipo,obrigacao_id,movimento_id,operacao_id) VALUES (?,1,1,\'baixa\',?,?,?)', [clinic,obligation,movement,operation]);
        await assert.rejects(exec('UPDATE financeiro_movimentos SET valor_centavos=200 WHERE id=?', [movement]), { code: 'ER_SIGNAL_EXCEPTION' });
        await assert.rejects(exec('DELETE FROM financeiro_eventos WHERE clinica_id=?', [clinic]), { code: 'ER_SIGNAL_EXCEPTION' });
        // Delegações são construídas e seladas; locais não mudam depois do selo.
        const insert = async (sql, params) => (await exec(sql, params))[0].insertId;
        const otherUser = await insert("INSERT INTO usuarios (nome,email,senha_hash) VALUES ('Outra pessoa','other@example.test','synthetic-only')");
        await insert("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel) VALUES (?,?,'profissional')", [other,otherUser]);
        await insert("INSERT INTO consultorios_profissionais (clinica_id,titular_usuario_id) VALUES (?,?)", [other,otherUser]);
        await insert("INSERT INTO consultorios_profissionais (clinica_id,titular_usuario_id) VALUES (?,?)", [clinic,fixture.user]);
        const local = await insert("INSERT INTO consultorio_locais (clinica_id,nome,endereco_linha,cidade,uf) VALUES (?,'Local A','Rua A','Cidade','PR')", [clinic]);
        const otherLocal = await insert("INSERT INTO consultorio_locais (clinica_id,nome,endereco_linha,cidade,uf) VALUES (?,'Local B','Rua B','Cidade','PR')", [other]);
        const secretaryUser = await insert("INSERT INTO usuarios (nome,email,senha_hash) VALUES ('Secretaria','secretary@example.test','synthetic-only')");
        const secretary = await insert("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel) VALUES (?,?,'secretaria')", [clinic,secretaryUser]);
        const grantSql = "INSERT INTO financeiro_delegacoes (clinica_id,vinculo_id,capacidade,escopo,versao,concedida_por_vinculo_id,operacao_id) VALUES (?,?,'ler','locais_selecionados',?,?,?)";
        await assert.rejects(exec(grantSql, [other,secretary,1,membership,operation]), { code: 'ER_NO_REFERENCED_ROW_2' });
        const grant = await insert(grantSql, [clinic,secretary,1,membership,operation]);
        const linkSql = 'INSERT INTO financeiro_delegacao_locais (clinica_id,delegacao_id,local_id) VALUES (?,?,?)';
        const sealSql = 'UPDATE financeiro_delegacoes SET consolidada_em=CURRENT_TIMESTAMP(6) WHERE id=?';
        await assert.rejects(exec(sealSql, [grant]), { code: 'ER_SIGNAL_EXCEPTION' });
        await assert.rejects(exec(linkSql, [clinic,grant,otherLocal]), { code: 'ER_NO_REFERENCED_ROW_2' });
        await assert.rejects(exec(linkSql, [other,grant,otherLocal]), { code: 'ER_SIGNAL_EXCEPTION' });
        await exec(linkSql, [clinic,grant,local]);
        await exec(sealSql, [grant]);
        for (const sql of [
            "UPDATE financeiro_delegacoes SET capacidade='baixar' WHERE id=?",
            "UPDATE financeiro_delegacoes SET escopo='todos_locais' WHERE id=?",
            "UPDATE financeiro_delegacoes SET vinculo_id=1 WHERE id=?",
            'DELETE FROM financeiro_delegacoes WHERE id=?'
        ]) await assert.rejects(exec(sql, [grant]), { code: 'ER_SIGNAL_EXCEPTION' });
        await assert.rejects(exec(linkSql, [clinic,grant,local]), { code: 'ER_SIGNAL_EXCEPTION' });
        await assert.rejects(exec('UPDATE financeiro_delegacao_locais SET local_id=? WHERE delegacao_id=?', [otherLocal,grant]), { code: 'ER_SIGNAL_EXCEPTION' });
        await assert.rejects(exec('DELETE FROM financeiro_delegacao_locais WHERE delegacao_id=?', [grant]), { code: 'ER_SIGNAL_EXCEPTION' });
        await exec('UPDATE financeiro_delegacoes SET revogado_em=CURRENT_TIMESTAMP(6) WHERE id=?', [grant]);
        await assert.rejects(exec('UPDATE financeiro_delegacoes SET revogado_em=NULL WHERE id=?', [grant]), { code: 'ER_SIGNAL_EXCEPTION' });
        const renewed = await insert(grantSql, [clinic,secretary,2,membership,operation]);
        await exec(linkSql, [clinic,renewed,local]);
        await exec(sealSql, [renewed]);
        const [[history]] = await c.query('SELECT COUNT(*) total, SUM(revogado_em IS NOT NULL) revogadas FROM financeiro_delegacoes WHERE clinica_id=? AND vinculo_id=?', [clinic,secretary]);
        assert.equal(Number(history.total), 2);
        assert.equal(Number(history.revogadas), 1);

        // Cada operação manual possui origem própria para testar limites inclusivos.
        const { randomUUID } = require('node:crypto');
        const newOperation = async (conn = c) => {
            const id = randomUUID();
            await conn.execute('INSERT INTO financeiro_operacoes (clinica_id,id,tipo,hash_canonico,ator_vinculo_id) VALUES (?,?,?,?,?)',
                [clinic,id,'teste',hash,membership]);
            return id;
        };
        for (const amount of [-1,0,1,10000000,10000001]) {
            const id = await newOperation();
            const manualOrigin = await insert('INSERT INTO financeiro_origens (clinica_id,operacao_id) VALUES (?,?)', [clinic,id]);
            const result = exec(obligationSql, [clinic,manualOrigin,'receber',amount,id]);
            if (amount >= 1 && amount <= 10000000) await result;
            else await assert.rejects(result, { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
        }

        // O corte toma o mesmo lock do escritor. Nenhuma transação parcial fica visível.
        await exec('INSERT INTO financeiro_sequencias (clinica_id,ultimo) VALUES (?,1)', [clinic]);
        const a = await mysql.createConnection(options);
        const b = await mysql.createConnection(options);
        const eventSql = "INSERT INTO financeiro_eventos (clinica_id,sequencia,ordinal,tipo,obrigacao_id,operacao_id) VALUES (?,?,1,'cancelada',?,?)";
        try {
            const [[aid]] = await a.query('SELECT CONNECTION_ID() AS id');
            const [[bid]] = await b.query('SELECT CONNECTION_ID() AS id');
            assert.notEqual(aid.id, bid.id);
            await a.beginTransaction(); await b.beginTransaction();
            await a.query('SELECT ultimo FROM financeiro_sequencias WHERE clinica_id=? FOR UPDATE', [clinic]);
            await a.query('UPDATE financeiro_sequencias SET ultimo=2 WHERE clinica_id=?', [clinic]);
            const committedOp = await newOperation(a);
            await a.execute(eventSql, [clinic,2,obligation,committedOp]);
            const [[before]] = await c.query('SELECT ultimo FROM financeiro_sequencias WHERE clinica_id=?', [clinic]);
            assert.equal(Number(before.ultimo), 1);
            const waiting = b.query('SELECT ultimo FROM financeiro_sequencias WHERE clinica_id=? FOR UPDATE', [clinic]);
            let blocked = false;
            for (let i = 0; i < 100; i++) {
                const [[wait]] = await c.query(
                    'SELECT COUNT(*) n FROM performance_schema.data_lock_waits w JOIN performance_schema.threads t ON t.THREAD_ID=w.REQUESTING_THREAD_ID WHERE t.PROCESSLIST_ID=?',
                    [bid.id]
                );
                if (Number(wait.n) > 0) { blocked = true; break; }
                await new Promise(resolve => setTimeout(resolve, 20));
            }
            await a.commit();
            const [[cut]] = await waiting;
            assert.ok(blocked, 'a captura do corte deve aguardar o escritor');
            assert.equal(Number(cut.ultimo), 2);
            const [[visible]] = await b.query('SELECT COUNT(*) n FROM financeiro_eventos WHERE clinica_id=? AND sequencia=2', [clinic]);
            assert.equal(Number(visible.n), 1);
            await b.commit();

            await a.beginTransaction();
            await a.query('SELECT ultimo FROM financeiro_sequencias WHERE clinica_id=? FOR UPDATE', [clinic]);
            await a.query('UPDATE financeiro_sequencias SET ultimo=3 WHERE clinica_id=?', [clinic]);
            const rolledBackOp = await newOperation(a);
            await a.execute(eventSql, [clinic,3,obligation,rolledBackOp]);
            await a.rollback();
            const [[state]] = await c.query(
                'SELECT ultimo, (SELECT COUNT(*) FROM financeiro_eventos WHERE clinica_id=? AND sequencia=3) eventos, (SELECT COUNT(*) FROM financeiro_operacoes WHERE clinica_id=? AND id=?) operacoes FROM financeiro_sequencias WHERE clinica_id=?',
                [clinic,clinic,rolledBackOp,clinic]
            );
            assert.deepEqual([Number(state.ultimo),Number(state.eventos),Number(state.operacoes)], [2,0,0]);
        } finally {
            await a.rollback(); await b.rollback(); await a.end(); await b.end();
        }
    } finally {
        await c.end();
        if (dir) await fs.rm(dir, { recursive: true, force: true });
    }
});
