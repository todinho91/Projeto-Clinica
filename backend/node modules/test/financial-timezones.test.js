const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../services/financeiro/validation');

test('fuso e virada de dia preservam data civil e instante', () => {
    const now = new Date('2026-12-29T02:30:00Z');
    assert.equal(V.localDay(now, 'UTC'), '2026-12-29');
    assert.equal(V.localDay(now, 'America/Sao_Paulo'), '2026-12-28');
    assert.deepEqual(V.effective('2026-12-28T23:25:00-03:00', 'America/Sao_Paulo', now),
        { utc: '2026-12-29 02:25:00.000', day: '2026-12-28' });
    assert.deepEqual(V.effective('2026-12-29T02:25:00Z', 'UTC', now),
        { utc: '2026-12-29 02:25:00.000', day: '2026-12-29' });
    assert.throws(() => V.effective('2026-12-29T02:25:00Z', 'America/Sao_Paulo', now));
    assert.throws(() => V.effective('2026-12-29T02:31:00Z', 'UTC', now), { status: 422 });
    assert.throws(() => V.effective('2026-12-28T23:59:00Z', 'UTC', now), { code: 'RETROATIVIDADE_BLOQUEADA' });
});

test('horário de verão usa offset válido em cada instante', () => {
    const summer = new Date('2026-07-01T18:00:00Z');
    const winter = new Date('2026-12-01T18:00:00Z');
    assert.equal(V.effective('2026-07-01T13:00:00-04:00', 'America/New_York', summer).day, '2026-07-01');
    assert.equal(V.effective('2026-12-01T12:00:00-05:00', 'America/New_York', winter).day, '2026-12-01');
    assert.throws(() => V.effective('2026-07-01T13:00:00-05:00', 'America/New_York', summer));
    const fall = new Date('2026-11-01T08:00:00Z');
    assert.equal(V.effective('2026-11-01T01:30:00-04:00', 'America/New_York', fall).utc, '2026-11-01 05:30:00.000');
    assert.equal(V.effective('2026-11-01T01:30:00-05:00', 'America/New_York', fall).utc, '2026-11-01 06:30:00.000');
});
