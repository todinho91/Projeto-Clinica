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

async function installCommon(page, scenario = null, workspace = null) {
    const assets = process.env.VITALIS_BROWSER_ASSETS;
    if (assets) {
        const files = {
            '/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css': ['bootstrap/dist/css/bootstrap.min.css', 'text/css'],
            '/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js': ['bootstrap/dist/js/bootstrap.bundle.min.js', 'text/javascript'],
            '/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css': ['bootstrap-icons/font/bootstrap-icons.min.css', 'text/css'],
            '/npm/bootstrap-icons@1.11.3/font/fonts/bootstrap-icons.woff2': ['bootstrap-icons/font/fonts/bootstrap-icons.woff2', 'font/woff2'],
            '/npm/bootstrap-icons@1.11.3/font/fonts/bootstrap-icons.woff': ['bootstrap-icons/font/fonts/bootstrap-icons.woff', 'font/woff']
        };
        await page.route('https://cdn.jsdelivr.net/npm/**', async route => {
            const file = files[new URL(route.request().url()).pathname];
            if (!file) return route.abort();
            return route.fulfill({ contentType: file[1], headers: { 'access-control-allow-origin': '*' },
                body: await fs.readFile(path.join(assets, file[0])) });
        });
    }
    await page.addInitScript((workspace) => {
        const clinic = workspace || { id: 41, nome: 'Consultório Sintético', papel: 'profissional', tipo_contexto: 'consultorio', titular: true };
        sessionStorage.setItem('vitalis.identityToken', 'synthetic-identity-token');
        sessionStorage.setItem('vitalis.clinicToken', 'synthetic-clinic-token');
        sessionStorage.setItem('vitalis.user', JSON.stringify({ nome: 'Médica Sintética' }));
        sessionStorage.setItem('vitalis.clinics', JSON.stringify([clinic]));
        sessionStorage.setItem('vitalis.activeClinic', JSON.stringify(clinic));
    }, workspace);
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
    assert.equal(await calendar.locator('#calendar-grid .vitalis-calendar-event').count(), 53,
        'a linha do tempo preserva consultas e bloqueios paginados');
    await calendar.locator('[data-calendar-date="2032-05-10"]').click();
    await calendar.locator('#calendar-selection-list').getByText('Indisponível · 12:00–13:00', { exact: true }).waitFor();
    await calendar.locator('#calendar-selection-list').getByText('Paciente da segunda página', { exact: true }).waitFor();
    await calendar.locator('#calendar-selection-list').getByText('Indisponível · 11:00–11:30', { exact: true }).waitFor();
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
    assert.equal(await week.locator('#calendar-grid .vitalis-calendar-event').count(), 54, 'linha do tempo semanal preserva todas as consultas');
    assert.equal(await week.locator('.vitalis-calendar-timeline-date').count(), 7);
    await week.locator('.vitalis-calendar-timeline-date').first().click();
    assert.equal(await week.locator('#calendar-selection-list [data-consulta-id]').count(), 8, 'demais consultas diárias acessíveis');
    await week.locator('#calendar-close-selection').click();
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
    await month.locator('#calendar-close-selection').click();
    const dates = await month.locator('#calendar-grid .vitalis-calendar-list-day').count();
    assert.equal(dates, 0, 'grade mensal mantém células, não grupos da lista');
    for (const width of [1366, 1024, 390, 360]) {
        await month.setViewportSize({ width, height: width > 1000 ? 768 : width === 390 ? 844 : 800 });
        const dimensions = await month.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
        assert.ok(dimensions.document <= dimensions.viewport + 1, `overflow mensal com 100 consultas em ${width}px: ${JSON.stringify(dimensions)}`);
    }
    await month.screenshot({ path: path.join(output, 'agenda-mes-100-mobile-360.png'), fullPage: true });
});

