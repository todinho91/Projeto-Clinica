const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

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
            let ackRequests=0;
            page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/confirmar-leitura'))ackRequests++;});
            const confirm=async()=>{
                const before=ackRequests;
                await click('Confirmar');
                await page.getByRole('heading',{name:'Resultado da operação'}).waitFor();
                assert.equal(ackRequests,before,'Reconhecimento não pode ocorrer antes da ação explícita');
                await click('Reconhecer registro');
                await page.getByRole('dialog').waitFor({state:'hidden'});
            };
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
            await page.locator('.finance-card').getByText('Receitas recebidas',{exact:true}).waitFor();
            await page.screenshot({path:path.join(output,'integrado-financeiro-'+viewport.width+'.png'),fullPage:true});
            // Perda de resposta após commit de baixa parcial, seguida de recarga e duas abas.
            await click('Contas a receber');await click('Nova receita');
            const title='Recuperação parcial '+viewport.width;
            await label('Descrição').fill(title);await label('Valor em reais').fill('100,00');await confirm();
            const obligation=page.locator('article').filter({hasText:title});
            await obligation.getByRole('button',{name:'Registrar baixa'}).click();
            await label('Valor em reais').fill('25,00');
            let lost=false;
            await page.route('**/recuperacao/*/retomar',async route=>{
                if(lost)return route.continue();
                lost=true;const response=await route.fetch();assert.equal(response.status(),200);
                await route.abort('failed');
            });
            await click('Confirmar');
            await page.getByRole('button',{name:'Repetir mesma operação'}).waitFor();
            await page.reload();
            await page.getByRole('button',{name:'Revisar pendências'}).waitFor();
            await click('Contas a receber');
            await obligation.getByRole('button',{name:'Registrar baixa'}).click();
            await page.getByRole('button',{name:'Revisar pendências'}).waitFor();
            assert.equal(await page.getByRole('dialog').isVisible(),false);
            const storage=await page.evaluate(()=>Object.fromEntries(Object.entries(sessionStorage)));
            const second=await context.newPage();
            await second.addInitScript(values=>{for(const [k,v] of Object.entries(values))sessionStorage.setItem(k,v);},storage);
            await second.goto(base+'/financeiro.html');
            await second.getByRole('button',{name:'Revisar pendências'}).waitFor();
            await second.getByRole('button',{name:'Contas a receber'}).click();
            await second.locator('article').filter({hasText:title}).getByRole('button',{name:'Registrar baixa'}).click();
            assert.equal(await second.getByRole('dialog').isVisible(),false);
            const headers={Authorization:'Bearer '+storage['vitalis.clinicToken']};
            const api='http://localhost:3000/api/financeiro/v1';
            const list=await (await context.request.get(api+'/obrigacoes?natureza=receber&limite=200',{headers})).json();
            const original=list.obrigacoes.find(o=>o.descricao===title);
            assert.equal(original.saldo_centavos,'7500');
            const bypass=await context.request.post(api+'/recuperacao/preparar',{headers,data:{
                id:randomUUID(),tipo:'baixar',dados:{id:original.id,versao:original.versao,
                    valor_centavos:'2500',meio:'pix',efetivado_em:new Date(Date.now()-1000).toISOString()}}});
            assert.equal(bypass.status(),409);assert.equal((await bypass.json()).error,'RECUPERACAO_PENDENTE');
            const moves=await (await context.request.get(api+'/movimentos?limite=200',{headers})).json();
            assert.equal(moves.movimentos.filter(m=>m.obrigacao_id===original.id&&m.tipo==='baixa').length,1);
            await click('Revisar pendências');
            await page.getByRole('button',{name:'Revisar',exact:true}).first().click();
            await page.getByRole('heading',{name:'Resultado da operação'}).waitFor();
            await page.getByText('Valor · R$ 25,00',{exact:true}).waitFor();
            const outstanding=await (await context.request.get(api+'/recuperacao',{headers})).json();
            const confirmed=outstanding.operacoes.find(o=>o.estado==='confirmada');
            assert.ok(confirmed);
            const detail=await (await context.request.get(api+'/recuperacao/'+confirmed.id,{headers})).json();
            assert.equal(detail.reconhecida,false);
            assert.equal(detail.resumo.valor_centavos,'2500');
            const stillBlocked=await context.request.post(api+'/recuperacao/preparar',{headers,data:{
                id:randomUUID(),tipo:'criar',dados:{natureza:'pagar',descricao:'Bloqueada',
                    valor_centavos:'100',competencia:new Date().toISOString().slice(0,10)}}});
            assert.equal(stillBlocked.status(),409);
            await click('Fechar');
            await page.getByRole('button',{name:'Revisar pendências'}).waitFor();
            await click('Revisar pendências');
            await page.getByRole('button',{name:'Revisar',exact:true}).first().click();
            await page.getByRole('heading',{name:'Resultado da operação'}).waitFor();
            await page.screenshot({path:path.join(output,'integrado-resultado-'+viewport.width+'.png'),fullPage:true});
            let acknowledgements=0;
            await page.route('**/recuperacao/*/confirmar-leitura',async route=>{
                acknowledgements++;
                if(acknowledgements===1){
                    const response=await route.fetch();assert.equal(response.status(),200);
                    return route.abort('failed');
                }
                return route.continue();
            });
            await click('Reconhecer registro');
            await page.getByText(/Não foi possível confirmar o reconhecimento/).waitFor();
            await click('Reconhecer registro');
            await page.getByRole('dialog').waitFor({state:'hidden'});
            assert.equal(acknowledgements,2);
            await click('Contas a receber');
            await obligation.getByText(/Saldo R\$ 75,00/).waitFor();
            await obligation.getByRole('button',{name:'Registrar baixa'}).click();
            await label('Valor em reais').fill('25,00');await confirm();
            await obligation.getByText(/Saldo R\$ 50,00/).waitFor();
            await second.reload();
            await second.getByRole('button',{name:'Contas a receber'}).click();
            await second.locator('article').filter({hasText:title}).getByText(/Saldo R\$ 50,00/).waitFor();
            await second.close();
            if(viewport.width===1366){
                const id=randomUUID();
                const prep=await context.request.post(api+'/recuperacao/preparar',{headers,data:{id,tipo:'criar',
                    dados:{natureza:'pagar',descricao:'Reautorização sintética',valor_centavos:'1200',
                        competencia:new Date().toISOString().slice(0,10)}}});
                assert.equal(prep.status(),200);
                const renewed=await browser.newContext(),next=await renewed.newPage();
                await next.goto(base+'/login.html');
                await next.locator('#email').fill('titular.b3@example.test');
                await next.locator('#senha').fill(password);
                await next.locator('#login-form button[type=submit]').click();
                await next.waitForURL('**/consultorio.html');
                await next.goto(base+'/financeiro.html');
                await next.getByRole('button',{name:'Revisar pendências'}).click();
                await next.getByRole('button',{name:'Revisar',exact:true}).click();
                await next.getByText('Descrição · Reautorização sintética').waitFor();
                next.once('dialog',d=>d.accept());
                await next.getByRole('button',{name:'Retomar mesma operação'}).click();
                await next.getByRole('heading',{name:'Resultado da operação'}).waitFor();
                await next.getByRole('button',{name:'Reconhecer registro'}).click();
                await next.getByRole('dialog').waitFor({state:'hidden'});
                await renewed.close();
                // Revogação real exclusivamente no schema descartável criado pelo script.
                assert.ok(process.env.FINANCE_TEST_DB_PASSWORD);
                const mysql=require('../backend/node modules/node_modules/mysql2/promise');
                const db=await mysql.createConnection({host:'127.0.0.1',port:3306,user:'root',
                    password:process.env.FINANCE_TEST_DB_PASSWORD,database:'vitalis_finance_b2_test'});
                try{
                    const [[schema]]=await db.query('SELECT DATABASE() db');
                    assert.equal(schema.db,'vitalis_finance_b2_test');
                    await db.execute("UPDATE usuarios SET auth_versao=auth_versao+1 WHERE email='titular.b3@example.test'");
                }finally{await db.end();}
                assert.equal((await context.request.get(api+'/recuperacao',{headers})).status(),401);
            }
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
