const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');

test('consolidação financeira R2 em MySQL 8 descartável', {
    skip: process.env.FINANCE_R2_TEST !== '1', timeout: 1800000
}, async () => {
    assert.equal(process.env.TEST_DB_HOST, '127.0.0.1');
    assert.equal(process.env.TEST_DB_DATABASE, 'vitalis_finance_b2_test');
    assert.equal(Number(process.env.TEST_DB_PORT || 3306), 3306);
    const mysql = require('mysql2/promise');
    const { runMigrations } = require('../scripts/db/migrator');
    const service = require('../services/financeiro/service');
    const V = require('../services/financeiro/validation');
    const { seed } = require('../support/financial-scale-integration');
    const config = { host: '127.0.0.1', port: 3306, user: process.env.TEST_DB_USER,
        password: process.env.TEST_DB_PASSWORD, database: process.env.TEST_DB_DATABASE, timezone: 'Z' };
    const c = await mysql.createConnection(config);
    const pool = mysql.createPool({ ...config, connectionLimit: 12 });
    const signingKey = randomBytes(32).toString('hex');
    const durations = [], locks = [];
    let peakHeap = 0, peakRss = 0;
    const sample = () => {
        const m = process.memoryUsage();
        peakHeap = Math.max(peakHeap, m.heapUsed);
        peakRss = Math.max(peakRss, m.rss);
    };
    const timer = setInterval(sample, 100);
    const started = performance.now();
    // Mede a transação inteira e a latência das consultas com FOR UPDATE.
    // O tempo inclui execução e transporte, sem atribuir toda a latência a espera por lock.
    const measured = {
        async getConnection() {
            const raw = await pool.getConnection();
            let begin;
            return {
                query: (...args) => raw.query(...args),
                async execute(sql, args) {
                    const start = performance.now();
                    try { return await raw.execute(sql, args); }
                    finally { if (/FOR UPDATE/i.test(sql)) locks.push(performance.now() - start); }
                },
                async beginTransaction() { await raw.beginTransaction(); begin = performance.now(); },
                async commit() { await raw.commit(); if (begin) durations.push(performance.now() - begin); begin = null; },
                async rollback() { await raw.rollback(); if (begin) durations.push(performance.now() - begin); begin = null; },
                release: () => raw.release()
            };
        }
    };
    try {
        const [[info]] = await c.query('SELECT DATABASE() AS db, VERSION() AS version, @@port AS port');
        assert.equal(info.db, config.database);
        assert.match(info.version, /^8\./);
        assert.equal(Number(info.port), 3306);
        const [[empty]] = await c.query('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()');
        assert.equal(Number(empty.n), 0);
        await runMigrations({ connection: c, migrationsDir: path.resolve(__dirname, '../../database/migrations'), logger: { info() {} } });
        const insert = async (sql, args = []) => (await c.execute(sql, args))[0].insertId;
        async function fixture(suffix, zone = 'UTC') {
            const clinic = await insert('INSERT INTO clinicas (nome,slug,timezone) VALUES (?,?,?)',
                ['Clínica sintética ' + suffix, 'r2-' + suffix, zone]);
            const user = await insert('INSERT INTO usuarios (nome,email,senha_hash) VALUES (?,?,?)',
                ['Titular sintético', suffix + '@example.test', 'synthetic-only']);
            const member = await insert("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel) VALUES (?,?,'profissional')", [clinic,user]);
            await insert("INSERT INTO identidades_profissionais (usuario_id,tipo_profissional,conselho_tipo,conselho_numero,conselho_uf,status_verificacao) VALUES (?,'Medicina','CRM',?,'PR','verificada')", [user,suffix]);
            await insert("INSERT INTO profissionais (clinica_id,usuario_id,nome_exibicao) VALUES (?,?,'Sintético')", [clinic,user]);
            await insert('INSERT INTO consultorios_profissionais (clinica_id,titular_usuario_id) VALUES (?,?)', [clinic,user]);
            const local = await insert("INSERT INTO consultorio_locais (clinica_id,nome,endereco_linha,cidade,uf) VALUES (?,'Local','Rua sintética','Cidade','PR')", [clinic]);
            const auth = { tokenType: 'clinic', userId: user, clinicId: clinic, membershipVersion: 1, authVersion: 1 };
            return { clinic, user, member, local, auth };
        }
        const a = await fixture('201'), b = await fixture('202'), isolated = await fixture('203');
        const day = new Date().toISOString().slice(0,10);
        const create = { natureza: 'receber', valor_centavos: '10000', competencia: day, descricao: 'Sintético' };
        const now = () => new Date(Date.now() - 100).toISOString();
        async function run(t, type, body, proof = null, key = null) {
            const p = proof || await service.prepare(measured, t.auth, type, signingKey);
            return service.execute(measured, t.auth, type, body, p.comprovante, key || p.id, signingKey);
        }
        async function expectConflict(promise) {
            await assert.rejects(promise, e => e.status === 409);
        }
        const initial = performance.now();
        await seed(c, a, 24998, day);
        const made = await run(a, 'criar', create);
        const oid = made.eventos[0].obrigacao_id;
        const paid = await run(a, 'baixar', { id: oid, versao: 1, valor_centavos: '498', meio: 'pix', efetivado_em: now() });
        const mid = paid.eventos[0].movimento_id;
        // 497 estornos reais sintéticos de um centavo, vinculados à mesma baixa.
        let seq = 25000n;
        for (let offset = 0; offset < 497; offset += 200) {
            const n = Math.min(200, 497 - offset), ops = Array.from({ length: n }, () => randomUUID());
            await c.beginTransaction();
            try {
                await c.query('INSERT INTO financeiro_operacoes (clinica_id,id,tipo,hash_canonico,ator_vinculo_id) VALUES ?',
                    [ops.map(id => [a.clinic,id,'estornar','a'.repeat(64),a.member])]);
                await c.query('INSERT INTO financeiro_movimentos (clinica_id,obrigacao_id,tipo,direcao,valor_centavos,meio,efetivado_utc,data_local,fuso,original_id,operacao_id) VALUES ?',
                    [ops.map(id => [a.clinic,oid,'estorno','saida',1,'pix',now().replace('T',' ').replace('Z',''),day,'UTC',mid,id])]);
                const [moves] = await c.query('SELECT CAST(id AS CHAR) id,operacao_id FROM financeiro_movimentos WHERE clinica_id=? AND operacao_id IN (?)', [a.clinic,ops]);
                const map = new Map(moves.map(m => [m.operacao_id,m.id]));
                await c.query('INSERT INTO financeiro_eventos (clinica_id,sequencia,ordinal,tipo,obrigacao_id,movimento_id,operacao_id) VALUES ?',
                    [ops.map(id => [a.clinic,String(++seq),1,'estorno',oid,map.get(id),id])]);
                await c.execute('UPDATE financeiro_sequencias SET ultimo=? WHERE clinica_id=?', [String(seq),a.clinic]);
                await c.commit();
            } catch (e) { await c.rollback(); throw e; }
        }
        await run(a, 'estornar', { id: mid, versao: 499, valor_centavos: '1', efetivado_em: now(), confirmacao: true, motivo: 'Último centavo' });
        await run(a, 'retificar', { id: oid, versao: 500, local_id: String(a.local), motivo: 'Local sintético' });
        const replacement = await run(a, 'substituir', { id: oid, versao: 501, motivo: 'Substituição',
            substituta: { ...create, valor_centavos: '12000' } });
        assert.deepEqual(replacement.eventos.map(e => e.sequencia), ['25500','25500']);
        // A primeira ocorrência da substituição fecha a página 51 e a segunda abre a 52.
        let eventCount = 0, edge = [];
        for await (const e of service.eventPages(c, a.clinic, '25500')) {
            eventCount++;
            if (eventCount === 25500 || eventCount === 25501) edge.push([e.seq, e.ordinal, e.tipo]);
        }
        assert.equal(eventCount, 25501);
        assert.deepEqual(edge, [['25500', 1, 'substituida'], ['25500', 2, 'criada']]);
        const successor = replacement.eventos[1].obrigacao_id;
        assert.equal((await service.read(measured, a.auth, { id: oid, cut: '25499' })).obrigacao.estado, 'aberta');
        assert.equal((await service.read(measured, a.auth, { id: oid, cut: '25500' })).obrigacao.estado, 'substituida');
        assert.equal((await service.read(measured, a.auth, { id: successor, cut: '25500' })).obrigacao.valor_centavos, '12000');
        // Um estorno a mais deve ser recusado, mesmo após atravessar a página de 500.
        await expectConflict(run(a, 'estornar', { id: mid, versao: 502, valor_centavos: '1', efetivado_em: now(), confirmacao: true, motivo: 'Excesso' }));
        await seed(c, b, 50000, day);
        const scaleMs = performance.now() - initial;
        // Mede o endpoint de resumo sob o mesmo protocolo transacional da API.
        const summaries=[];
        for (const [tenant,cut,expected] of [[a,'25500',String(24998n*10000n+12000n)],[b,'50000','500000000']]) {
            sample();
            const before=process.memoryUsage(), start=performance.now(), d=durations.length, l=locks.length;
            const result=await service.summary(measured,tenant.auth,{inicio:day,fim:day,cut});
            sample();
            assert.equal(result.competencia_e_caixa.receitas_previstas,expected);
            assert.equal(result.saldo_caixa,'0');
            summaries.push({cut,ms:Math.round(performance.now()-start),heapBefore:before.heapUsed,
                heapAfter:process.memoryUsage().heapUsed,rss:process.memoryUsage().rss,
                transactionMs:durations.slice(d).map(Math.round),lockingQueryMs:locks.slice(l).map(Math.round)});
        }
        const concurrentStart=performance.now();
        const [snapshot,write]=await Promise.all([
            service.summary(measured,a.auth,{inicio:day,fim:day,cut:'25500'}),run(a,'criar',create)
        ]);
        assert.equal(snapshot.corte,'25500');assert.ok(write.id);
        console.info(JSON.stringify({suite:'resumo-b3-r1',summaries,concurrentMs:Math.round(performance.now()-concurrentStart)}));

        async function paginate(t, cut, expected, options = {}) {
            let after = '0', count = 0, previous = 0n;
            for (;;) {
                const page = await service.listObligations(measured, t.auth, { cut, after, limit: 200, ...options });
                for (const o of page.obrigacoes) {
                    assert.ok(BigInt(o.id) > previous);
                    previous = BigInt(o.id); count++;
                }
                if (!page.proximo_apos) break;
                assert.notEqual(page.proximo_apos, after);
                after = page.proximo_apos;
            }
            assert.equal(count, expected);
        }
        await paginate(a, '25000', 24999);
        await paginate(b, '50000', 50000);
        await paginate(a, '25500', 1, { estado: 'substituida' });
        await paginate(b, '50000', 0, { natureza: 'pagar' });
        let cursor = null, count = 0, last = null;
        do {
            const page = await service.ledger(measured, a.auth, { cut: '25500', after: cursor ? cursor.split(':').map((x,i) => i ? Number(x) : x) : ['0',0], limit: 137 });
            for (const m of page.movimentos) { assert.notEqual(m.id, last); last = m.id; count++; }
            cursor = page.proximo_apos;
        } while (cursor);
        assert.equal(count, 499);
        assert.equal((await service.ledger(measured, a.auth, { cash: true, cut: '25500' })).caixa.saldo_centavos, '0');
        await assert.rejects(service.read(measured, b.auth, { id: oid }), e => e.status === 404);
        await assert.rejects(service.read(measured, a.auth, { id: successor, cut: '25499' }), e => e.status === 404);
        // Concorrência de recebimentos e pagamentos na mesma versão.
        for (const nature of ['receber','pagar']) {
            const x = await run(isolated, 'criar', { ...create, natureza: nature });
            const id = x.eventos[0].obrigacao_id;
            const body = { id, versao: 1, valor_centavos: '7000', meio: 'pix', efetivado_em: now() };
            const outcomes = await Promise.allSettled([run(isolated,'baixar',body),run(isolated,'baixar',body)]);
            assert.equal(outcomes.filter(x => x.status === 'fulfilled').length, 1);
            assert.equal(outcomes.find(x => x.status === 'rejected').reason.status, 409);
            await expectConflict(run(isolated, 'baixar', { ...body, versao: 2, valor_centavos: '3001' }));
            const movement = outcomes.find(x => x.status === 'fulfilled').value.eventos[0].movimento_id;
            const refund = { id: movement, versao: 2, valor_centavos: '5000', efetivado_em: now(), confirmacao: true, motivo: 'Concorrência' };
            const refunds = await Promise.allSettled([run(isolated,'estornar',refund),run(isolated,'estornar',refund)]);
            assert.equal(refunds.filter(x => x.status === 'fulfilled').length, 1);
            assert.equal(refunds.find(x => x.status === 'rejected').reason.status, 409);
        }
        const proof = await service.prepare(measured, isolated.auth, 'criar', signingKey);
        const first = await run(isolated, 'criar', create, proof);
        assert.equal((await run(isolated, 'criar', create, proof)).id, first.id);
        await assert.rejects(run(isolated, 'criar', { ...create, valor_centavos: '9999' }, proof), e => e.status === 409);
        await assert.rejects(run(isolated, 'criar', create, { ...proof, comprovante: proof.comprovante + 'x' }), e => e.status === 403);
        const failed = await service.prepare(measured, isolated.auth, 'criar', signingKey);
        await c.query("CREATE TRIGGER fin_r2_audit_fail BEFORE INSERT ON auditoria FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic rollback'");
        try { await assert.rejects(run(isolated, 'criar', create, failed)); }
        finally { await c.query('DROP TRIGGER fin_r2_audit_fail'); }
        const [[absent]] = await c.execute('SELECT COUNT(*) n FROM financeiro_operacoes WHERE clinica_id=? AND id=?', [isolated.clinic,failed.id]);
        assert.equal(Number(absent.n), 0);
        await run(isolated, 'criar', create, failed);
        // Recuperação após perda de resposta e troca de sessão, com confirmação idempotente.
        const sessionAuth={...isolated.auth,sessionId:'a'.repeat(64)};
        const nextSession={...sessionAuth,sessionId:'b'.repeat(64)};
        const durableId=randomUUID();
        await service.prepareDurable(measured,sessionAuth,'criar',create,signingKey,durableId);
        await assert.rejects(service.recoveryStatus(measured,{...a.auth,sessionId:'a'.repeat(64)},durableId,signingKey),e=>e.status===404);
        await assert.rejects(service.resume(measured,nextSession,durableId,signingKey),e=>e.status===409);
        // Uma segunda aba e os contratos legados não podem contornar a tentativa.
        await assert.rejects(service.prepareDurable(measured,sessionAuth,'criar',create,signingKey,randomUUID()),e=>e.code==='RECUPERACAO_PENDENTE');
        const legacy=await service.prepare(measured,sessionAuth,'criar',signingKey);
        await assert.rejects(service.execute(measured,sessionAuth,'criar',create,legacy.comprovante,legacy.id,signingKey),e=>e.code==='RECUPERACAO_PENDENTE');
        const firstDurable=await service.resume(measured,sessionAuth,durableId,signingKey);
        const repeatDurable=await service.resume(measured,nextSession,durableId,signingKey,true);
        assert.equal(firstDurable.id,repeatDurable.id);
        assert.equal((await service.recoveryStatus(measured,nextSession,durableId,signingKey)).estado,'confirmada');
        assert.ok((await service.recoveryList(measured,nextSession,signingKey)).operacoes.some(x=>x.id===durableId));
        await service.acknowledge(measured,nextSession,durableId,signingKey);
        assert.ok(!(await service.recoveryList(measured,nextSession,signingKey)).operacoes.some(x=>x.id===durableId));
        const closedId=randomUUID();
        await service.prepareDurable(measured,sessionAuth,'criar',create,signingKey,closedId);
        await service.closeRecovery(measured,sessionAuth,closedId,signingKey);
        await assert.rejects(service.resume(measured,sessionAuth,closedId,signingKey),e=>e.status===409);
        // Preparações concorrentes são serializadas pelo mesmo bloqueio.
        const ids=[randomUUID(),randomUUID()];
        const preparations=await Promise.allSettled(ids.map(id=>service.prepareDurable(measured,sessionAuth,'criar',create,signingKey,id)));
        assert.equal(preparations.filter(x=>x.status==='fulfilled').length,1);
        assert.equal(preparations.find(x=>x.status==='rejected').reason.code,'RECUPERACAO_PENDENTE');
        const winning=ids[preparations.findIndex(x=>x.status==='fulfilled')];
        const race=await Promise.allSettled([
            service.resume(measured,sessionAuth,winning,signingKey),
            service.closeRecovery(measured,sessionAuth,winning,signingKey)
        ]);
        const final=await service.recoveryStatus(measured,sessionAuth,winning,signingKey);
        assert.ok(['confirmada','encerrada'].includes(final.estado));
        if(final.estado==='confirmada')await service.acknowledge(measured,sessionAuth,winning,signingKey);
        else assert.equal(race[0].status,'rejected');
        const expiredId=randomUUID();
        await service.prepareDurable(measured,sessionAuth,'criar',create,signingKey,expiredId);
        const realNow=Date.now;
        try {
            Date.now=()=>realNow()+300001;
            await assert.rejects(service.resume(measured,sessionAuth,expiredId,signingKey),e=>e.code==='COMPROVANTE_EXPIRADO');
            await service.recoveryList(measured,sessionAuth,signingKey);
        } finally {Date.now=realNow;}
        assert.equal((await service.recoveryStatus(measured,sessionAuth,expiredId,signingKey)).estado,'encerrada');
        const afterExpiry=randomUUID();
        await service.prepareDurable(measured,sessionAuth,'criar',create,signingKey,afterExpiry);
        await service.closeRecovery(measured,sessionAuth,afterExpiry,signingKey);

        // Datas efetivas reais em fusos distintos, com data civil preservada.
        function zonedStamp(instant, zone) {
            const parts = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', {
                timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
                timeZoneName: 'longOffset'
            }).formatToParts(instant).map(p => [p.type, p.value]));
            const offset = parts.timeZoneName === 'GMT' ? 'Z' : parts.timeZoneName.replace('GMT', '').replace('−', '-');
            return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' +
                parts.minute + ':' + parts.second + offset;
        }
        for (const zone of ['UTC','America/Sao_Paulo','America/New_York']) {
            await c.execute('UPDATE clinicas SET timezone=? WHERE id=?', [zone,isolated.clinic]);
            const instant = new Date(Date.now() - 3000), effective = zonedStamp(instant, zone);
            const localDay = V.localDay(instant, zone);
            const created = await run(isolated, 'criar', { ...create, competencia: localDay });
            const id = created.eventos[0].obrigacao_id;
            await run(isolated, 'baixar', { id, versao: 1, valor_centavos: '1', meio: 'pix', efetivado_em: effective });
            const page = await service.ledger(measured, isolated.auth, { limit: 200 });
            const movement = page.movimentos.find(m => m.obrigacao_id === id);
            assert.equal(movement.data_local, localDay);
            assert.equal(movement.fuso, zone);
            await assert.rejects(run(isolated, 'baixar', { id, versao: 2, valor_centavos: '1', meio: 'pix',
                efetivado_em: zonedStamp(new Date(Date.now() + 60000), zone) }), e => e.status === 422);
            await assert.rejects(run(isolated, 'baixar', { id, versao: 2, valor_centavos: '1', meio: 'pix',
                efetivado_em: zonedStamp(new Date(Date.now() - 172800000), zone) }), e => e.status === 422);
        }
        // Bloqueio do titular de A não deve bloquear B.
        const blocker = await pool.getConnection();
        try {
            await blocker.beginTransaction();
            await blocker.execute('SELECT id FROM usuarios WHERE id=? FOR UPDATE', [a.user]);
            const result = await Promise.race([
                run(b, 'criar', create),
                new Promise((_, reject) => { const timeout = setTimeout(() => reject(Error('Contenção entre tenants')), 15000); timeout.unref(); })
            ]);
            assert.ok(result.id);
        } finally { await blocker.rollback(); blocker.release(); }
        // Leitura bloqueada junto a uma escrita observa corte inteiro, antes ou depois.
        const pair = await Promise.all([service.ledger(measured, isolated.auth, { cash: true }), run(isolated, 'criar', create)]);
        const cut = pair[0].corte;
        assert.deepEqual(await service.ledger(measured, isolated.auth, { cash: true, cut }), pair[0]);
        // Suspensão e revogação usam os mesmos registros bloqueados pelo serviço.
        for (const mode of ['suspensao','sessao']) {
            const pendingProof = await service.prepare(measured, isolated.auth, 'criar', signingKey);
            const writer = await pool.getConnection();
            let pending;
            try {
                await writer.beginTransaction();
                await writer.execute('SELECT id FROM usuarios WHERE id=? FOR UPDATE', [isolated.user]);
                pending = run(isolated, 'criar', create, pendingProof).then(x => ({ x }), e => ({ e }));
                if (mode === 'suspensao') await writer.execute("UPDATE identidades_profissionais SET status_verificacao='suspensa' WHERE usuario_id=?", [isolated.user]);
                await writer.execute('UPDATE usuarios SET auth_versao=auth_versao+1 WHERE id=?', [isolated.user]);
                await writer.execute('UPDATE clinica_usuarios SET sessao_versao=sessao_versao+1 WHERE id=?', [isolated.member]);
                await writer.commit();
            } finally { await writer.rollback().catch(() => {}); writer.release(); }
            const result = await pending;
            assert.ok(result.e && [401,403,409].includes(result.e.status));
            const [[r]] = await c.execute('SELECT COUNT(*) n FROM financeiro_operacoes WHERE clinica_id=? AND id=?', [isolated.clinic,pendingProof.id]);
            assert.equal(Number(r.n), 0);
            if (mode === 'suspensao') {
                await c.execute("UPDATE identidades_profissionais SET status_verificacao='verificada' WHERE usuario_id=?", [isolated.user]);
                isolated.auth.authVersion++; isolated.auth.membershipVersion++;
            }
        }
        sample();
        const percentile = (values, p) => values.slice().sort((x,y) => x-y)[Math.min(values.length-1, Math.floor(values.length*p))] || 0;
        console.info(JSON.stringify({ suite: 'finance-r2', mysql: info.version, historyA: 25501, historyB: 50000,
            scaleMs: Math.round(scaleMs), totalMs: Math.round(performance.now()-started), peakHeap, peakRss,
            transactions: durations.length, transactionP95Ms: Math.round(percentile(durations,.95)),
            transactionMaxMs: Math.round(Math.max(...durations)), lockingQueries: locks.length,
            lockingQueryP95Ms: Math.round(percentile(locks,.95)), lockingQueryMaxMs: Math.round(Math.max(...locks)) }));
    } finally {
        clearInterval(timer);
        await pool.end();
        await c.end();
    }
});
