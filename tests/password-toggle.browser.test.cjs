'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { chromium } = require(process.env.VITALIS_PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const assets = process.env.VITALIS_BROWSER_ASSETS || path.join(root, 'node_modules');
const origin = 'http://vitalis.test';
const password = 'Synthetic-Test-Only-2026';
let browser;

before(async () => {
    browser = await chromium.launch({ headless: true });
});
after(async () => { if (browser) await browser.close(); });

const scenarios = [
    { page: 'login.html', id: 'senha', endpoint: '/api/auth/login' },
    { page: 'register.html', id: 'senha', endpoint: '/api/auth/register', minlength: 12 },
    { page: 'cadastro-profissional.html', id: 'professional-register-password',
      endpoint: '/api/auth/register-professional', minlength: 12 },
    { page: 'aceitar-convite.html?token=synthetic-test', id: 'aceite-senha',
      endpoint: '/api/convites/synthetic-test/aceitar', minlength: 12 }
];

function localAsset(url) {
    for (const [prefix, directory] of [
        ['/npm/bootstrap@5.3.3/', 'bootstrap'],
        ['/npm/bootstrap-icons@1.11.3/', 'bootstrap-icons']
    ]) {
        if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.startsWith(prefix)) {
            return path.join(assets, directory, url.pathname.slice(prefix.length));
        }
    }
    if (url.origin === origin) return path.resolve(root, '.' + url.pathname);
    return null;
}

// Every browser request is intercepted. Only repository files, pinned local UI
// assets and synthetic API responses are served; no real credentials or data.
async function setup(viewport) {
    const page = await browser.newPage({ viewport });
    const posts = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(api => { window.VITALIS_API_URL = api; }, origin + '/api');
    await page.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin && url.pathname.startsWith('/api/')) {
            const method = request.method();
            if (method === 'GET' && [
                '/api/convites/synthetic-test', '/api/convites/existing-test'
            ].includes(url.pathname)) {
                return route.fulfill({ json: {
                    clinica: 'Clínica sintética', papel: 'profissional',
                    expira_em: '2099-01-01', requer_senha: url.pathname.endsWith('synthetic-test')
                } });
            }
            if (method === 'POST') {
                posts.push({ path: url.pathname, data: request.postDataJSON() });
                return route.fulfill({ status: 400, json: { error: 'Resposta sintética de teste' } });
            }
            return route.fulfill({ status: 404, json: { error: 'Convite inválido' } });
        }
        const file = localAsset(url);
        if (file && fs.existsSync(file) && fs.statSync(file).isFile()) {
            return route.fulfill({ path: file });
        }
        return route.fulfill({ status: 404, body: '' });
    });
    return { page, posts, errors };
}

