const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const root = path.resolve(__dirname, '../../..');

const read = file =>
    fs.readFileSync(path.join(root, file), 'utf8');

const main = read('js/main.js');
const clinical = read('js/prontuario-experimental.js');
const html = read('prontuario-experimental.html');
const onboarding = read('vitalis-profissional.html');

test('Identificador automatico valido e exclusivo', () => {
    const start = main.indexOf(
        'function gerarIdentificadorConsultorio('
    );
    const end = main.indexOf(
        'async function setupProfessionalStartPage()',
        start
    );

    assert.ok(start >= 0 && end > start);

    const generate = vm.runInNewContext(
        main.slice(start, end) +
        '\ngerarIdentificadorConsultorio;',
        { crypto: webcrypto }
    );

    const ids = new Set();

    for (let i = 0; i < 100; i++) {
        const id = generate('Consultório São João');
        assert.match(
            id,
            /^consultorio-sao-joao-[a-f0-9]{16}$/
        );
        ids.add(id);
    }

    assert.equal(ids.size, 100);
    assert.ok(generate('A'.repeat(200)).length <= 100);
    assert.match(generate('!!!'), /^consultorio-/);
    assert.doesNotMatch(onboarding, /id="practice-slug"/);
});

test('Dashboard utiliza a rota de gestao de pacientes', () => {
    assert.ok(main.includes(
        '/pacientes/gestao?status=ativo&pagina=1&limite=1'
    ));
});

test('Especialidades possuem exclusao com confirmacao', () => {
    assert.ok(main.includes('Excluir definitivamente'));
    assert.ok(main.includes('/especialidades/${specialty.id}'));
    assert.match(
        main,
        /\/especialidades\/\$\{specialty\.id\}`,\s*\{\s*method: 'DELETE'/
    );
});

test('Adendo recolhido e registro original preservado', () => {
    assert.match(html, /<details id="painel-adendo"/);
    assert.ok(html.includes('Corrigir ou complementar registro'));
    assert.ok(clinical.includes("el('painel-adendo').open=false"));
    assert.ok(html.includes('id="registro-finalizado-bloco"'));
});

test('Primeiro acesso preserva verificacao profissional', () => {
    assert.ok(onboarding.includes('Etapas para começar'));
    assert.ok(onboarding.includes('id="onboarding-verification"'));
    assert.ok(main.includes(
        "practiceForm.hidden = identity.status_verificacao !== 'verificada'"
    ));
});

test('Seletor clinico utiliza horario local', () => {
    assert.ok(clinical.includes('localDate(a.inicio_local)'));
});
