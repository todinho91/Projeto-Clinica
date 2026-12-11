const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { promises: fs, existsSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');
const { createReadStream } = require('node:fs');
const { once } = require('node:events');

let chromium;
try {
    chromium = require(process.env.VITALIS_PLAYWRIGHT_MODULE || 'playwright').chromium;
} catch { /* CI installs the isolated browser dependency. */ }
const root = path.resolve(__dirname, '../../..');
const viewports = [
    { width: 1366, height: 768 }, { width: 1024, height: 768 },
    { width: 768, height: 900 }, { width: 390, height: 844 }, { width: 360, height: 800 }
];

function serve() {
    const server = createServer((req, res) => {
        const requested = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        const file = path.resolve(root, `.${requested}`);
        if (!file.startsWith(`${root}${path.sep}`)) { res.writeHead(403).end(); return; }
        fs.stat(file).then((stat) => {
            if (!stat.isFile()) { res.writeHead(404).end(); return; }
            const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'text/html';
            res.writeHead(200, { 'content-type': `${type}; charset=utf-8` });
            createReadStream(file).pipe(res);
        }).catch(() => res.writeHead(404).end());
    });
    server.listen(0, '127.0.0.1');
    return once(server, 'listening').then(() => ({ server, url: `http://127.0.0.1:${server.address().port}` }));
}

const appointmentFixture = {
    timezone: 'America/Sao_Paulo', especialidades: [{ id: 7, nome: 'Clínica Geral', profissionais: [{ id: 9, nome_exibicao: 'Dra. Sintética' }] }],
    locais: [{ id: 4, nome: 'Unidade Centro', cidade: 'Londrina', uf: 'PR' }, { id: 5, nome: 'Unidade Norte', cidade: 'Cambé', uf: 'PR' }]
};

function syntheticAppointments(scenario) {
    if (!scenario) return null;
    const dayCounts = scenario.kind === 'week' ? [8, 8, 8, 8, 8, 7, 7]
        : scenario.kind === 'month' ? Array.from({ length: 25 }, () => 4)
            : [scenario.total];
    let id = 1000;
    return dayCounts.flatMap((count, dayIndex) => Array.from({ length: count }, (_, index) => {
        const date = scenario.kind === 'month'
            ? `2032-05-${String(dayIndex + 1).padStart(2, '0')}`
            : `2032-05-${String(10 + dayIndex).padStart(2, '0')}`;
        const start = new Date(`${date}T08:00:00Z`);
        start.setUTCMinutes(start.getUTCMinutes() + index * 20);
        const end = new Date(start.getTime() + 15 * 60000);
        const local = value => value.toISOString().slice(0, 16);
        const long = scenario.longNames ? ' — Unidade e paciente sintéticos com nomes extensos'.repeat(3) : '';
        return {
            id: id++, clinica_id: 41, paciente_id: id + 200, paciente_nome: `Paciente Sintético ${id}${long}`,
            profissional_id: 9, profissional_nome: 'Dra. Sintética', especialidade_nome: 'Clínica Geral',
            consultorio_local_id: index % 2 ? 5 : 4,
            local_nome: `${index % 2 ? 'Unidade Norte' : 'Unidade Centro'}${long}`,
            contexto_nome: 'Consultório Sintético', status: 'confirmada', versao: 1,
            inicio_local: local(start), fim_local: local(end),
            inicio_agenda_local: local(start), fim_agenda_local: local(end)
        };
    }));
}

async function installCommon(page, scenario = null) {
    await page.addInitScript(() => {
        sessionStorage.setItem('vitalis.identityToken', 'synthetic-identity-token');
        sessionStorage.setItem('vitalis.clinicToken', 'synthetic-clinic-token');
        sessionStorage.setItem('vitalis.user', JSON.stringify({ nome: 'Médica Sintética' }));
        sessionStorage.setItem('vitalis.clinics', JSON.stringify([{ id: 41, nome: 'Consultório Sintético', papel: 'profissional', tipo_contexto: 'consultorio', titular: true }]));
        sessionStorage.setItem('vitalis.activeClinic', JSON.stringify({ id: 41, nome: 'Consultório Sintético', papel: 'profissional', tipo_contexto: 'consultorio', titular: true }));
    });
    await page.route('http://localhost:3000/api/**', async (route) => {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,PATCH,PUT,OPTIONS', 'access-control-allow-headers': 'Authorization,Content-Type' } });
        const url = new URL(route.request().url());
        const pathname = url.pathname.replace('/api', '');
        let body = {};
        if (pathname === '/consultas/contexto') body = appointmentFixture;
        else if (pathname === '/pacientes/busca') body = [{ id: 21, nome: 'Paciente de Teste', ano_nascimento: 1990 }];
        else if (pathname === '/consultas/horarios') body = { horarios: [{ inicio_local: `${url.searchParams.get('data')}T09:00` }] };
        else if (pathname === '/consultas/gestao') body = { consultas: [], paginacao: { total: 0 } };
        else if (pathname === '/consultas/calendario/contexto') body = {
            timezone: 'America/Sao_Paulo', today: '2032-05-10', role: 'profissional', professional_id: 9,
            profissionais: [{ id: 9, nome_exibicao: 'Dra. Sintética' }], especialidades: [{ id: 7, nome: 'Clínica Geral' }],
            locais: appointmentFixture.locais, agenda_pessoal_disponivel: true
        };
        else if (pathname === '/consultas/calendario') body = { consultas: [] };
        else if (pathname === '/consultas/agenda-pessoal' && scenario) {
            const start = url.searchParams.get('data_inicio');
            const end = url.searchParams.get('data_fim');
            const pageNumber = Number(url.searchParams.get('pagina') || 1);
            const limit = Number(url.searchParams.get('limite') || 50);
            const matches = syntheticAppointments(scenario).filter(item => {
                const date = item.inicio_agenda_local.slice(0, 10);
                return date >= start && date <= end;
            });
            const items = matches.slice((pageNumber - 1) * limit, pageNumber * limit);
            body = {
                timezone: 'America/Sao_Paulo', consultas: items, horarios_indisponiveis: [],
                paginacao: {
                    pagina: pageNumber, limite: limit,
                    proxima_pagina: pageNumber * limit < matches.length ? pageNumber + 1 : null
                }
            };
        }
        else if (pathname === '/consultas/agenda-pessoal') {
            const page = Number(url.searchParams.get('pagina') || 1);
            const item = { id: 31, clinica_id: 41, paciente_id: 21, paciente_nome: 'Paciente de Teste',
                profissional_id: 9, especialidade_nome: 'Clínica Geral', consultorio_local_id: 4,
                local_nome: 'Unidade Centro', contexto_nome: 'Consultório Sintético', status: 'confirmada', versao: 1,
                inicio_local: '2032-05-10T09:00', fim_local: '2032-05-10T09:30',
                inicio_agenda_local: '2032-05-10T09:00', fim_agenda_local: '2032-05-10T09:30' };
            body = {
                timezone: 'America/Sao_Paulo',
                consultas: page === 1 ? Array.from({ length: 50 }, (_, index) => ({
                    ...item, id: item.id + index
                })) : [{ ...item, id: 90, paciente_nome: 'Paciente da segunda página' },
                    { ...item, id: 91, clinica_id: 99, paciente_nome: 'NOME_EXTERNO_PRIVADO',
                        contexto_nome: 'CLINICA_EXTERNA_PRIVADA', especialidade_nome: 'ESPECIALIDADE_EXTERNA_PRIVADA',
                        inicio_local: '2032-05-10T10:00', fim_local: '2032-05-10T10:30',
                        inicio_agenda_local: '2032-05-10T11:00', fim_agenda_local: '2032-05-10T11:30' }],
                horarios_indisponiveis: [{ inicio_local: '2032-05-10T12:00', fim_local: '2032-05-10T13:00', rotulo: 'Indisponível' }],
                paginacao: { pagina: page, limite: 50, proxima_pagina: page === 1 ? 2 : null }
            };
        }
        else if (pathname === '/consultas' && route.request().method() === 'POST') body = { id: 45, message: 'Consulta agendada com sucesso.' };
        else return route.fulfill({ status: 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: `Rota sintética ausente: ${pathname}` }) });
        return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    });
}