test('Playwright calendário premium: detalhes, fusos e painel responsivo', { skip: !chromium || process.env.AGENDA_BROWSER_TEST !== '1' }, async (t) => {
    const { server, url } = await serve();
    let browser;
    t.after(async () => { await browser?.close(); server.close(); });
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
        || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const page = await browser.newPage({ viewport: viewports[0] });
    await installCommon(page);
    await page.route('http://localhost:3000/api/consultas/calendario?*', async route => {
        const item = {
            id: 701, clinica_id: 41, paciente_nome: 'Paciente Sintético Noturno',
            profissional_nome: 'Dra. Sintética', especialidade_nome: 'Psicologia',
            consultorio_local_id: 4, local_nome: 'Unidade Centro', status: 'confirmada', versao: 1,
            inicio_local: '2032-05-10T23:30', fim_local: '2032-05-11T00:30'
        };
        const consultas = [item,
            { ...item, id: 705, paciente_nome: 'Paciente Sintética Diana', inicio_local: '2032-05-10T09:00', fim_local: '2032-05-10T09:50' },
            { ...item, id: 702, paciente_nome: 'Paciente Sintética Aurora', inicio_local: '2032-05-11T09:00', fim_local: '2032-05-11T09:50' },
            { ...item, id: 703, paciente_nome: 'Paciente Sintético Bento', status: 'agendada', inicio_local: '2032-05-12T10:00', fim_local: '2032-05-12T10:50' },
            { ...item, id: 704, paciente_nome: 'Paciente Sintética Clara', status: 'realizada', inicio_local: '2032-05-13T14:00', fim_local: '2032-05-13T14:50' }];
        return route.fulfill({ status: 200, contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ consultas }) });
    });
    await page.goto(`${url}/calendario.html`, { waitUntil: 'domcontentloaded' });
    await page.locator('#calendar-grid [data-consulta-id="701"]').waitFor();
    assert.equal(await page.locator('#calendar-zone-name').textContent(), 'Brasília');
    assert.equal(await page.locator('#calendar-zone-id').textContent(), 'America/Sao_Paulo');
    for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        const controls = await page.locator('.vitalis-calendar-panel').evaluate(panel => {
            const bounds = element => {
                const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
                return { left, right, top, bottom, width, height };
            };
            return {
                panel: bounds(panel),
                toolbar: bounds(panel.querySelector('.vitalis-calendar-toolbar')),
                buttons: [...panel.querySelectorAll('[data-calendar-view]')].map(bounds)
            };
        });
        assert.equal(controls.buttons.length, 4);
        for (const [index, button] of controls.buttons.entries()) {
            for (const [name, area] of [['painel', controls.panel], ['barra', controls.toolbar]]) {
                assert.ok(button.width > 0 && button.height > 0
                    && button.left >= area.left - 1 && button.right <= area.right + 1
                    && button.top >= area.top - 1 && button.bottom <= area.bottom + 1,
                `botão ${index} fora do ${name} em ${viewport.width}px: ${JSON.stringify(controls)}`);
            }
        }
        if (process.env.AGENDA_SCREENSHOT_DIR) {
            await fs.mkdir(process.env.AGENDA_SCREENSHOT_DIR, { recursive: true });
            await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
            await page.screenshot({ path: path.join(process.env.AGENDA_SCREENSHOT_DIR, `calendario-premium-${viewport.width}.png`) });
        }
        if (viewport.width < 1200) {
            assert.equal(await page.locator('.vitalis-calendar-week-strip button:visible').count(), 7);
            await page.locator('[data-calendar-strip-date="2032-05-11"]').click();
            assert.equal(await page.locator('[data-calendar-strip-date="2032-05-11"]').getAttribute('aria-pressed'), 'true');
            assert.equal(await page.locator('[data-consulta-id="702"]:visible').count(), 1);
            await page.locator('[data-calendar-strip-date="2032-05-10"]').click();
        } else {
            assert.equal(await page.locator('.vitalis-calendar-timeline-date:visible').count(), 7);
        }
        await page.locator('#calendar-grid [data-consulta-id="701"]').click();
        const dialog = page.locator('#calendar-selection');
        assert.equal(await dialog.evaluate(el => el.open), true);
        assert.match(await dialog.textContent(), /23:30–00:30 \(dia 11\/05\)/);
        const geometry = await dialog.evaluate(el => {
            const rect = el.getBoundingClientRect();
            return { width: rect.width, bottom: rect.bottom, right: rect.right, viewport: innerWidth,
                height: innerHeight, document: document.documentElement.scrollWidth,
                position: getComputedStyle(el).position, cssWidth: getComputedStyle(el).width,
                cssLoaded: Boolean(document.querySelector('link[href="css/calendar-premium.css"]')?.sheet) };
        });
        assert.ok(geometry.document <= geometry.viewport + 1, JSON.stringify(geometry));
        assert.ok(geometry.right <= geometry.viewport + 1 && geometry.bottom <= geometry.height + 1, JSON.stringify(geometry));
        if (viewport.width <= 390) assert.ok(geometry.width >= viewport.width - 1);
        else assert.ok(geometry.width <= 471);
        if (process.env.AGENDA_SCREENSHOT_DIR && [1366, 360].includes(viewport.width)) {
            await fs.mkdir(process.env.AGENDA_SCREENSHOT_DIR, { recursive: true });
            await page.screenshot({ path: path.join(process.env.AGENDA_SCREENSHOT_DIR, `calendario-premium-detalhes-${viewport.width}.png`) });
        }
        await page.keyboard.press('Escape');
        assert.equal(await dialog.evaluate(el => el.open), false);
    }
    await page.locator('#calendar-filter-toggle').click();
    assert.equal(await page.locator('#calendar-filters').isVisible(), true);
    await page.locator('#calendar-filter-toggle').click();
    assert.equal(await page.locator('#calendar-filters').isVisible(), false);
    for (const view of ['day', 'month', 'list', 'week']) {
        await page.locator(`[data-calendar-view="${view}"]`).click();
        await page.locator('#calendar-grid [data-consulta-id="701"]').waitFor({ state: view === 'month' ? 'attached' : 'visible' });
        if (view === 'month') {
            await page.locator('[data-calendar-date="2032-05-10"]').click();
            assert.equal(await page.locator('#calendar-selection').evaluate(el => el.open), true);
            await page.locator('#calendar-close-selection').click();
        }
    }
    for (const workspace of [
        { id: 41, nome: 'Psicologia Sintética', papel: 'profissional', tipo_contexto: 'consultorio', titular: true, profissao: 'PSICOLOGIA' },
        { id: 42, nome: 'Medicina Sintética', papel: 'profissional', tipo_contexto: 'consultorio', titular: true, profissao: 'MEDICINA' },
        { id: 43, nome: 'Clínica Sintética', papel: 'secretaria', tipo_contexto: 'clinica', titular: false }
    ]) {
        const rolePage = await browser.newPage({ viewport: { width: 390, height: 844 } });
        await installCommon(rolePage, null, workspace);
        await rolePage.goto(`${url}/calendario.html`, { waitUntil: 'domcontentloaded' });
        await rolePage.waitForFunction(() => document.querySelector('#calendar-status')?.textContent.includes('0 compromisso(s)'));
        assert.equal(await rolePage.locator('#calendar-personal-toggle').isVisible(), workspace.papel === 'profissional');
        assert.equal(await rolePage.locator('#calendar-grid').count(), 1);
        await rolePage.close();
    }
});

