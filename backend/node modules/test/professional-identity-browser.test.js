const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const enabled = Boolean(process.env.VITALIS_IDENTITY_PLAYWRIGHT_MODULE);

test('cadastro profissional alterna CRP e CRM em desktop e celular', { skip: !enabled }, async () => {
    assert.equal(process.env.GITHUB_ACTIONS, 'true', 'fixture exclusiva do CI');
    const { chromium } = require(process.env.VITALIS_IDENTITY_PLAYWRIGHT_MODULE);
    const root = path.resolve(__dirname, '../../..');
    const allowed = new Set(['/cadastro-profissional.html', '/js/main.js', '/js/vitalis-client.js',
        '/css/style.css', '/css/dashboard.css', '/img/icons8-blue-heart-96.png']);
    const server = http.createServer(async (req, res) => {
        const pathname = new URL(req.url, 'http://localhost').pathname;
        if (!allowed.has(pathname)) { res.writeHead(404).end(); return; }
        try {
            const content = await fs.readFile(path.join(root, pathname));
            const ext = path.extname(pathname);
            res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript',
                '.css': 'text/css', '.png': 'image/png' })[ext]);
            res.end(content);
        } catch { res.writeHead(404).end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ headless: true });
    try {
        for (const viewport of [{ width: 1366, height: 768 }, { width: 360, height: 800 }]) {
            const page = await browser.newPage({ viewport });
            try {
                await page.goto('http://127.0.0.1:' + server.address().port + '/cadastro-profissional.html');
                await page.selectOption('#professional-register-type', 'Psicologia');
                assert.equal(await page.inputValue('#professional-register-council'), 'CRP');
                assert.equal(await page.locator('#professional-register-regional').isVisible(), true);
                await page.selectOption('#professional-register-regional', '08');
                await page.fill('#professional-register-number', '000012');
                await page.selectOption('#professional-register-type', 'Medicina');
                assert.equal(await page.inputValue('#professional-register-council'), 'CRM');
                assert.equal(await page.inputValue('#professional-register-number'), '');
                assert.equal(await page.locator('#professional-register-state').isVisible(), true);
                assert.equal(await page.locator('#professional-register-regional').isVisible(), false);
                const size = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
                assert.ok(size[0] <= size[1], 'sem rolagem horizontal');
            } finally { await page.close(); }
        }
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
});