test('Playwright agenda multilocal: reserva, agenda pessoal e responsividade', { skip: !chromium || process.env.AGENDA_BROWSER_TEST !== '1' }, async (t) => {
    const { server, url } = await serve();
    let browser;
    t.after(async () => { await browser?.close(); server.close(); });
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
        || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const output = process.env.AGENDA_SCREENSHOT_DIR || path.join(os.tmpdir(), 'vitalis-agenda-screenshots');
    await fs.mkdir(output, { recursive: true });

    const booking = await browser.newPage({ viewport: viewports[0] });
    await installCommon(booking);
    let bookingPayload = null;
    await booking.route('http://localhost:3000/api/consultas', async (route) => {
        bookingPayload = route.request().postDataJSON();
        return route.fulfill({ status: 201, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ id: 45, message: 'Consulta agendada.' }) });
    });
    await booking.goto(`${url}/agenda.html`, { waitUntil: 'domcontentloaded' });
    await booking.locator('#consulta-paciente-busca').fill('Paciente');
    await booking.locator('#consulta-paciente-buscar').click();
    await booking.locator('#consulta-paciente').selectOption('21');
    await booking.locator('#consulta-especialidade').selectOption('7');
    await booking.locator('#consulta-profissional').selectOption('9');
    await booking.locator('#consulta-local').selectOption('5');
    await booking.locator('#consulta-data').fill('2032-05-10');
    await booking.locator('#consulta-horario').selectOption('2032-05-10T09:00');
    await booking.locator('#consulta-form button[type="submit"]').click();
    await booking.waitForFunction(() => document.getElementById('consulta-form-status').textContent.includes('Consulta agendada'));
    assert.equal(bookingPayload.consultorio_local_id, 5);
    await booking.screenshot({ path: path.join(output, 'agenda-desktop-1366.png'), fullPage: true });

    const calendar = await browser.newPage({ viewport: viewports[0] });
    await installCommon(calendar);
    await calendar.goto(`${url}/calendario.html`, { waitUntil: 'domcontentloaded' });
    await calendar.locator('#calendar-personal-toggle').waitFor({ state: 'visible' });
    await calendar.locator('#calendar-personal-toggle').click();
    await calendar.getByText('Paciente de Teste').first().waitFor();
    await calendar.locator('#calendar-grid .vitalis-calendar-more').waitFor();
    assert.equal(await calendar.locator('#calendar-grid .vitalis-calendar-event').count(), 4,
        'a grade semanal limita a quatro consultas por dia');
    assert.equal(await calendar.locator('#calendar-grid .vitalis-calendar-more').textContent(), '+ 49 consultas');
    await calendar.locator('#calendar-grid .vitalis-calendar-more').click();
    await calendar.getByText('Indisponível · 12:00–13:00', { exact: true }).waitFor();
    await calendar.getByText('Paciente da segunda página', { exact: true }).waitFor();
    await calendar.getByText('Indisponível · 11:00–11:30', { exact: true }).waitFor();
    assert.equal(await calendar.locator('#calendar-selection-list [data-consulta-id]').count(), 53,
        'paginação não duplica nem omite consultas e bloqueios');
    assert.doesNotMatch(await calendar.locator('#calendar-selection-list').textContent(), /NOME_EXTERNO_PRIVADO|CLINICA_EXTERNA_PRIVADA|ESPECIALIDADE_EXTERNA_PRIVADA|undefined/);
    await calendar.screenshot({ path: path.join(output, 'agenda-pessoal-desktop-1366.png'), fullPage: true });

    for (const viewport of viewports) {
        await calendar.setViewportSize(viewport);
        await calendar.waitForTimeout(100);
        const widths = await calendar.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
        assert.ok(widths.document <= widths.viewport, `rolagem horizontal em ${viewport.width}px: ${JSON.stringify(widths)}`);
        if (viewport.width === 360) await calendar.screenshot({ path: path.join(output, 'agenda-pessoal-mobile-360.png'), fullPage: true });
    }
});

