const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');

test('R6: identidade, rolagem e regressão financeira sintética', {
    skip:!process.env.VITALIS_PLAYWRIGHT_MODULE||!process.env.FINANCE_CREDENTIALS,
    timeout:360000
},async()=>{
    const {chromium,firefox}=require(process.env.VITALIS_PLAYWRIGHT_MODULE);
    const password=/Senha sintética: (.+)/.exec(await fs.readFile(process.env.FINANCE_CREDENTIALS,'utf8'))[1];
    const output=process.env.FINANCE_SCREENSHOTS||'/tmp/vitalis-r6';
    await fs.mkdir(output,{recursive:true});
    const browser=await chromium.launch({headless:true,ignoreDefaultArgs:['--hide-scrollbars']});
    const context=await browser.newContext({viewport:{width:1366,height:768},locale:'pt-BR'});
    let db;
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const base='http://127.0.0.1:5500',api='http://localhost:3000/api/financeiro/v1';
    const assets=process.env.VITALIS_BROWSER_ASSETS;
    const installAssets=async pg=>{
        if(assets)await pg.route('https://cdn.jsdelivr.net/**',route=>{
            const u=route.request().url();
            const file=u.includes('.woff2')?'bootstrap-icons/font/fonts/bootstrap-icons.woff2':
                u.includes('.woff')?'bootstrap-icons/font/fonts/bootstrap-icons.woff':
                u.includes('bootstrap-icons')?'bootstrap-icons/font/bootstrap-icons.min.css':
                u.includes('.js')?'bootstrap/dist/js/bootstrap.bundle.min.js':'bootstrap/dist/css/bootstrap.min.css';
            const contentType=file.endsWith('.woff2')?'font/woff2':file.endsWith('.woff')?'font/woff':
                file.endsWith('.js')?'text/javascript':'text/css';
            return route.fulfill({path:path.join(assets,file),contentType});
        });
    };
    await installAssets(page);
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const label=name=>page.getByLabel(name,{exact:true});
    const confirm=async()=>{
        await click('Confirmar');
        await page.getByRole('heading',{name:'Resultado da operação'}).waitFor();
        await click('Reconhecer registro');
        await page.getByRole('dialog').waitFor({state:'hidden'});
    };
    try{
        await page.goto(base+'/login.html');
        await page.evaluate(()=>document.fonts.ready);
        await page.screenshot({path:path.join(output,'01-login.png')});
        await page.locator('#email').fill('titular.b3@example.test');
        await page.locator('#senha').fill(password);
        await page.locator('#login-form button[type=submit]').click();
        await page.waitForURL('**/consultorio.html');
        await page.goto(base+'/select-clinic.html');
        await page.locator('#clinica-select option[value]').first().waitFor({state:'attached'});
        await page.locator('#clinic-form button[type=submit]').click();
        await page.waitForURL('**/consultorio.html');
        await page.evaluate(()=>document.fonts.ready);
        await page.screenshot({path:path.join(output,'02-painel-profissional.png')});
        await page.goto(base+'/financeiro.html');
        await page.locator('.finance-card').first().waitFor();
        const token=await page.evaluate(()=>sessionStorage.getItem('vitalis.clinicToken'));
        const headers={Authorization:'Bearer '+token};
        const get=async endpoint=>{
            const r=await context.request.get(api+endpoint,{headers});
            assert.equal(r.status(),200,endpoint);return r.json();
        };
        const dates=await page.locator('#finance-content input[type=date]').evaluateAll(xs=>xs.map(x=>x.value));
        const period='?'+new URLSearchParams({inicio:dates[0],fim:dates[1]});
        assert.equal(String((await get('/resumo'+period)).corte),'0','Exige banco sintético recém-criado');

        const mysql=require('../backend/node modules/node_modules/mysql2/promise');
        db=await mysql.createConnection({host:'127.0.0.1',port:3306,user:'root',
            password:process.env.FINANCE_TEST_DB_PASSWORD,database:'vitalis_finance_b2_test'});
        const hash=require('node:crypto').createHash;
        const snapshot=async()=>{
            const [[schema]]=await db.query('SELECT DATABASE() db');
            assert.equal(schema.db,'vitalis_finance_b2_test');
            const [tables]=await db.query("SELECT TABLE_NAME name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND LEFT(TABLE_NAME,11)='financeiro_' ORDER BY TABLE_NAME");
            assert.ok(tables.length>=10);
            const result={};
            for(const {name} of tables){
                assert.match(name,/^financeiro_[a-z_]+$/);
                const [rows]=await db.query('SELECT * FROM `'+name+'`');
                const contents=rows.map(r=>JSON.stringify(r)).sort().join('\n');
                result[name]={count:rows.length,sha:hash('sha256').update(contents).digest('hex')};
            }
            return result;
        };
        async function matrix(stage){
            const before=await snapshot(),summaryBefore=await get('/resumo'+period);
            const obligations=await get('/obrigacoes?natureza=receber&limite=200');
            const payable=await get('/obrigacoes?natureza=pagar&limite=200');
            const ledger=await get('/movimentos'+period+'&limite=200');
            await click('Cobranças');
            let mutations=[],external=[];
            const watch=r=>{
                if(r.method()!=='GET')mutations.push(r.url());
                if(!r.url().startsWith(base+'/')&&!r.url().startsWith(api.split('/api/')[0]+'/'))external.push(r.url());
            };
            page.on('request',watch);
            const methods=[['pix','Pix'],['credito','Cartão de crédito'],['debito','Cartão de débito']];
            const states=[['confirmada','Confirmada','positive'],['cancelada','Cancelada','negative'],['expirada','Expirada','neutral']];
            for(const [key,name] of methods)for(const [state,caption,tone] of states){
                await page.getByRole('radio',{name,exact:true}).check();
                await label('Valor em reais').fill('200,00');await click('Simular');
                assert.ok(await page.getByRole('radio',{name,exact:true}).isChecked());
                assert.equal(await label('Valor em reais').inputValue(),'200,00');
                const panel=page.locator('.finance-panel');
                await panel.getByText('Pendente',{exact:true}).waitFor();
                assert.equal(await panel.locator('.finance-badge').getAttribute('data-tone'),'warning');
                await panel.getByText('R$ 200,00 · '+name,{exact:true}).waitFor();
                await panel.getByText('Identificador para auditoria').click();
                assert.match(await panel.locator('details p').innerText(),/^[0-9a-f-]{36}$/);
                const other=methods.find(([k])=>k!==key)[1];
                await page.getByRole('radio',{name:other,exact:true}).check();
                await panel.getByText('R$ 200,00 · '+name,{exact:true}).waitFor();
                await page.getByRole('radio',{name,exact:true}).check();
                await click('Simular '+state);
                await panel.getByText(caption,{exact:true}).waitFor();
                assert.equal(await panel.locator('.finance-badge').getAttribute('data-tone'),tone);
                assert.ok(await page.getByRole('radio',{name,exact:true}).isChecked());
                assert.equal(await panel.getByRole('button').count(),0);
                const contrast=await panel.locator('.finance-badge').evaluate(el=>{
                    const c=getComputedStyle(el),rgb=s=>s.match(/[0-9.]+/g).slice(0,3).map(Number);
                    const lum=a=>a.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
                        .reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
                    const a=lum(rgb(c.color)),b=lum(rgb(c.backgroundColor));return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
                });
                assert.ok(contrast>=4.5);
                if(stage==='preenchido')await page.screenshot({path:path.join(output,'b-'+key+'-'+state+'.png'),fullPage:true});
            }
            page.off('request',watch);
            assert.deepEqual(mutations,[]);assert.deepEqual(external,[]);
            assert.deepEqual(await get('/resumo'+period),summaryBefore);
            assert.deepEqual(await get('/obrigacoes?natureza=receber&limite=200'),obligations);
            assert.deepEqual(await get('/obrigacoes?natureza=pagar&limite=200'),payable);
            assert.deepEqual(await get('/movimentos'+period+'&limite=200'),ledger);
            assert.deepEqual(await snapshot(),before,'Simulação alterou tabelas financeiras');
            console.log('R6 matriz',stage,'9 transições sem alteração de tabelas financeiras');
        }
        if(process.env.FINANCE_BEFORE_ROOT){
            const oldHtml=await fs.readFile(path.join(process.env.FINANCE_BEFORE_ROOT,'financeiro.html'),'utf8');
            const oldCss=await fs.readFile(path.join(process.env.FINANCE_BEFORE_ROOT,'css/financeiro.css'),'utf8');
            // Renderiza a marca e o CSS anteriores sobre os mesmos dados e a mesma sessão.
            await page.evaluate(({oldHtml,oldCss})=>{
                const header=document.querySelector('.finance-top');
                window.r6OriginalHeader=header.cloneNode(true);
                header.replaceWith(document.importNode(new DOMParser().parseFromString(oldHtml,'text/html').querySelector('.finance-top'),true));
                document.querySelector('link[href="css/financeiro.css"]').disabled=true;
                const style=document.createElement('style');style.id='r6-before-css';style.textContent=oldCss;document.head.append(style);
                document.documentElement.classList.remove('finance-document');
            },{oldHtml,oldCss});
            await page.screenshot({path:path.join(output,'00-antes.png')});
            await page.evaluate(()=>{
                document.querySelector('.finance-top').replaceWith(window.r6OriginalHeader);
                delete window.r6OriginalHeader;
                document.querySelector('link[href="css/financeiro.css"]').disabled=false;
                document.getElementById('r6-before-css').remove();
                document.documentElement.classList.add('finance-document');
            });
        }
        const icon=await context.newPage();
        await icon.goto(base+'/img/icons8-blue-heart-96.png');
        await icon.locator('img').screenshot({path:path.join(output,'03-favicon.png')});await icon.close();
        const empty=await get('/resumo'+period);
        for(const v of Object.values(empty.competencia_e_caixa))assert.equal(v,'0');
        assert.equal(empty.saldo_periodo,'0');assert.equal(empty.saldo_caixa,'0');
        await matrix('vazio');
        await click('Contas a receber');await click('Nova receita');
        await label('Descrição').fill('Consulta psicológica');
        await label('Valor em reais').fill('200,00');
        await click('Buscar consultas');
        await label('Consulta vinculada (opcional)').locator('option').nth(1).waitFor({state:'attached'});
        await label('Consulta vinculada (opcional)').selectOption({index:1});
        await confirm();
        const row=page.locator('article').filter({hasText:'Consulta psicológica'});
        for(const [method,amount] of [['pix','50,00'],['credito','100,00'],['debito','50,00']]){
            await row.getByRole('button',{name:'Registrar baixa'}).click();
            await label('Valor em reais').fill(amount);await label('Meio').selectOption(method);await confirm();
        }
        await click('Contas a pagar');await click('Nova despesa');
        await label('Descrição').fill('Material de escritório');await label('Valor em reais').fill('80,00');await confirm();
        await page.locator('article').filter({hasText:'Material de escritório'}).getByRole('button',{name:'Registrar baixa'}).click();
        await label('Meio').selectOption('pix');await confirm();
        const paid=await get('/resumo'+period);
        assert.equal(paid.saldo_periodo,'12000');
        assert.equal(paid.competencia_e_caixa.receitas_recebidas,'20000');
        const rec=await get('/obrigacoes?natureza=receber&limite=200');
        const pay=await get('/obrigacoes?natureza=pagar&limite=200');
        assert.equal(rec.obrigacoes.find(o=>o.descricao==='Consulta psicológica').estado,'quitada');
        assert.equal(pay.obrigacoes.find(o=>o.descricao==='Material de escritório').estado,'quitada');
        await click('Contas a receber');
        await row.getByRole('button',{name:'Histórico'}).click();
        await page.getByRole('button',{name:'Estornar'}).nth(1).click();
        await label('Valor devolvido em reais').fill('20,00');
        await label('Motivo da devolução').fill('Estorno sintético');
        await label('Confirme a devolução efetiva').selectOption('sim');await confirm();
        const summary=await get('/resumo'+period);
        assert.equal(String(summary.corte),'7');
        assert.equal(summary.saldo_periodo,'10000');assert.equal(summary.saldo_caixa,'10000');
        const expected={receitas_recebidas:'18000',despesas_pagas:'8000',a_receber:'2000',a_pagar:'0',
            receitas_previstas:'20000',despesas_previstas:'8000',vencidas:'0'};
        for(const [k,v] of Object.entries(expected))assert.equal(summary.competencia_e_caixa[k],v,k);
        assert.deepEqual(summary.receitas_por_meio,{pix:'5000',cartao_credito:'8000',cartao_debito:'5000'});
        const ledger=await get('/movimentos'+period+'&limite=200');
        assert.deepEqual(ledger.movimentos.map(m=>[m.tipo,m.direcao,m.modalidade_cartao?'cartao_'+m.modalidade_cartao:m.meio,m.valor_centavos]),[
            ['baixa','entrada','pix','5000'],['baixa','entrada','cartao_credito','10000'],
            ['baixa','entrada','cartao_debito','5000'],['baixa','saida','pix','8000'],
            ['estorno','saida','cartao_credito','2000']
        ]);
        const recAfter=await get('/obrigacoes?natureza=receber&limite=200');
        const obligation=recAfter.obrigacoes.find(o=>o.descricao==='Consulta psicológica');
        assert.equal(obligation.estado,'parcial');assert.equal(obligation.saldo_centavos,'2000');
        const history=await get('/obrigacoes/'+obligation.id+'/historico?limite=50');
        assert.equal(history.eventos.length,5);
        const [[reversal]]=await db.query("SELECT original_id FROM financeiro_movimentos WHERE tipo='estorno'");
        assert.ok(reversal.original_id);
        const tables=await snapshot();
        assert.equal(tables.financeiro_movimentos.count,5);
        assert.equal(tables.financeiro_eventos.count,7);
        await click('Visão geral');
        await page.locator('.finance-card').first().waitFor();
        await page.screenshot({path:path.join(output,'03-financeiro-desktop.png')});
        await page.screenshot({path:path.join(output,'04-dashboard.png'),fullPage:true});
        await click('Movimentações');await page.getByRole('heading',{name:'Movimentações',exact:true}).waitFor();
        await page.screenshot({path:path.join(output,'05-movimentacoes.png'),fullPage:true});
        await click('Relatórios básicos');await page.getByText('Movimentações do período').waitFor();
        await matrix('preenchido');
        console.log('R6 A: 7 eventos, 5 movimentos, caixa 10000, saldo a receber 2000 centavos.');
        await click('Contas a receber');await row.getByRole('button',{name:'Histórico'}).click();
        await page.getByRole('heading',{name:/Histórico da obrigação/}).waitFor();
        await page.setViewportSize({width:320,height:400});
        const dialog=page.getByRole('dialog');
        const measure=await dialog.evaluate(e=>({height:e.clientHeight,scroll:e.scrollHeight}));
        assert.ok(measure.scroll>measure.height,'Histórico deve rolar em viewport reduzido');
        await dialog.evaluate(e=>{e.scrollTop=e.scrollHeight;});
        assert.ok(await dialog.evaluate(e=>e.scrollTop)>0);
        await page.screenshot({path:path.join(output,'06-historico-rolagem.png')});
        await click('Fechar');await page.setViewportSize({width:1366,height:768});
        await click('Nova receita');
        await page.screenshot({path:path.join(output,'07-modal.png')});
        await label('Descrição').fill('Recuperação R6');await label('Valor em reais').fill('100,00');await confirm();
        const recoveryRow=page.locator('article').filter({hasText:'Recuperação R6'});
        await recoveryRow.getByRole('button',{name:'Registrar baixa'}).click();
        await label('Valor em reais').fill('25,00');
        let lost=false;
        await page.route('**/recuperacao/*/retomar',async route=>{
            if(lost)return route.continue();
            lost=true;const response=await route.fetch();assert.equal(response.status(),200);
            return route.abort('failed');
        });
        await click('Confirmar');await page.getByRole('button',{name:'Repetir mesma operação'}).waitFor();
        await page.reload();await page.getByRole('button',{name:'Revisar pendências'}).waitFor();
        await page.screenshot({path:path.join(output,'08-pendencias.png')});
        const storage=await page.evaluate(()=>Object.fromEntries(Object.entries(sessionStorage)));
        const second=await context.newPage();
        await second.addInitScript(v=>{for(const [k,x] of Object.entries(v))sessionStorage.setItem(k,x);},storage);
        await second.goto(base+'/financeiro.html');
        await second.getByRole('button',{name:'Revisar pendências'}).waitFor();
        await second.getByRole('button',{name:'Contas a receber'}).click();
        await second.locator('article').filter({hasText:'Recuperação R6'}).getByRole('button',{name:'Registrar baixa'}).click();
        assert.equal(await second.getByRole('dialog').isVisible(),false);
        const current=(await get('/obrigacoes?natureza=receber&limite=200')).obrigacoes.find(o=>o.descricao==='Recuperação R6');
        assert.equal(current.saldo_centavos,'7500');
        await click('Revisar pendências');await page.getByRole('button',{name:'Revisar',exact:true}).first().click();
        await page.getByRole('heading',{name:'Resultado da operação'}).waitFor();
        await page.getByText('Valor · R$ 25,00',{exact:true}).waitFor();
        await page.screenshot({path:path.join(output,'08-recuperacao.png')});
        let acknowledgements=0;
        await page.route('**/recuperacao/*/confirmar-leitura',async route=>{
            if(++acknowledgements===1){const response=await route.fetch();assert.equal(response.status(),200);return route.abort('failed');}
            return route.continue();
        });
        await click('Reconhecer registro');await page.getByText(/Não foi possível confirmar o reconhecimento/).waitFor();
        await click('Reconhecer registro');await dialog.waitFor({state:'hidden'});assert.equal(acknowledgements,2);
        await click('Contas a receber');await recoveryRow.getByText(/Saldo R\$ 75,00/).waitFor();
        await recoveryRow.getByRole('button',{name:'Registrar baixa'}).click();
        await label('Valor em reais').fill('25,00');await confirm();
        await recoveryRow.getByText(/Saldo R\$ 50,00/).waitFor();
        const moves=(await get('/movimentos'+period+'&limite=200')).movimentos.filter(m=>m.obrigacao_id===current.id&&m.tipo==='baixa');
        assert.equal(moves.length,2);assert.ok(moves.every(m=>m.valor_centavos==='2500'));
        await second.close();
        console.log('R6 C: resposta perdida, bloqueio entre abas, reconhecimento idempotente, saldo 5000 centavos.');
        await click('Visão geral');await page.locator('.finance-card').first().waitFor();
        const axe=async pg=>{
            if(!process.env.VITALIS_AXE_PATH)throw Error('axe-core obrigatório');
            await pg.addScriptTag({path:process.env.VITALIS_AXE_PATH});
            const violations=await pg.evaluate(async()=> (await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>({id:v.id,impact:v.impact})));
            assert.deepEqual(violations,[]);
        };
        await axe(page);
        for(const [width,height] of [[320,568],[375,667],[390,844],[768,1024],[1366,768],[1920,1080]]){
            const mobile=width<=390;
            const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,isMobile:mobile,hasTouch:mobile,locale:'pt-BR'});
            await ctx.addInitScript(v=>{if(location.origin==='http://127.0.0.1:5500')for(const [k,x] of Object.entries(v))sessionStorage.setItem(k,x);},storage);
            const pg=await ctx.newPage();await installAssets(pg);
            await pg.goto(base+'/financeiro.html');await pg.locator('.finance-card').first().waitFor();
            const layout=await pg.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,
                logo:document.querySelector('.finance-brand-mark img').naturalWidth,
                color:getComputedStyle(document.documentElement).scrollbarColor,
                favicon:document.querySelector('link[rel=icon]').getAttribute('href')}));
            assert.ok(layout.scroll<=layout.width,'Overflow '+width);assert.ok(layout.logo>0);
            assert.match(layout.color,/rgb\(22, 119, 255\)/);assert.match(layout.favicon,/icons8-blue-heart-96.png/);
            await pg.screenshot({path:path.join(output,'responsivo-'+width+'.png'),fullPage:true});
            for(const name of ['Contas a receber','Contas a pagar','Movimentações','Cobranças','Relatórios básicos','Operações pendentes']){
                await pg.getByRole('button',{name,exact:true}).click();
                const dimensions=await pg.evaluate(()=>[innerWidth,document.documentElement.scrollWidth]);
                assert.ok(dimensions[1]<=dimensions[0],'Overflow '+width+' '+name);
            }
            await pg.getByRole('button',{name:'Contas a receber'}).click();
            await pg.getByRole('button',{name:'Nova receita'}).click();
            assert.match(await pg.getByRole('dialog').evaluate(e=>getComputedStyle(e).scrollbarColor),/rgb\(22, 119, 255\)/);
            await pg.keyboard.press('Tab');
            assert.ok(await pg.evaluate(()=>document.activeElement?.matches(':focus-visible'))||mobile);
            await ctx.close();
            console.log('R6 responsivo',width,height,mobile?'toque':'desktop');
        }
        const chrome=await chromium.launch({channel:'chrome',headless:true,ignoreDefaultArgs:['--hide-scrollbars']});
        try{
            const c=await chrome.newContext();await c.addInitScript(v=>{if(location.origin==='http://127.0.0.1:5500')for(const [k,x] of Object.entries(v))sessionStorage.setItem(k,x);},storage);
            const f=await c.newPage();await f.goto(base+'/financeiro.html');await f.locator('.finance-card').first().waitFor();
            assert.match(await f.evaluate(()=>getComputedStyle(document.documentElement).scrollbarColor),/rgb\(22, 119, 255\)/);
            assert.ok(await f.locator('.finance-brand-mark img').evaluate(e=>e.naturalWidth)>0);
            await c.close();
        }finally{await chrome.close();}
        const ff=await firefox.launch({headless:true});
        try{
            const c=await ff.newContext();await c.addInitScript(v=>{if(location.origin==='http://127.0.0.1:5500')for(const [k,x] of Object.entries(v))sessionStorage.setItem(k,x);},storage);
            const f=await c.newPage();await f.goto(base+'/financeiro.html');await f.locator('.finance-card').first().waitFor();
            assert.match(await f.evaluate(()=>getComputedStyle(document.documentElement).scrollbarColor),/rgb\(22, 119, 255\)/);
            await f.getByRole('button',{name:'Contas a receber'}).click();await f.getByRole('button',{name:'Nova receita'}).click();
            assert.match(await f.getByRole('dialog').evaluate(e=>getComputedStyle(e).scrollbarColor),/rgb\(22, 119, 255\)/);
            await c.close();
        }finally{await ff.close();}
        assert.deepEqual(errors,[]);
    }finally{if(db)await db.end();await browser.close();}
});
