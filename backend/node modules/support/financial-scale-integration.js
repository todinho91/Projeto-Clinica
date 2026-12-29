// Fixture sintética exclusiva do schema vazio validado pelo teste MySQL.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');

async function seed(c, tenant, count, day) {
    const [[sequence]] = await c.execute('SELECT CAST(ultimo AS CHAR) AS n FROM financeiro_sequencias WHERE clinica_id=?', [tenant.clinic]);
    let seq = BigInt(sequence?.n ?? '0'), lastId;
    for (let offset = 0; offset < count; offset += 250) {
        const n = Math.min(250, count - offset);
        const ids = Array.from({ length: n }, () => randomUUID());
        await c.beginTransaction();
        try {
            await c.query('INSERT INTO financeiro_operacoes (clinica_id,id,tipo,hash_canonico,ator_vinculo_id) VALUES ?',
                [ids.map(id => [tenant.clinic, id, 'criar', 'a'.repeat(64), tenant.member])]);
            await c.query('INSERT INTO financeiro_origens (clinica_id,operacao_id) VALUES ?',
                [ids.map(id => [tenant.clinic, id])]);
            const [origins] = await c.query('SELECT CAST(id AS CHAR) AS id,operacao_id FROM financeiro_origens WHERE clinica_id=? AND operacao_id IN (?)', [tenant.clinic, ids]);
            const originMap = new Map(origins.map(r => [r.operacao_id, r.id]));
            await c.query('INSERT INTO financeiro_obrigacoes (clinica_id,origem_id,revisao,natureza,valor_centavos,competencia,descricao,operacao_id) VALUES ?',
                [ids.map(id => [tenant.clinic, originMap.get(id), 1, 'receber', '10000', day, 'Carga sintética', id])]);
            const [obligations] = await c.query('SELECT CAST(id AS CHAR) AS id,operacao_id FROM financeiro_obrigacoes WHERE clinica_id=? AND operacao_id IN (?)', [tenant.clinic, ids]);
            const map = new Map(obligations.map(r => [r.operacao_id, r.id]));
            const events = ids.map(id => [tenant.clinic, String(++seq), 1, 'criada', map.get(id), id]);
            await c.query('INSERT INTO financeiro_eventos (clinica_id,sequencia,ordinal,tipo,obrigacao_id,operacao_id) VALUES ?', [events]);
            await c.execute('INSERT INTO financeiro_sequencias (clinica_id,ultimo) VALUES (?,?) ON DUPLICATE KEY UPDATE ultimo=VALUES(ultimo)', [tenant.clinic, String(seq)]);
            await c.commit();
            lastId = map.get(ids[ids.length - 1]);
        } catch (error) { await c.rollback(); throw error; }
    }
    return { sequence: String(seq), lastId };
}

async function scale({ c, tenant, otherTenant, request, run, day }) {
    const start = performance.now(), heapStart = process.memoryUsage().heapUsed;
    // O tenant está isolado e ainda não tem eventos.
    const initial = await seed(c, tenant, 9999, day);
    assert.equal(initial.sequence, '9999');
    const create = { natureza: 'receber', valor_centavos: '10000', competencia: day, descricao: 'Receita de fronteira' };
    let response = await run(tenant, 'criar', create);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.eventos[0].sequencia, '10000');
    const boundary = response.body.eventos[0].obrigacao_id;
    response = await run(tenant, 'substituir', { id: boundary, versao: 1, motivo: 'Fronteira',
        substituta: { ...create, valor_centavos: '12000' } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.eventos.map(e => e.sequencia), ['10001','10001']);
    const successor = response.body.eventos[1].obrigacao_id;
    assert.equal((await request(tenant, 'GET', '/obrigacoes/' + boundary + '?corte=9999')).status, 404);
    assert.equal((await request(tenant, 'GET', '/obrigacoes/' + boundary + '?corte=10000')).body.obrigacao.estado, 'aberta');
    assert.equal((await request(tenant, 'GET', '/obrigacoes/' + boundary + '?corte=10001')).body.obrigacao.estado, 'substituida');
    assert.equal((await request(tenant, 'GET', '/obrigacoes/' + successor + '?corte=10001')).body.obrigacao.valor_centavos, '12000');
    const effective = () => new Date(Date.now() - 100).toISOString();
    response = await run(tenant, 'baixar', { id: successor, versao: 1, valor_centavos: '12000', meio: 'pix', efetivado_em: effective() });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const mid = response.body.eventos[0].movimento_id;
    for (const [version, amount] of [[2,'3000'],[3,'4000'],[4,'5000']]) {
        response = await run(tenant, 'estornar', { id: mid, versao: version, valor_centavos: amount,
            efetivado_em: effective(), confirmacao: true, motivo: 'Devolução sintética' });
        assert.equal(response.status, 200, JSON.stringify(response.body));
    }
    assert.equal((await run(tenant, 'estornar', { id: mid, versao: 5, valor_centavos: '1',
        efetivado_em: effective(), confirmacao: true, motivo: 'Excesso' })).status, 409);
    response = await run(tenant, 'criar', { natureza: 'pagar', valor_centavos: '5000', competencia: day, descricao: 'Despesa de fronteira' });
    const expense = response.body.eventos[0].obrigacao_id;
    response = await run(tenant, 'baixar', { id: expense, versao: 1, valor_centavos: '3000', meio: 'pix', efetivado_em: effective() });
    assert.equal(response.status, 200);
    response = await run(tenant, 'estornar', { id: response.body.eventos[0].movimento_id, versao: 2,
        valor_centavos: '1000', efetivado_em: effective(), confirmacao: true, motivo: 'Devolução' });
    assert.equal(response.status, 200);
    const more = await seed(c, tenant, 2501, day);
    const cash = await request(tenant, 'GET', '/caixa');
    assert.equal(cash.body.caixa.saldo_centavos, '-2000');
    const page1 = await request(tenant, 'GET', '/obrigacoes?corte=10000&limite=3');
    const page2 = await request(tenant, 'GET', '/obrigacoes?corte=10000&limite=3&apos=' + page1.body.proximo_apos);
    assert.equal(page1.body.obrigacoes.length, 3);
    assert.equal(page2.body.obrigacoes.length, 3);
    assert.ok(BigInt(page1.body.obrigacoes[2].id) < BigInt(page2.body.obrigacoes[0].id));
    const m1 = await request(tenant, 'GET', '/movimentos?limite=2');
    const m2 = await request(tenant, 'GET', '/movimentos?limite=2&corte=' + m1.body.corte + '&apos=' + encodeURIComponent(m1.body.proximo_apos));
    assert.equal(m1.body.movimentos.length, 2);
    assert.equal(m2.body.movimentos.length, 2);
    assert.notEqual(m1.body.movimentos[1].id, m2.body.movimentos[0].id);
    assert.equal((await request(tenant, 'GET', '/obrigacoes/' + initial.lastId)).status, 200);
    assert.equal((await request(otherTenant, 'GET', '/obrigacoes/' + initial.lastId)).status, 404);
    assert.equal((await request(otherTenant, 'GET', '/caixa')).body.caixa.saldo_centavos, '4667');
    console.info(JSON.stringify({ scale: 'financial', initialEvents: 9999, finalSequence: more.sequence,
        finalEvents: String(BigInt(more.sequence) + 1n), elapsedMs: Math.round(performance.now() - start), heapDeltaBytes: process.memoryUsage().heapUsed - heapStart }));
}
module.exports = { scale, seed };