test('Playwright calendário: falha, timeout e sessão revogada limpam a atualização em segundo plano', { skip: !chromium || process.env.AGENDA_BROWSER_TEST !== '1' }, async (t) => {
    const { server, url } = await serve();
    let browser;
    let release = () => {};
    t.after(async () => { release(); await browser?.close(); server.close(); });
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
        || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const page = await browser.newPage({ viewport: viewports[0] });
    await page.addInitScript(() => {
        const interval = window.setInterval.bind(window);
        const timeout = window.setTimeout.bind(window);
        window.setInterval = (callback, ms, ...args) => {
            if (ms === 30000) window.__refreshCalendar = callback;
            return interval(callback, ms, ...args);
        };
        window.setTimeout = (callback, ms, ...args) => timeout(callback, ms === 10000 ? 60 : ms, ...args);
    });
    await installCommon(page);
    let mode = 'ok';
    await page.route('http://localhost:3000/api/consultas/calendario?*', async route => {
        if (mode === 'failure') return route.fulfill({ status: 403, contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: 'Acesso negado.' }) });
        if (mode === 'timeout') await new Promise(resolve => { release = resolve; });
        try {
            await route.fulfill({ status: 200, contentType: 'application/json',
                headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ consultas: [{
                    id: 701, paciente_nome: 'Paciente Sintético', profissional_nome: 'Profissional Sintético',
                    status: 'agendada', inicio_local: '2032-05-10T09:00', fim_local: '2032-05-10T10:00'
                }] }) });
        } catch { /* A requisição pode ter sido abortada pelo navegador. */ }
    });
    await page.goto(`${url}/calendario.html`, { waitUntil: 'domcontentloaded' });
    await page.locator('#calendar-grid [data-consulta-id="701"]').waitFor();
    await page.locator('#calendar-grid [data-consulta-id="701"]').click();
    mode = 'failure';
    await page.evaluate(() => window.__refreshCalendar());
    await page.waitForFunction(() => !document.querySelector('#calendar-grid [data-consulta-id]') && !document.querySelector('#calendar-selection').open);
    mode = 'ok';
    await page.locator('#calendar-today').click();
    await page.locator('#calendar-grid [data-consulta-id="701"]').waitFor();
    mode = 'timeout';
    await page.evaluate(() => window.__refreshCalendar());
    await page.waitForFunction(() => document.querySelector('#calendar-status').textContent.includes('tempo limite'));
    assert.equal(await page.locator('#calendar-grid [data-consulta-id]').count(), 0);
    release();
    mode = 'ok';
    await page.locator('#calendar-today').click();
    await page.locator('#calendar-grid [data-consulta-id="701"]').waitFor();
    await page.locator('#calendar-grid [data-consulta-id="701"]').click();
    await page.evaluate(() => {
        sessionStorage.removeItem('vitalis.clinicToken');
        window.dispatchEvent(new Event('storage'));
    });
    await page.waitForFunction(() => !document.querySelector('#calendar-grid [data-consulta-id]') && !document.querySelector('#calendar-selection').open);
    assert.equal(await page.locator('#calendar-selection-list [data-consulta-id]').count(), 0);
});

