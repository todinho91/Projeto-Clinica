const assert = require('node:assert/strict');
const { promises: fs } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const core = require('../../../js/vitalis-client');

class MemoryStorage {
    constructor() { this.values = new Map(); }
    getItem(key) { return this.values.get(key) ?? null; }
    setItem(key, value) { this.values.set(key, String(value)); }
    removeItem(key) { this.values.delete(key); }
}

test('sessão separa token de identidade do token da clínica e limpa ambos', () => {
    const session = core.createSession(new MemoryStorage());
    session.saveIdentity({
        token: 'identity-fixture',
        usuario: { id: 1, nome: 'Pessoa Demo' },
        clinicas: [{ id: 10, nome: 'Clínica Demo', papel: 'paciente' }]
    });
    session.saveClinic({
        token: 'clinic-fixture',
        clinica: { id: 10, nome: 'Clínica Demo', papel: 'paciente' }
    });

    assert.equal(session.identityToken, 'identity-fixture');
    assert.equal(session.clinicToken, 'clinic-fixture');
    assert.equal(session.activeClinic.id, 10);
    session.clear();
    assert.equal(session.identityToken, null);
    assert.equal(session.clinicToken, null);
});

test('papéis são direcionados somente aos painéis permitidos', () => {
    assert.equal(core.dashboardForRole('administrador'), 'dashboard-secretaria.html');
    assert.equal(core.dashboardForRole('secretaria'), 'dashboard-secretaria.html');
    assert.equal(core.dashboardForRole('profissional'), 'dashboard-medico.html');
    assert.equal(core.dashboardForRole('paciente'), 'dashboard-paciente.html');
    assert.equal(core.roleCanAccessPage('paciente', 'dashboard-medico.html'), false);
    assert.equal(core.roleCanAccessPage('profissional', 'dashboard-medico.html'), true);
    assert.equal(core.roleCanAccessPage('administrador', 'profissionais.html'), true);
    assert.equal(core.roleCanAccessPage('secretaria', 'profissionais.html'), true);
    assert.equal(core.roleCanAccessPage('profissional', 'profissionais.html'), false);
    assert.equal(core.roleCanAccessPage('administrador', 'especialidades.html'), true);
    assert.equal(core.roleCanAccessPage('secretaria', 'especialidades.html'), true);
    assert.equal(core.roleCanAccessPage('paciente', 'especialidades.html'), false);
});

test('titular do consultório usa painel próprio sem promover profissionais institucionais', () => {
    const practice = { tipo_contexto: 'consultorio', titular: true, papel: 'profissional' };
    assert.equal(core.dashboardForRole('profissional', practice), 'consultorio.html');
    assert.equal(core.roleCanAccessPage('profissional', 'pacientes.html', practice), true);
    assert.equal(core.roleCanAccessPage('profissional', 'equipe.html', practice), true);
    assert.equal(core.roleCanAccessPage('profissional', 'prontuario-experimental.html', practice), true);
    assert.equal(core.roleCanAccessPage('secretaria', 'prontuario-experimental.html', {
        tipo_contexto: 'consultorio', titular: false, papel: 'secretaria'
    }), false);
    assert.equal(core.roleCanAccessPage('administrador', 'prontuario-experimental.html', {
        tipo_contexto: 'clinica', titular: false, papel: 'administrador'
    }), false);
    assert.equal(core.roleCanAccessPage('profissional', 'pacientes.html', {
        tipo_contexto: 'clinica', titular: false, papel: 'profissional'
    }), false);
});

test('gestão de especialidades mantém menu, acessibilidade e desativação lógica', async () => {
    const root = path.join(__dirname, '..', '..', '..');
    const dashboard = await fs.readFile(path.join(root, 'dashboard-secretaria.html'), 'utf8');
    const professionals = await fs.readFile(path.join(root, 'profissionais.html'), 'utf8');
    const page = await fs.readFile(path.join(root, 'especialidades.html'), 'utf8');
    const main = await fs.readFile(path.join(root, 'js', 'main.js'), 'utf8');

    assert.match(dashboard, /href="especialidades\.html"/);
    assert.match(professionals, /href="especialidades\.html"/);
    assert.match(page, /aria-current="page"/);
    assert.match(page, /for="especialidade-nome"/);
    assert.match(page, /id="especialidades-status"[^>]*aria-live="polite"/);
    assert.match(main, /\/especialidades\/gestao/);
    assert.match(main, /Os vínculos existentes serão preservados/);
    assert.match(main, /Excluir definitivamente/);
    assert.match(main, /\/especialidades\/\$\{specialty\.id\}/);
});

test('agendamento preserva horário civil para conversão no fuso da clínica pelo backend', () => {
    assert.deepEqual(
        core.appointmentPayload('2032-01-01T10:00', 45, '8', '5'),
        {
            profissional_id: 8,
            especialidade_id: 5,
            inicio_local: '2032-01-01T10:00',
            duracao_minutos: 45
        }
    );
    assert.throws(() => core.appointmentPayload('', 45, 8, 5), /inválidos/);
    assert.throws(() => core.appointmentPayload('2032-01-01T10:00', 45, 8, 0), /inválidos/);
});

test('resumo conta somente datas válidas e status compatíveis com cada indicador', () => {
    const summary = core.dashboardSummary(
        [{ id: 1 }, { id: 2 }],
        [
            { inicio_em: '2032-01-01T09:00:00.000Z', status: 'realizada' },
            { inicio_em: '2032-01-01T10:00:00.000Z', status: 'cancelada' },
            { inicio_em: '2032-01-01T16:00:00.000Z', status: 'confirmada' },
            { inicio_em: '2032-01-02T09:00:00.000Z', status: 'agendada' },
            { inicio_em: '2032-01-02T10:00:00.000Z', status: 'nao_compareceu' },
            { inicio_em: 'data-inválida', status: 'agendada' }
        ],
        new Date('2032-01-01T12:00:00.000Z')
    );

    assert.deepEqual(summary, { professionals: 2, today: 2, upcoming: 2 });
});

