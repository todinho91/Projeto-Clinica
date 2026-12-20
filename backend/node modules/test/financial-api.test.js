const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../services/financeiro/validation');
const { syntheticEnabled } = require('../services/financeiro/router');

test('valores exatos e limites financeiros', () => {
    assert.equal(V.money('3333') + V.money('6667'), 10000n);
    assert.equal(V.money('10000000'), 10000000n);
    for (const x of [0, 1.1, '0', '-1', '1.5', '01', '10000001', '1e3', null])
        assert.throws(() => V.money(x), { code: 'VALOR_INVALIDO' });
});
test('datas, efetivação e retroatividade limitada', () => {
    assert.throws(() => V.date('2026-02-30'));
    const now = new Date('2030-01-02T12:00:00Z');
    assert.equal(V.effective('2030-01-02T11:00:00Z', 'UTC', now).day, '2030-01-02');
    assert.throws(() => V.effective('2030-01-01T11:00:00Z', 'UTC', now));
    assert.throws(() => V.effective('2030-01-02T13:00:00Z', 'UTC', now));
    assert.throws(() => V.effective('2030-01-02T11:00:00-03:00', 'UTC', now));
});
test('comprovante vinculado a ator, tenant e tipo com chave exclusiva', () => {
    const ctx = { clinic: '1', actor: '2' }, key = 'x'.repeat(32);
    const p = V.prepareProof(ctx, 'criar', key, 1000);
    assert.equal(V.verifyProof(p.comprovante, ctx, 'criar', key).id, p.id);
    for (const [context, type, k] of [[{ ...ctx, clinic: '3' }, 'criar', key],
        [ctx, 'baixar', key], [ctx, 'criar', 'y'.repeat(32)]])
        assert.throws(() => V.verifyProof(p.comprovante, context, type, k));
});
test('API ausente por padrão e fora de teste isolado', () => {
    const env = { NODE_ENV: 'test', FINANCE_SYNTHETIC_API: '1', DB_HOST: '127.0.0.1',
        DB_DATABASE: 'vitalis_finance_b2_test', FINANCE_OPERATION_KEY: 'a'.repeat(32), JWT_SECRET: 'b'.repeat(32) };
    assert.equal(syntheticEnabled(env), true);
    for (const patch of [{ NODE_ENV: 'production' }, { DB_HOST: 'remote' }, { DB_DATABASE: 'vitalis' },
        { FINANCE_OPERATION_KEY: env.JWT_SECRET }, { FINANCE_SYNTHETIC_API: '' }])
        assert.equal(syntheticEnabled({ ...env, ...patch }), false);
});