test('Playwright calendário: densidade diária, 54 semanais, 100 mensais e nomes extensos', { skip: !chromium || process.env.AGENDA_BROWSER_TEST !== '1' }, async (t) => {
    const { server, url } = await serve();
    let browser;
    t.after(async () => { await browser?.close(); server.close(); });
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
        || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const output = process.env.AGENDA_SCREENSHOT_DIR || path.join(os.tmpdir(), 'vitalis-agenda-screenshots');
    await fs.mkdir(output, { recursive: true });

    for (const total of [4, 10, 20]) {
        const page = await browser.newPage({ viewport: viewports[0] });
        await installCommon(page, { kind: 'day', total, longNames: total === 20 });
        await page.goto(`${url}/calendario.html`, { waitUntil: 'domcontentloaded' });
        await page.locator('#calendar-personal-toggle').click();
        await page.waitForFunction(count => document.querySelector('#calendar-status')?.textContent.includes(`${count} compromisso(s)`), total);
        await page.locator('[data-calendar-view="day"]').click();
        await page.waitForFunction(count => document.querySelectorAll('#calendar-grid .vitalis-calendar-event').length === count, total);
        assert.equal(await page.locator('#calendar-grid .vitalis-calendar-more').count(), 0);
        for (const width of [1366, 390, 360]) {
            await page.setViewportSize({ width, height: width === 1366 ? 768 : width === 390 ? 844 : 800 });
            const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
            assert.ok(dimensions.document <= dimensions.viewport + 1, `overflow com ${total} consultas em ${width}px: ${JSON.stringify(dimensions)}`);
        }
        if (total === 20) await page.screenshot({ path: path.join(output, 'agenda-dia-20-mobile-360.png'), fullPage: true });
        await page.close();
    }

    const week = await browser.newPage({ viewport: viewports[0] });
    await installCommon(week, { kind: 'week', total: 54, longNames: true });
    await week.goto(`${url}/calendario.html`, { waitUntil: 'domcontentloaded' });
    await week.locator('#calendar-personal-toggle').click();
    await week.waitForFunction(() => document.querySelector('#calendar-status')?.textContent.includes('54 compromisso(s)'));
    assert.equal(await week.locator('#calendar-grid .vitalis-calendar-event').count(), 28, 'limite semanal de quatro por dia');
    assert.equal(await week.locator('#calendar-grid .vitalis-calendar-more').count(), 7);
    await week.locator('#calendar-grid .vitalis-calendar-more').first().click();
    assert.equal(await week.locator('#calendar-selection-list [data-consulta-id]').count(), 8, 'demais consultas diárias acessíveis');
    await week.locator('[data-calendar-view="list"]').click();
    await week.waitForFunction(() => document.querySelector('#calendar-grid.vitalis-calendar-list .vitalis-calendar-event'));
    assert.equal(await week.locator('#calendar-grid .vitalis-calendar-list-day').count(), 7, 'lista agrupada por data sem repetir cabeçalhos');
    await week.setViewportSize(viewports[4]);
    const weeklyDimensions = await week.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    assert.ok(weeklyDimensions.document <= weeklyDimensions.viewport + 1, `overflow semanal: ${JSON.stringify(weeklyDimensions)}`);
    await week.screenshot({ path: path.join(output, 'agenda-semana-54-mobile-360.png'), fullPage: true });
    await week.close();

    const month = await browser.newPage({ viewport: viewports[0] });
    await installCommon(month, { kind: 'month', total: 100, longNames: true });
    await month.goto(`${url}/calendario.html`, { waitUntil: 'domcontentloaded' });
    await month.locator('#calendar-personal-toggle').click();
    await month.locator('[data-calendar-view="month"]').click();
    await month.waitForFunction(() => document.querySelector('#calendar-status')?.textContent.includes('100 compromisso(s)'));
    assert.equal(await month.locator('#calendar-grid .vitalis-calendar-event').count(), 75, 'limite mensal de três por dia');
    assert.equal(await month.locator('#calendar-grid .vitalis-calendar-more').count(), 25);
    await month.locator('#calendar-grid .vitalis-calendar-more').first().click();
    assert.equal(await month.locator('#calendar-selection-list [data-consulta-id]').count(), 4, 'consultas ocultas na célula mensal acessíveis');
    const dates = await month.locator('#calendar-grid .vitalis-calendar-list-day').count();
    assert.equal(dates, 0, 'grade mensal mantém células, não grupos da lista');
    for (const width of [1366, 1024, 390, 360]) {
        await month.setViewportSize({ width, height: width > 1000 ? 768 : width === 390 ? 844 : 800 });
        const dimensions = await month.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
        assert.ok(dimensions.document <= dimensions.viewport + 1, `overflow mensal com 100 consultas em ${width}px: ${JSON.stringify(dimensions)}`);
    }
    await month.screenshot({ path: path.join(output, 'agenda-mes-100-mobile-360.png'), fullPage: true });
});
