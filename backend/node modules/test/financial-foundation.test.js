const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { splitSqlStatements } = require('../scripts/db/migrator');

const dir = path.resolve(__dirname, '../../database/migrations');
const sql = fs.readFileSync(path.join(dir, '021_financial_foundation.sql'), 'utf8');

test('fundação financeira é aditiva e possui DDL sem exclusão em cascata', () => {
    const statements = splitSqlStatements(sql);
    assert.equal(statements.filter(s => /CREATE TABLE financeiro_/.test(s)).length, 12);
    assert.equal(statements.filter(s => /CREATE TRIGGER trg_fin_/.test(s)).length, 22);
    assert.doesNotMatch(sql, /\b(?:DROP|ALTER|TRUNCATE|CASCADE)\b/i);
    assert.match(sql, /valor_centavos BIGINT NOT NULL/);
    assert.match(sql, /CHECK \(valor_centavos BETWEEN 1 AND 10000000\)/);
    assert.match(sql, /FOREIGN KEY \(clinica_id, obrigacao_id, original_id\)/);
    assert.match(sql, /PRIMARY KEY \(clinica_id, sequencia, ordinal\)/);
});

test('proteções de delegação compostas são enviadas inteiras ao MySQL', () => {
    const triggers = splitSqlStatements(sql).filter(s => /CREATE TRIGGER trg_fin_del_/.test(s));
    assert.equal(triggers.length, 6);
    assert.ok(triggers.some(s => s.includes('DECLARE quantidade') && s.endsWith('END')));
    assert.ok(triggers.every(s => !s.includes('DELIMITER')));
});