async function fillOtherFields(page, scenario) {
    const name = scenario.page;
    if (name === 'login.html') await page.locator('#email').fill('synthetic@example.test');
    if (name === 'register.html') {
        await page.locator('#nome').fill('Paciente sintético');
        await page.locator('#email').fill('synthetic@example.test');
        await page.locator('#clinica-slug').fill('sintetica');
    }
    if (name === 'cadastro-profissional.html') {
        for (const [field, value] of Object.entries({
            name: 'Profissional sintético', email: 'synthetic@example.test',
            display: 'Profissional sintético', number: '00000'
        })) {
            // The number is set after changing profession, which resets it.
            if (field !== 'number') await page.locator('#professional-register-' + field).fill(value);
        }
        await page.locator('#professional-register-type').selectOption('Psicologia');
        await page.locator('#professional-register-regional').selectOption('08');
        await page.locator('#professional-register-number').fill('00000');
    }
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 360, height: 800 }]) {
    for (const scenario of scenarios) {
        test(`${viewport.width}px: ${scenario.page} — password toggle and submit`, { timeout: 45000 }, async () => {
            const { page, posts, errors } = await setup(viewport);
            try {
                await page.goto(origin + '/' + scenario.page);
                const input = page.locator('#' + scenario.id);
                const button = page.locator('#' + scenario.id + ' + button');
                await button.waitFor({ state: 'visible' });
                assert.equal(await button.count(), 1);
                assert.equal(await input.getAttribute('type'), 'password');
                assert.equal(await button.getAttribute('type'), 'button');
                assert.equal(await button.getAttribute('aria-label'), 'Mostrar senha');
                assert.equal(await button.getAttribute('aria-pressed'), 'false');
                const eye = await button.innerHTML();
                await input.fill(password);

                await button.click();
                assert.equal(await input.getAttribute('type'), 'text');
                assert.equal(await input.inputValue(), password);
                assert.equal(await button.getAttribute('aria-label'), 'Ocultar senha');
                assert.equal(await button.getAttribute('aria-pressed'), 'true');
                assert.notEqual(await button.innerHTML(), eye);

                await button.focus();
                await page.keyboard.press('Space');
                assert.equal(await input.getAttribute('type'), 'password');
                assert.equal(await input.inputValue(), password);
                assert.equal(await button.getAttribute('aria-label'), 'Mostrar senha');
                assert.equal(await button.getAttribute('aria-pressed'), 'false');
                assert.equal(await button.innerHTML(), eye);
                assert.equal(posts.length, 0, 'Toggle must not submit the form');

                await button.focus();
                await page.keyboard.press('Enter');
                assert.equal(await input.getAttribute('type'), 'text');
                assert.equal(await input.inputValue(), password);
                assert.equal(posts.length, 0, 'Keyboard toggle must not submit the form');

                // Bootstrap and application CSS are loaded from local copies.
                await button.scrollIntoViewIfNeeded();
                const inputBox = await input.boundingBox(), buttonBox = await button.boundingBox();
                assert.ok(inputBox && buttonBox, 'Control and button must be visible');
                assert.ok(buttonBox.width >= 24 && buttonBox.height >= 24, 'Usable button target');
                assert.ok(buttonBox.x >= inputBox.x + inputBox.width - 2, 'Button must not overlap input');
                assert.ok(buttonBox.x + buttonBox.width <= viewport.width + 1, 'Button must fit viewport');

                await fillOtherFields(page, scenario);
                if (scenario.minlength) {
                    assert.equal(await input.getAttribute('minlength'), String(scenario.minlength));
                    await input.fill('');
                    await input.pressSequentially('short');
                    assert.equal(await input.evaluate(element => element.validity.tooShort), true);
                    await page.locator('form button[type="submit"]').click();
                    assert.equal(posts.length, 0, 'Short password must not submit');
                    await input.fill(password);
                }

                // Use the real frontend handler, but return an intentional synthetic
                // error instead of accepting a login or creating a real account.
                const response = page.waitForResponse(r =>
                    new URL(r.url()).pathname === scenario.endpoint && r.request().method() === 'POST');
                await page.locator('form button[type="submit"]').click();
                assert.equal((await response).status(), 400);
                assert.equal(posts.length, 1);
                assert.equal(posts[0].path, scenario.endpoint);
                assert.equal(posts[0].data.senha, password, 'Submitted password must be unchanged');
                assert.deepEqual(errors, []);

                await page.reload();
                await button.waitFor({ state: 'visible' });
                assert.equal(await input.getAttribute('type'), 'password');
                assert.equal(await button.getAttribute('aria-pressed'), 'false');
                assert.deepEqual(errors, []);
            } finally { await page.close(); }
        });
    }
}

test('Invitation without a token or requiring login cannot reveal a password field', { timeout: 45000 }, async () => {
    const { page, posts, errors } = await setup({ width: 360, height: 800 });
    try {
        await page.goto(origin + '/aceitar-convite.html');
        await page.getByText('Link de convite inválido.', { exact: true }).waitFor();
        assert.equal(await page.locator('#aceite-senha').isVisible(), false);
        assert.equal(await page.locator('#aceite-senha + button').isVisible(), false);
        await page.goto(origin + '/aceitar-convite.html?token=invalid-test');
        await page.getByText('Convite inválido', { exact: true }).waitFor();
        assert.equal(await page.locator('#aceite-senha + button').isVisible(), false);
        await page.goto(origin + '/aceitar-convite.html?token=existing-test');
        await page.getByText('Entrar para aceitar', { exact: true }).waitFor();
        assert.equal(await page.locator('#aceite-senha + button').isVisible(), false);
        assert.equal(posts.length, 0);
        assert.deepEqual(errors, []);
    } finally { await page.close(); }
});
