const { test } = require('node:test');
const assert = require('node:assert/strict');
const { professionalIdentity: parse, professionalCapabilities: capabilities } = require('../support/professional-identity');

const psychology = { tipo_profissional: 'Psicologia', conselho_tipo: 'CRP',
    conselho_regional: '08', conselho_numero: '000012', nome_exibicao: 'Pessoa Sintética' };
const medicine = { tipo_profissional: 'Medicina', conselho_tipo: 'CRM',
    conselho_uf: 'PR', conselho_numero: '000034' };

test('identidades estruturadas preservam zeros e distinguem regional e UF', () => {
    assert.equal(parse(psychology).professionCode, 'PSICOLOGIA');
    assert.equal(parse(psychology).councilNumber, '000012');
    assert.equal(parse(psychology).councilState, null);
    assert.equal(parse(medicine).professionCode, 'MEDICINA');
    assert.equal(parse({ ...psychology, conselho_numero: '00012/01' }).councilNumber, '00012/01');
    assert.equal(parse({ ...medicine, tipo_profissional: 'Médico' }).councilType, 'CRM');
});

test('API rejeita combinações incompatíveis e registros inválidos', () => {
    for (const data of [
        { ...psychology, conselho_tipo: 'CRM' }, { ...medicine, conselho_tipo: 'CRP' },
        { ...medicine, conselho_tipo: '' }, { ...medicine, tipo_profissional: 'Outra' },
        { ...psychology, conselho_numero: 'ABC' }, { ...psychology, conselho_regional: '99' },
        { ...psychology, conselho_uf: 'PR' }, { ...medicine, conselho_uf: 'XX' },
        { ...medicine, conselho_regional: '08' }, { ...medicine, conselho_numero: 123 }
    ]) assert.equal(parse(data), null);
});

test('capacidades exigem identidade verificada, titularidade e vínculo; módulos futuros permanecem bloqueados', () => {
    const owner = { professionCode: 'PSICOLOGIA', verification: 'verificada',
        role: 'profissional', owner: true, activeLink: true };
    assert.equal(capabilities(owner).managePractice, true);
    for (const change of [{ verification: 'pendente' }, { verification: 'suspensa' },
        { role: 'secretaria' }, { role: 'administrador' }, { owner: false },
        { activeLink: false }, { professionCode: null }]) {
        assert.equal(capabilities({ ...owner, ...change }).managePractice, false);
    }
    for (const professionCode of ['PSICOLOGIA', 'MEDICINA']) {
        const c = capabilities({ ...owner, professionCode });
        assert.equal(c.psychologyRecords || c.psychologyRestrictedRecords ||
            c.psychologyDocuments || c.medicalRecords || c.medicalDocuments, false);
    }
});
