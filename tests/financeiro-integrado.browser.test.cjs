const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');

test('homologação integrada B3 com API e MySQL descartáveis',{
    skip:!process.env.VITALIS_PLAYWRIGHT_MODULE || !process.env.FINANCE_CREDENTIALS,timeout:240000
},async()=>{
    const {chromium}=require(process.env.VITALIS_PLAYWRIGHT_MODULE);
    const credentials=await fs.readFile(process.env.FINANCE_CREDENTIALS,'utf8');
    const password=/Senha sintética: (.+)/.exec(credentials)[1];
    const browser=await chromium.launch({headless:true});
    const base='http://127.0.0.1:5500';
    const output=process.env.FINANCE_SCREENSHOTS || '/tmp/vitalis-integrado';
    await fs.mkdir(output,{recursive:true});
    try{
        for(const viewport of [{width:1366,height:900},{width:390,height:844}]){
            const context=await browser.newContext({viewport,locale:'pt-BR'});
            const page=await context.newPage();
            page.on('framenavigated',frame=>{if(frame===page.mainFrame())console.log('Navegação B3',new URL(frame.url()).pathname);});
            page.on('pageerror',e=>console.log('Erro JS B3',e.message));
            page.on('response',r=>{if(r.status()>=400)console.log('HTTP B3',r.status(),new URL(r.url()).pathname);});
            const assets=process.env.VITALIS_BROWSER_ASSETS;
            if(assets)await page.route('https://cdn.jsdelivr.net/**',route=>{
                const u=route.request().url();
                const file=u.includes('bootstrap-icons')?'bootstrap-icons/font/bootstrap-icons.min.css':
                    u.includes('.js')?'bootstrap/dist/js/bootstrap.bundle.min.js':'bootstrap/dist/css/bootstrap.min.css';
                return route.fulfill({path:path.join(assets,file),contentType:file.endsWith('.js')?'text/javascript':'text/css'});
            });
            await page.goto(base+'/login.html');
            await page.locator('#email').fill('titular.b3@example.test');
            await page.locator('#senha').fill(password);
            await page.locator('#login-form button[type=submit]').click();
            await page.waitForURL('**/consultorio.html');
            await page.goto(base+'/select-clinic.html');
            await page.locator('#clinica-select option[value]').first().waitFor({state:'attached'});
            await page.locator('#clinic-form button[type=submit]').click();
            await page.waitForURL('**/consultorio.html');
            const capability=await page.evaluate(async()=>{
                const r=await fetch('http://localhost:3000/api/financeiro/v1/capacidade',{
                    headers:{Authorization:'Bearer '+sessionStorage.getItem('vitalis.clinicToken')}});
                return {status:r.status,body:await r.json()};
            });
            assert.equal(capability.status,200,JSON.stringify(capability));
            try{await page.locator('#finance-nav').waitFor({state:'attached',timeout:10000});}
            catch(e){console.log('Página B3',page.url(),(await page.locator('body').innerText()).slice(0,500));throw e;}
            await page.waitForFunction(()=>document.querySelector('#finance-nav')?.hidden===false);
            if(viewport.width<992)await page.getByRole('button',{name:'Abrir menu'}).click();
            await page.getByRole('link',{name:'Financeiro'}).click();
            await page.getByText('Receitas previstas',{exact:false}).waitFor();
            const click=name=>page.getByRole('button',{name,exact:true}).click();
            const label=name=>page.getByLabel(name,{exact:true});
            const confirm=async()=>{await click('Confirmar');await page.getByRole('dialog').waitFor({state:'hidden'});};
            await page.screenshot({path:path.join(output,'integrado-visao-'+viewport.width+'.png'),fullPage:true});
            await click('Contas a receber');await click('Nova receita');
            await label('Descrição').fill('Receita integrada '+viewport.width);
            await label('Valor em reais').fill('100,00');
            await click('Buscar consultas');
            await label('Consulta vinculada (opcional)').locator('option').nth(1).waitFor({state:'attached'});
            // A consulta já vinculada no desktop não pode ser reutilizada no celular.
            const options=await label('Consulta vinculada (opcional)').locator('option').all();
            if(viewport.width===1366)await label('Consulta vinculada (opcional)').selectOption({index:1});
            await confirm();
            const row=page.locator('article').filter({hasText:'Receita integrada '+viewport.width});
            await row.getByRole('button',{name:'Registrar baixa'}).click();
            await label('Valor em reais').fill('200,00');
            await click('Confirmar');
            await page.getByText(/excede o saldo disponível/).waitFor();
            await label('Valor em reais').fill('25,00');
            await label('Meio').selectOption('pix');
            await confirm();
            for(const method of ['credito','debito']){
                await row.getByRole('button',{name:'Registrar baixa'}).click();
                await label('Valor em reais').fill('10,00');
                await label('Meio').selectOption(method);await confirm();
            }
            await row.getByRole('button',{name:'Histórico'}).click();
            await page.getByRole('button',{name:'Estornar'}).first().click();
            await label('Valor devolvido em reais').fill('5,00');
            await label('Motivo da devolução').fill('Devolução sintética');
            await label('Confirme a devolução efetiva').selectOption('sim');await confirm();
            await row.getByRole('button',{name:'Retificar local'}).click();
            await label('Motivo').fill('Retificação sintética');
            await label('Local de atendimento').selectOption({index:1});await confirm();
            await click('Contas a pagar');await click('Nova despesa');
            await label('Descrição').fill('Despesa integrada '+viewport.width);
            await label('Valor em reais').fill('40,00');await confirm();
            await page.locator('article').filter({hasText:'Despesa integrada '+viewport.width}).getByRole('button',{name:'Registrar baixa'}).click();
            await label('Valor em reais').fill('20,00');await confirm();
            await click('Relatórios básicos');await page.getByText('Movimentações do período').waitFor();
            await click('Visão geral');
            await page.getByText('Receitas recebidas',{exact:false}).waitFor();
            await page.screenshot({path:path.join(output,'integrado-financeiro-'+viewport.width+'.png'),fullPage:true});
            // Resposta perdida depois de uma confirmação real no servidor.
            await click('Contas a pagar');await click('Nova despesa');
            await label('Descrição').fill('Resposta perdida '+viewport.width);
            await label('Valor em reais').fill('12,00');
            let lost=false;
            await page.route('**/recuperacao/*/retomar',async route=>{
                if(lost)return route.continue();
                lost=true;const response=await route.fetch();assert.equal(response.status(),200);
                await route.abort('failed');
            });
            await click('Confirmar');
            await page.getByRole('button',{name:'Repetir mesma operação'}).waitFor();
            await page.reload();
            await page.getByRole('button',{name:'Operações pendentes'}).click();
            await page.getByRole('button',{name:'Revisar'}).first().click();
            await click('Reconhecer registro');
            await page.getByRole('dialog').waitFor({state:'hidden'});
            await click('Contas a pagar');
            const recovered=page.locator('article').filter({hasText:'Resposta perdida '+viewport.width});
            await recovered.waitFor();
            assert.equal(await recovered.count(),1);
            await context.close();
        }
        const context=await browser.newContext(),page=await context.newPage();
        await page.goto(base+'/login.html');
        await page.locator('#email').fill('secretaria.b3@example.test');
        await page.locator('#senha').fill(password);
        await page.locator('#login-form button[type=submit]').click();
        await page.waitForURL('**/dashboard-secretaria.html');
        const token=await page.evaluate(()=>sessionStorage.getItem('vitalis.clinicToken'));
        assert.ok(token);
        const response=await context.request.get('http://localhost:3000/api/financeiro/v1/capacidade',{headers:{Authorization:'Bearer '+token}});
        assert.equal(response.status(),403);
        await page.goto(base+'/financeiro.html');
        await page.getByText('Financeiro indisponível ou acesso não autorizado.').waitFor();
        assert.equal(await page.locator('#finance-workspace').isVisible(),false);
        await context.close();
    }finally{await browser.close();}
});