test('Playwright relógio do calendário preserva fuso dinâmico em cinco resoluções', { skip: !chromium || process.env.AGENDA_BROWSER_TEST !== '1' }, async (t) => {
    const { server, url } = await serve();
    let browser;
    t.after(async () => { await browser?.close(); server.close(); });
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
        || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const page = await browser.newPage();
    await installCommon(page);
    for (const [zone, name] of [
        ['America/Sao_Paulo', 'Brasília'],
        ['America/Manaus', 'Manaus'],
        ['America/Campo_Grande', 'Campo Grande']
    ]) {
        await page.route('http://localhost:3000/api/consultas/calendario/contexto', route => route.fulfill({
            status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify({ timezone: zone, today: '2032-05-10', role: 'profissional',
                professional_id: 9, profissionais: [], especialidades: [], locais: [] })
        }));
        await page.goto(`${url}/calendario.html`, { waitUntil: 'domcontentloaded' });
        await page.locator('#calendar-zone-name').getByText(name, { exact: true }).waitFor();
        for (const viewport of viewports) {
            await page.setViewportSize(viewport);
            const clock = await page.locator('.vitalis-timezone-note').evaluate(el => {
                const rect = node => {
                    const { left, right, top, bottom, width } = node.getBoundingClientRect();
                    return { left, right, top, bottom, width };
                };
                const time = el.querySelector('#calendar-timezone');
                return { card: rect(el), icon: rect(el.querySelector('i')), label: rect(el.querySelector('span')),
                    time: rect(time), name: rect(el.querySelector('#calendar-zone-name')),
                    id: el.querySelector('#calendar-zone-id').textContent,
                    idDisplay: getComputedStyle(el.querySelector('#calendar-zone-id')).display,
                    font: getComputedStyle(time).fontSize, line: getComputedStyle(time).lineHeight };
            });
            assert.equal(clock.id, zone);
            assert.equal(clock.idDisplay, 'none');
            assert.equal(clock.font, '26.4px');
            assert.equal(clock.line, '33px');
            if (viewport.width <= 390) {
                assert.ok(clock.icon.right <= clock.label.left + 1);
                assert.ok(clock.label.bottom <= clock.time.top + 1);
                assert.ok(clock.time.right <= clock.name.left + 1);
                assert.ok(clock.name.right <= clock.card.right + 1);
            } else {
                assert.ok(Math.abs(clock.card.width - 260) <= 1);
            }
        }
        await page.unroute('http://localhost:3000/api/consultas/calendario/contexto');
    }
});