test('agenda resumida ordena próximos horários e remove dados do paciente', () => {
    const agenda = core.dashboardAgenda([
        { id: 3, inicio_em: '2032-01-02T14:00:00.000Z', fim_em: '2032-01-02T15:00:00.000Z', status: 'confirmada', nome_profissional: 'Profissional B', nome_paciente: 'Não exibir' },
        { id: 1, inicio_em: '2032-01-02T13:00:00.000Z', fim_em: '2032-01-02T14:00:00.000Z', status: 'agendada', nome_profissional: 'Profissional A', paciente_id: 99 },
        { id: 2, inicio_em: '2032-01-02T12:00:00.000Z', fim_em: '2032-01-02T13:00:00.000Z', status: 'realizada', nome_profissional: 'Profissional C' }
    ], new Date('2032-01-02T10:00:00.000Z'));

    assert.deepEqual(agenda.map((item) => item.id), [1, 3]);
    assert.equal('nome_paciente' in agenda[0], false);
    assert.equal('paciente_id' in agenda[0], false);
});

test('frontend usa sessionStorage e inclui o fluxo de seleção de clínica', async () => {
    const root = path.join(__dirname, '..', '..', '..');
    const main = await fs.readFile(path.join(root, 'js', 'main.js'), 'utf8');
    const selection = await fs.readFile(path.join(root, 'select-clinic.html'), 'utf8');
    assert.match(main, /window\.sessionStorage/);
    assert.doesNotMatch(main, /localStorage/);
    assert.match(main, /\/auth\/select-clinic/);
    assert.match(selection, /id="clinica-select"/);
});

test('gestão de profissionais mantém menu, campos acessíveis e operações sem exclusão', async () => {
    const root = path.join(__dirname, '..', '..', '..');
    const dashboard = await fs.readFile(path.join(root, 'dashboard-secretaria.html'), 'utf8');
    const page = await fs.readFile(path.join(root, 'profissionais.html'), 'utf8');
    const main = await fs.readFile(path.join(root, 'js', 'main.js'), 'utf8');

    assert.match(dashboard, /href="profissionais\.html"/);
    assert.match(page, /aria-current="page"/);
    assert.match(page, /for="profissional-nome-completo"/);
    assert.match(page, /for="profissional-email"/);
    assert.match(page, /for="profissional-nome"/);
    assert.match(page, /for="profissional-tipo"/);
    assert.match(page, /id="profissional-status"/);
    assert.match(page, /id="profissionais-status"[^>]*aria-live="polite"/);
    assert.match(main, /\/profissionais\/gestao/);
    assert.match(main, /\/profissionais\/cadastro-completo/);
    assert.doesNotMatch(page, /id="profissional-usuario"/);
    assert.match(main, /method: 'PATCH'/);
    assert.doesNotMatch(main, /method: 'DELETE'[\s\S]{0,120}profissionais/);
});

test('gestão institucional renderiza profissionais ativos e pendentes sem botão de exclusão de especialidade', async () => {
    const vm = require('node:vm');
    const root = path.join(__dirname, '..', '..', '..');
    const main = await fs.readFile(path.join(root, 'js', 'main.js'), 'utf8');
    const start = main.indexOf('async function setupGestaoProfissionaisPage() {');
    const end = main.indexOf('async function setupGestaoEspecialidadesPage() {', start);
    assert.ok(start >= 0 && end > start);
    const scope = main.slice(start, end);
    const renderStart = scope.indexOf('    function renderProfessionals() {');
    const renderEnd = scope.indexOf('    async function loadData() {', renderStart);
    assert.ok(renderStart >= 0 && renderEnd > renderStart);

    function element(tag) {
        return {
            tag, children: [], attributes: {}, textContent: '',
            append(...items) { this.children.push(...items); },
            replaceChildren(...items) { this.children = items; },
            setAttribute(key, value) { this.attributes[key] = value; },
            querySelector() { return this.children[0]; },
            addEventListener() {}
        };
    }
    const table = element('tbody');
    const professionals = [
        { id: 1, nome: 'Profissional A Demo', email: 'a@example.test',
            especialidades: [{ nome: 'Clínica Geral', status: 'ativa' }],
            status: 'ativo', acesso_status: 'ativo' },
        { id: 2, nome: 'Profissional B Demo', email: 'b@example.test',
            especialidades: [], status: 'inativo', acesso_status: 'pendente' }
    ];
    vm.runInNewContext(scope.slice(renderStart, renderEnd) + '\nrenderProfessionals();', {
        document: { createElement: element },
        table, professionals,
        tableCell(value) { const cell = element('td'); cell.textContent = value; return cell; },
        statusBadge(value) { const badge = element('span'); badge.textContent = value; return badge; }
    });

    assert.equal(table.children.length, 2);
    const activeActions = table.children[0].children.at(-1).children;
    const pendingActions = table.children[1].children.at(-1).children;
    assert.deepEqual(activeActions.map(item => item.attributes['aria-label']),
        ['Editar Profissional A Demo', 'Desativar Profissional A Demo']);
    assert.deepEqual(pendingActions.map(item => item.attributes['aria-label']),
        ['Editar Profissional B Demo', 'Ativar Profissional B Demo', 'Gerenciar convite de Profissional B Demo']);
    assert.doesNotMatch(scope, /method: 'DELETE'/);
    const specialties = main.slice(end);
    assert.match(specialties, /Excluir definitivamente/);
    assert.match(specialties, /method: 'DELETE'/);
});
