const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

test('UI-01: comparação visual, acessibilidade e navegação sintética', {
    skip: !process.env.VITALIS_PLAYWRIGHT_MODULE || !process.env.FINANCE_CREDENTIALS,
    timeout: 360000
}, async () => {
    const { chromium, firefox } = require(process.env.VITALIS_PLAYWRIGHT_MODULE);
    const output = process.env.UI01_SCREENSHOTS;
    const previous = process.env.UI01_BEFORE_URL;
    const current = 'http://127.0.0.1:5500';
    const assets = process.env.VITALIS_BROWSER_ASSETS;
    assert.ok(output && previous && assets && process.env.VITALIS_AXE_PATH);
    await fs.mkdir(output, { recursive: true });
    const password = /Senha sintética: (.+)/.exec(await fs.readFile(process.env.FINANCE_CREDENTIALS, 'utf8'))[1];
    const browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
    const pages = ['login','register','cadastro-profissional','select-clinic','aceitar-convite',
        'consultorio','dashboard-medico','vitalis-profissional','agenda','calendario','pacientes',
        'prontuario-experimental','disponibilidade','financeiro','configuracoes-clinica',
        'profissionais','especialidades','equipe','provisionamento-clinicas','verificacao-profissionais',
        'dashboard-secretaria','dashboard-paciente','confirmacao-consulta','index'];
    async function assetsRoute(context) {
        await context.route('**/*', route => {
            const url = new URL(route.request().url());
            return ['127.0.0.1','localhost'].includes(url.hostname) ? route.continue() : route.abort();
        });
        await context.route('https://cdn.jsdelivr.net/**', route => {
            const url = new URL(route.request().url());
            const f = url.pathname.endsWith('.woff2') ? 'bootstrap-icons/font/fonts/bootstrap-icons.woff2'
                : url.pathname.endsWith('.woff') ? 'bootstrap-icons/font/fonts/bootstrap-icons.woff'
                : url.pathname.includes('bootstrap-icons') ? 'bootstrap-icons/font/bootstrap-icons.min.css'
                : url.pathname.endsWith('.js') ? 'bootstrap/dist/js/bootstrap.bundle.min.js'
                : 'bootstrap/dist/css/bootstrap.min.css';
            return route.fulfill({ path: path.join(assets, f), contentType: f.endsWith('.css') ? 'text/css'
                : f.endsWith('.js') ? 'text/javascript' : 'font/woff2' });
        });
    }
    const observations = { staticTemplates: [], accessibility: [], performance: [], limitations: [] };
    try {
        // Capturas de estrutura sem sessão para telas de outros papéis. Nenhum dado clínico é inserido.
        for (const width of [390, 1366]) for (const [label, origin] of [['antes',previous],['depois',current]]) {
            const c = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 768 },
                javaScriptEnabled: false, bypassCSP: true });
            await assetsRoute(c);
            const p = await c.newPage();
            for (const name of pages) {
                await p.goto(origin + '/' + name + '.html', { waitUntil: 'load' });
                await p.evaluate(async () => {
                    document.querySelectorAll('.vitalis-nav').forEach(e => e.dataset.ready = 'true');
                    await document.fonts.ready;
                });
                const size = await p.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
                observations.staticTemplates.push({ label, width, name, ...size });
                await p.screenshot({ path: path.join(output, label + '-' + width + '-' + name + '.png') });
            }
            await c.close();
        }
        const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'pt-BR' });
        await assetsRoute(context);
        const page = await context.newPage();
        await page.goto(current + '/login.html');
        await page.locator('#email').fill('titular.b3@example.test');
        await page.locator('#senha').fill(password);
        await page.locator('#login-form button[type=submit]').click();
        await page.waitForURL('**/consultorio.html');
        await page.goto(current + '/select-clinic.html');
        await page.locator('#clinica-select option[value]').first().waitFor({ state: 'attached' });
        await page.locator('#clinic-form button[type=submit]').click();
        await page.waitForURL('**/consultorio.html');
        await page.goto(current + '/financeiro.html');
        await page.locator('.finance-card').first().waitFor();
        await page.screenshot({ path: path.join(output, 'financeiro-autenticado.png'), fullPage: true });
        await page.addScriptTag({ path: process.env.VITALIS_AXE_PATH });
        const violations = await page.evaluate(async () => (await axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa'] }
        })).violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })));
        observations.accessibility.push({ page: 'financeiro', violations });
        assert.deepEqual(violations, [], 'Acessibilidade do financeiro');
        await page.keyboard.press('Tab');
        assert.ok(await page.evaluate(() => document.activeElement?.matches(':focus-visible')));
        for (const width of [320,360,375,390,768,1024,1366,1920]) {
            await page.setViewportSize({ width, height: width < 500 ? 844 : 768 });
            const size = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
            assert.ok(size.scroll <= size.width, 'Overflow financeiro em ' + width);
            await page.getByRole('button', { name: 'Cobranças', exact: true }).click();
            assert.equal(await page.getByRole('radio', { name: 'Pix', exact: true }).isVisible(), true);
            await page.getByRole('button', { name: 'Visão geral', exact: true }).click();
            await page.locator('.finance-card').first().waitFor();
        }
        // Capturas interativas de todas as abas com a mesma base sintética.
        for (const width of [1366, 390]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
            for (const [tab, heading] of [
                ['Visão geral', 'Indicadores financeiros'], ['Contas a receber', 'Contas a receber'],
                ['Contas a pagar', 'Contas a pagar'], ['Movimentações', 'Movimentações'],
                ['Cobranças', 'Simulação de cobranças'], ['Relatórios básicos', 'Resumo do período'],
                ['Operações pendentes', 'Operações pendentes']
            ]) {
                await page.getByRole('button', { name: tab, exact: true }).click();
                await page.locator('#finance-content h2').filter({ hasText: new RegExp('^' + heading + '$') }).waitFor();
                const size = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
                assert.ok(size.scroll <= size.width, 'Overflow em ' + tab + ' a ' + width);
                await page.screenshot({ path: path.join(output, 'financeiro-' + width + '-' + tab.replace(/[^a-zA-Z0-9]+/g, '-') + '.png'), fullPage: true });
            }
        }
        await page.getByRole('button', { name: 'Visão geral', exact: true }).click();
        await page.locator('.finance-card').first().waitFor();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await page.getByRole('button', { name: 'Contas a receber', exact: true }).click();
        await page.getByRole('button', { name: 'Nova receita', exact: true }).click();
        await page.getByRole('dialog').waitFor({ state: 'visible' });
        await page.getByRole('button', { name: 'Fechar', exact: true }).click();
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        await context.close();
        // Tempos comparáveis dos templates locais, sem chamadas de API, com CPU limitada.
        for (const [label, origin] of [['antes',previous],['depois',current]]) {
            const c = await browser.newContext({ javaScriptEnabled: false });
            await assetsRoute(c);
            const p = await c.newPage(), session = await c.newCDPSession(p);
            await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
            for (let i=0;i<3;i++) {
                const start = Date.now();
                await p.goto(origin + '/login.html', { waitUntil: 'load' });
                observations.performance.push({ label, page: 'login', cpu: 4, milliseconds: Date.now()-start });
            }
            await c.close();
        }
        const ff = await firefox.launch({ headless: true });
        try {
            const c = await ff.newContext({ javaScriptEnabled: false });
            await assetsRoute(c);
            const p = await c.newPage();
            await p.goto(current + '/login.html');
            assert.equal(await p.locator('#login-form').isVisible(), true);
            await c.close();
        } finally { await ff.close(); }
    } finally {
        await fs.writeFile(path.join(output, 'observacoes.json'), JSON.stringify(observations, null, 2));
        await browser.close();
    }
});
