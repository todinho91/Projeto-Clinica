const assert = require('node:assert/strict');
const { promises: fs } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const core = require('../../../js/vitalis-client');

const root = path.join(__dirname, '..', '..', '..');

test('interface de disponibilidade mantém tenant autenticado e campos acessíveis', async () => {
    const [page, main] = await Promise.all([
        fs.readFile(path.join(root, 'disponibilidade.html'), 'utf8'),
        fs.readFile(path.join(root, 'js', 'main.js'), 'utf8')
    ]);
    assert.equal(core.roleCanAccessPage('administrador', 'disponibilidade.html'), true);
    assert.equal(core.roleCanAccessPage('secretaria', 'disponibilidade.html'), true);
    assert.equal(core.roleCanAccessPage('profissional', 'disponibilidade.html'), true);
    assert.equal(core.roleCanAccessPage('paciente', 'disponibilidade.html'), false);
    assert.match(page, /id="disponibilidade-conteudo" hidden/);
    assert.match(page, /id="disponibilidade-profissional"/);
    assert.match(page, /type="datetime-local"/);
    assert.match(page, /id="disponibilidade-timezone"/);
    assert.match(main, /requireClinicSession\('disponibilidade\.html'\)/);
    assert.match(main, /apiRequest\(`\/disponibilidade\/profissionais\/\$\{professionalId\}/);
    assert.doesNotMatch(main, /disponibilidade[\s\S]{0,500}clinica_id/);
});

test('layout de disponibilidade cobre desktop, 390 e 360 px sem rolagem horizontal', async () => {
    const css = await fs.readFile(path.join(root, 'css', 'dashboard.css'), 'utf8');
    assert.match(css, /\.vitalis-availability-grid/);
    assert.match(css, /\.vitalis-availability-interval/);
    assert.match(css, /@media \(max-width: 767\.98px\)[\s\S]*\.vitalis-availability-interval/);
    assert.match(css, /@media \(max-width: 389\.98px\)[\s\S]*\.vitalis-availability-page/);
    assert.match(css, /grid-template-columns: minmax\(0, 1fr\)/);
});

test('controle de carregamento descarta resposta antiga e bloqueia seleção divergente', () => {
    const gate = core.createLatestRequestGate();
    const first = gate.begin(10);
    const second = gate.begin(20);
    assert.equal(gate.isCurrent(first, 10), false);
    assert.equal(gate.isCurrent(second, 20), true);
    assert.equal(gate.isCurrent(second, 10), false);
    gate.invalidate();
    assert.equal(gate.isCurrent(second, 20), false);
    assert.equal(core.matchingSelectionId(20, '20'), 20);
    assert.equal(core.matchingSelectionId(20, '10'), null);
    assert.equal(core.matchingSelectionId(null, '20'), null);
});

test('formulário de bloqueio é capturado antes dos awaits e reiniciado pela referência estável', async () => {
    const main = await fs.readFile(path.join(root, 'js', 'main.js'), 'utf8');
    const setup = main.slice(
        main.indexOf('async function setupAvailabilityPage()'),
        main.indexOf('async function setupEquipePage()')
    );
    assert.ok(setup.indexOf("const blockForm = document.getElementById('bloqueio-form')")
        < setup.indexOf("apiRequest('/disponibilidade/contexto')"));
    assert.match(setup, /blockForm\.addEventListener\('submit'/);
    assert.match(setup, /blockForm\.reset\(\)/);
    assert.doesNotMatch(setup, /event\.currentTarget\.reset\(\)/);
    assert.match(setup, /loadGate\.isCurrent\(ticket, `\$\{professionalSelect\.value\}:\$\{locationSelect\?\.value \|\| ''\}`\)/);
    assert.match(setup, /setProtectedControlsDisabled\(true\)/);
});


test('agenda multilocal exige seleção explícita, filtra por local e envia a reserva', async () => {
    const main = await fs.readFile(path.join(root, 'js', 'main.js'), 'utf8');
    const setup = main.slice(main.indexOf('async function setupAppointmentsPage()'), main.indexOf('async function setupPatientsPage()'));
    assert.match(setup, /appointmentLocalWrap\.hidden = false; appointmentLocal\.required = true/);
    assert.match(setup, /params\.set\('consultorio_local_id', appointmentLocal\.value\)/);
    assert.match(setup, /consultorio_local_id: Number\(appointmentLocal\.value\)/);
    assert.match(setup, /params\.set\('consultorio_local_id', filterLocal\.value\)/);
    assert.match(setup, /item\.local_nome \|\| 'Local não informado'/);
});

test('calendário oferece local, modos dia semana mês e lista sem inserir conteúdo por HTML', async () => {
    const main = await fs.readFile(path.join(root, 'js', 'main.js'), 'utf8');
    const html = await fs.readFile(path.join(root, 'calendario.html'), 'utf8');
    const setup = main.slice(main.indexOf('async function setupCalendarPage()'), main.indexOf('async function setupAppointmentsPage()'));
    assert.match(html, /data-calendar-view="list"/);
    assert.match(setup, /locationFilter\?\.value\) params\.set\('consultorio_local_id'/);
    assert.match(setup, /view === 'list'/);
    assert.match(setup, /local\.textContent = item\.local_nome/);
});

test('agenda pessoal carrega todas as páginas, converte fuso, mascara outros contextos e não duplica bloqueios', async () => {
    const own = { id: 1, clinica_id: 41, paciente_nome: 'Paciente autorizado', status: 'agendada',
        inicio_local: '2032-05-10T10:00', fim_local: '2032-05-10T10:30',
        inicio_agenda_local: '2032-05-10T09:00', fim_agenda_local: '2032-05-10T09:30' };
    const external = { ...own, id: 2, clinica_id: 42, paciente_nome: 'SEGREDO_TESTE',
        local_nome: 'LOCAL_TESTE', contexto_nome: 'CLINICA_TESTE', especialidade_nome: 'ESPECIALIDADE_TESTE',
        inicio_agenda_local: '2032-05-10T11:00', fim_agenda_local: '2032-05-10T11:30' };
    const requested = [];
    const result = await core.loadPersonalCalendar(async page => {
        requested.push(page);
        return { timezone: 'America/Sao_Paulo', consultas: page === 1 ? [own] : [external],
            horarios_indisponiveis: [{ inicio_local: '2032-05-10T12:00', fim_local: '2032-05-10T13:00' }],
            paginacao: { pagina: page, proxima_pagina: page === 1 ? 2 : null } };
    }, 41);
    assert.deepEqual(requested, [1, 2]);
    assert.equal(result.items.length, 3);
    assert.equal(result.items[0].inicio_local, '2032-05-10T09:00');
    assert.equal(result.items[1].inicio_local, '2032-05-10T11:00');
    assert.equal(result.items[1].paciente_nome, 'Indisponível');
    assert.doesNotMatch(JSON.stringify(result), /SEGREDO_TESTE|LOCAL_TESTE|CLINICA_TESTE|ESPECIALIDADE_TESTE/);
    assert.equal(result.items.filter(item => item.bloqueio_pessoal).length, 2);
});

test('agenda pessoal não entrega página parcial, repetida ou obsoleta', async () => {
    const appointment = { id: 1, clinica_id: 41, status: 'agendada',
        inicio_agenda_local: '2032-05-10T09:00', fim_agenda_local: '2032-05-10T09:30' };
    const response = page => ({ timezone: 'America/Sao_Paulo', consultas: [appointment],
        horarios_indisponiveis: [], paginacao: { pagina: page, proxima_pagina: page === 1 ? 2 : null } });
    await assert.rejects(core.loadPersonalCalendar(async page => {
        if (page === 2) throw Error('Falha de rede');
        return response(page);
    }, 41), /Falha de rede/);
    await assert.rejects(core.loadPersonalCalendar(async page => response(page), 41), /incompleta/);
    let active = true;
    const obsolete = await core.loadPersonalCalendar(async page => {
        if (page === 2) active = false;
        return response(page);
    }, 41, () => active);
    assert.equal(obsolete, null);
});

test('bloqueio de vários dias aparece em todos os dias afetados, sem invadir o próximo dia à meia-noite', () => {
    const items = [{ id: 'bloqueio-1', bloqueio_pessoal: true,
        inicio_local: '2032-05-09T14:00', fim_local: '2032-05-12T00:00' }];
    const days = core.personalCalendarDays(items, ['2032-05-10', '2032-05-11', '2032-05-12']);
    assert.equal(days.length, 2);
    assert.equal(days[0].inicio_local, '2032-05-10T00:00');
    assert.equal(days[0].fim_local, '2032-05-10T24:00');
    assert.equal(days[1].fim_local, '2032-05-11T24:00');
});
