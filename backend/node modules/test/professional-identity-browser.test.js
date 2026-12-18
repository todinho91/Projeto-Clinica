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

test('fluxo integrado de identidade, revisão e revogação no MySQL 8 sintético', { skip: !enabled, timeout: 180000 }, async () => {
    assert.equal(process.env.GITHUB_ACTIONS, 'true');
    const mysql = require('mysql2/promise');
    const { randomBytes } = require('node:crypto');
    const bcrypt = require('bcryptjs');
    const { loadDatabaseConfig } = require('../scripts/db/config');
    const { confirmPracticeTestEnvironment } = require('../support/mysql-test-safety');
    const { runMigrations } = require('../scripts/db/migrator');
    const config = loadDatabaseConfig(process.env, 'TEST_DB_');
    assert.equal(config.database, 'vitalis_consultorios_56r_browser_test');
    const db = await mysql.createConnection(config);
    let api, web, browser, pool;
    const listen = (server, port) => new Promise((resolve,reject) => {
        server.once('error',reject); server.listen(port,'127.0.0.1',resolve);
    });
    const close = server => server && new Promise(resolve => server.close(resolve));
    try {
        await confirmPracticeTestEnvironment(db,config.database);
        const [[state]] = await db.query('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()');
        assert.equal(Number(state.n),0,'schema deve estar vazio');
        Object.assign(process.env, { DB_HOST:config.host, DB_PORT:String(config.port), DB_USER:config.user,
            DB_PASSWORD:config.password, DB_DATABASE:config.database, JWT_SECRET:randomBytes(32).toString('hex'),
            MAIL_PROVIDER:'disabled', HOST:'127.0.0.1', VITALIS_LAB_EXPECT_DATABASE:config.database,
            VITALIS_LAB_EXPECT_PORT:String(config.port), APP_PUBLIC_ORIGIN:'http://127.0.0.1:5500',
            PATIENT_CPF_ENCRYPTION_KEY:randomBytes(32).toString('base64'),
            PATIENT_CPF_INDEX_KEY:randomBytes(32).toString('base64'), PATIENT_CPF_KEY_ID:'identity-browser-synthetic' });
        pool = require('../config/database');
        const actual = await require('../support/lab-database-check').checkLabDatabase(pool);
        assert.equal(actual.database,config.database); assert.equal(actual.port,config.port);
        await runMigrations({connection:db,migrationsDir:path.resolve(__dirname,'../../database/migrations'),logger:{info(){}}});
        const password = 'senha-sintetica-56r';
        const hash = await bcrypt.hash(password,4);
        const [operator] = await db.execute("INSERT INTO usuarios (nome,email,senha_hash,status,motivo_bloqueio) VALUES (?,?,?,'ativo','nenhum')",
            ['Operador Sintético','operador.browser@example.test',hash]);
        await db.execute("INSERT INTO operadores_plataforma (usuario_id,status) VALUES (?,'ativo')",[operator.insertId]);
        const [reviewer] = await db.execute("INSERT INTO usuarios (nome,email,senha_hash,status,motivo_bloqueio) VALUES (?,?,?,'ativo','nenhum')",
            ['Revisor Sintético','revisor.browser@example.test',hash]);
        await db.execute("INSERT INTO operadores_plataforma (usuario_id,status) VALUES (?,'ativo')",[reviewer.insertId]);
        const [legacy] = await db.execute("INSERT INTO usuarios (nome,email,senha_hash,status,motivo_bloqueio) VALUES (?,?,?,'ativo','nenhum')",
            ['Legado Sintético','legado.browser@example.test',hash]);
        await db.execute("INSERT INTO identidades_profissionais (usuario_id,tipo_profissional,conselho_tipo,conselho_numero,conselho_uf,status_verificacao) VALUES (?,'Psicologia','CRP','008888','PR','suspensa')",[legacy.insertId]);
        api = http.createServer(require('../server')); await listen(api,3000);
        const root = path.resolve(__dirname,'../../..');
        const express = require('express'); const staticApp = express();
        staticApp.use(express.static(root, { dotfiles:'deny' }));
        web = http.createServer(staticApp); await listen(web,5500);
        const { chromium } = require(process.env.VITALIS_IDENTITY_PLAYWRIGHT_MODULE);
        browser = await chromium.launch({headless:true});
        const base = 'http://127.0.0.1:5500';
        async function login(page,email) {
            await page.goto(base+'/login.html'); await page.fill('#email',email);
            await page.fill('#senha',password); await page.click('#login-form button[type=submit]');
        }
        for (const [viewport,profession,jurisdiction,number,email] of [
            [{width:1366,height:768},'Psicologia','08','000321','psicologia.browser@example.test'],
            [{width:360,height:800},'Medicina','SP','123456','medicina.browser@example.test']
        ]) {
            const context = await browser.newContext({viewport});
            try {
                const page = await context.newPage();
                await page.goto(base+'/cadastro-profissional.html');
                await page.fill('#professional-register-name','Profissional Sintético');
                await page.fill('#professional-register-display','Profissional Sintético');
                await page.fill('#professional-register-email',email);
                await page.fill('#professional-register-password',password);
                await page.selectOption('#professional-register-type',profession);
                await page.fill('#professional-register-number',number);
                if (profession==='Psicologia') await page.selectOption('#professional-register-regional',jurisdiction);
                else await page.fill('#professional-register-state',jurisdiction);
                const submitted = page.waitForResponse(r=>r.request().method()==='POST' && r.url().includes('/auth/'));
                await page.click('#professional-register-form button[type=submit]');
                assert.equal((await submitted).status(),201);
                await page.waitForURL('**/login.html');
                await login(page,email); await page.waitForURL('**/vitalis-profissional.html');
                await page.getByText('Aguardando verificação', {exact:false}).first().waitFor();
                assert.equal(await page.locator('#practice-provision-form').isVisible(),false);
                const operatorContext = await browser.newContext({viewport});
                try {
                    const review = await operatorContext.newPage();
                    await login(review,'operador.browser@example.test');
                    await review.waitForURL('**/select-clinic.html');
                    await review.goto(base+'/verificacao-profissionais.html');
                    const card = review.locator('article').filter({hasText:email});
                    await card.waitFor();
                    await card.getByLabel('Justificativa da verificação').fill('Consulta sintética oficial');
                    await card.getByRole('button',{name:'Verificar registro'}).click();
                    await review.getByRole('button',{name:'Confirmar',exact:true}).click();
                    await card.waitFor({state:'detached'});
                    await page.reload(); await page.locator('#practice-provision-form').waitFor();
                    await page.fill('#practice-name','Consultório '+profession);
                    await page.fill('#practice-display-name','Profissional Sintético');
                    await page.locator('#practice-provision-form button[type=submit]').click();
                    await page.getByRole('button',{name:'Confirmar',exact:true}).click();
                    await page.waitForURL('**/select-clinic.html');
                    await login(page,email); await page.waitForURL('**/consultorio.html');
                    const oldTokens = await page.evaluate(() => ({
                        identity:sessionStorage.getItem('vitalis.identityToken'),
                        clinic:sessionStorage.getItem('vitalis.clinicToken')
                    }));
                    await review.selectOption('#professional-review-filter','verificada');
                    const verified = review.locator('article').filter({hasText:email});
                    await verified.waitFor(); await verified.getByLabel('Justificativa da verificação').fill('Suspensão sintética');
                    await verified.getByRole('button',{name:'Suspender'}).click();
                    await review.getByRole('button',{name:'Confirmar',exact:true}).click();
                    await verified.waitFor({state:'detached'});
                    await review.selectOption('#professional-review-filter','suspensa');
                    const suspended = review.locator('article').filter({hasText:email});
                    await suspended.waitFor(); await suspended.getByLabel('Justificativa da verificação').fill('Reativação sintética');
                    await suspended.getByRole('button',{name:'Verificar registro'}).click();
                    await review.getByRole('button',{name:'Confirmar',exact:true}).click();
                    await suspended.waitFor({state:'detached'});
                    const revoked = await page.evaluate(async tokens => {
                        const identity = await fetch('http://localhost:3000/api/profissionais/identidade',
                            {headers:{Authorization:'Bearer '+tokens.identity}});
                        const clinic = await fetch('http://localhost:3000/api/profissionais/capacidades',
                            {headers:{Authorization:'Bearer '+tokens.clinic}});
                        return [identity.status,clinic.status];
                    },oldTokens);
                    assert.deepEqual(revoked,[401,403]);
                    await login(page,email); await page.waitForURL('**/consultorio.html');
                    await page.getByText('Profissional Sintético',{exact:false}).first().waitFor();
                    if (viewport.width < 768) await page.getByRole('button',{name:'Abrir menu'}).click();
                    await page.locator('[data-professional-identity]').filter({hasText:profession}).waitFor();
                    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
                } finally { await operatorContext.close(); }
            } finally { await context.close(); }
        }
        const context = await browser.newContext();
        try {
            const review = await context.newPage(); await login(review,'operador.browser@example.test');
            await review.waitForURL('**/select-clinic.html'); await review.goto(base+'/verificacao-profissionais.html');
            await review.selectOption('#professional-review-filter','suspensa');
            const card = review.locator('article').filter({hasText:'legado.browser@example.test'});
            await card.waitFor(); assert.equal(await card.getByRole('button',{name:'Verificar registro'}).count(),0);
            await card.getByLabel('Justificativa da verificação').fill('Consulta sintética oficial');
            await card.locator('[name=tipo_profissional]').selectOption('Psicologia');
            await card.locator('[name=jurisdicao]').fill('09');
            await card.locator('[name=conselho_numero]').fill('008888');
            await card.getByRole('button',{name:'Regularizar para revisão'}).click();
            await review.getByRole('button',{name:'Confirmar',exact:true}).click();
            await card.waitFor({state:'detached'});
            await review.selectOption('#professional-review-filter','pendente');
            const pending = review.locator('article').filter({hasText:'legado.browser@example.test'});
            await pending.waitFor(); await pending.getByLabel('Justificativa da verificação').fill('Consulta independente sintética');
            await pending.getByRole('button',{name:'Verificar registro'}).click();
            await review.getByRole('button',{name:'Confirmar',exact:true}).click();
            await review.getByText('A verificação do legado exige outro operador.').waitFor();
            const second = await browser.newContext();
            try {
                const reviewerPage = await second.newPage();
                await login(reviewerPage,'revisor.browser@example.test');
                await reviewerPage.waitForURL('**/select-clinic.html');
                await reviewerPage.goto(base+'/verificacao-profissionais.html');
                const reviewCard = reviewerPage.locator('article').filter({hasText:'legado.browser@example.test'});
                await reviewCard.waitFor();
                await reviewCard.getByLabel('Justificativa da verificação').fill('Consulta independente sintética');
                await reviewCard.getByRole('button',{name:'Verificar registro'}).click();
                await reviewerPage.getByRole('button',{name:'Confirmar',exact:true}).click();
                await reviewCard.waitFor({state:'detached'});
            } finally { await second.close(); }
        } finally { await context.close(); }
    } finally {
        await browser?.close(); await close(web); await close(api);
        await pool?.end(); await db.end();
    }
});
