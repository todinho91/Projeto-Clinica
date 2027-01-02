const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');

test('R5: cenário financeiro isolado e matriz de nove simulações', {
    skip:!process.env.VITALIS_PLAYWRIGHT_MODULE||!process.env.FINANCE_CREDENTIALS,
    timeout:240000
},async()=>{
    const {chromium}=require(process.env.VITALIS_PLAYWRIGHT_MODULE);
    const password=/Senha sintética: (.+)/.exec(await fs.readFile(process.env.FINANCE_CREDENTIALS,'utf8'))[1];
    const output=process.env.FINANCE_SCREENSHOTS||'/tmp/vitalis-r5';
    await fs.mkdir(output,{recursive:true});
    const browser=await chromium.launch({headless:true});
    const context=await browser.newContext({viewport:{width:1366,height:768},locale:'pt-BR'});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const base='http://127.0.0.1:5500',api='http://localhost:3000/api/financeiro/v1';
    const assets=process.env.VITALIS_BROWSER_ASSETS;
    if(assets)await page.route('https://cdn.jsdelivr.net/**',route=>{
        const u=route.request().url();
        const file=u.includes('bootstrap-icons')?'bootstrap-icons/font/bootstrap-icons.min.css':
            u.includes('.js')?'bootstrap/dist/js/bootstrap.bundle.min.js':'bootstrap/dist/css/bootstrap.min.css';
        return route.fulfill({path:path.join(assets,file),contentType:file.endsWith('.js')?'text/javascript':'text/css'});
    });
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
        await page.locator('#email').fill('titular.b3@example.test');
        await page.locator('#senha').fill(password);
        await page.locator('#login-form button[type=submit]').click();
        await page.waitForURL('**/consultorio.html');
        await page.goto(base+'/select-clinic.html');
        await page.locator('#clinica-select option[value]').first().waitFor({state:'attached'});
        await page.locator('#clinic-form button[type=submit]').click();
        await page.waitForURL('**/consultorio.html');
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
        await click('Visão geral');await page.locator('.finance-card').first().waitFor();
        await page.screenshot({path:path.join(output,'r5-cenario-financeiro.png'),fullPage:true});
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
            await label('Valor em reais').fill('10,00');await click('Simular');
            assert.equal(await page.getByRole('radio',{name,exact:true}).isChecked(),true);
            const panel=page.locator('.finance-panel');
            await panel.getByText('Pendente',{exact:true}).waitFor();
            assert.equal(await panel.locator('.finance-badge').getAttribute('data-tone'),'warning');
            await panel.getByText('R$ 10,00 · '+name,{exact:true}).waitFor();
            await panel.getByText('Identificador para auditoria').click();
            const id=await panel.locator('details p').innerText();
            assert.match(id,/^[0-9a-f-]{36}$/);
            // Uma alteração no formulário não modifica o resumo já criado.
            const other=methods.find(([k])=>k!==key)[1];
            await page.getByRole('radio',{name:other,exact:true}).check();
            await panel.getByText('R$ 10,00 · '+name,{exact:true}).waitFor();
            await page.getByRole('radio',{name,exact:true}).check();
            await click('Simular '+state);
            await panel.getByText(caption,{exact:true}).waitFor();
            assert.equal(await panel.locator('.finance-badge').getAttribute('data-tone'),tone);
            assert.equal(await page.getByRole('radio',{name,exact:true}).isChecked(),true);
            assert.equal(await panel.getByRole('button').count(),0);
            const contrast=await panel.locator('.finance-badge').evaluate(el=>{
                const c=getComputedStyle(el),rgb=s=>s.match(/[\d.]+/g).slice(0,3).map(Number);
                const lum=a=>a.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
                    .reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
                const a=lum(rgb(c.color)),b=lum(rgb(c.backgroundColor));return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
            });
            assert.ok(contrast>=4.5,state+' contraste '+contrast);
            await page.screenshot({path:path.join(output,'r5-'+key+'-'+state+'.png'),fullPage:true});
        }
        for(const [width,height] of [[1366,768],[1920,1080],[768,1024],[390,844],[360,800]]){
            await page.setViewportSize({width,height});
            const layout=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
            assert.ok(layout.scroll<=layout.width,'Overflow '+width);
            await page.getByRole('radio',{name:'Pix',exact:true}).focus();
            await page.keyboard.press('Tab');
            assert.equal(await page.evaluate(()=>document.activeElement?.matches(':focus-visible')),true);
            const buttons=page.locator('.finance-panel .finance-actions');
            await click('Simular');
            await buttons.waitFor();
            const boxes=await buttons.getByRole('button').evaluateAll(xs=>xs.map(x=>{const r=x.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};}));
            assert.equal(boxes.length,3);
            for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
                const a=boxes[i],b=boxes[j];
                assert.ok(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y,'Ações sobrepostas');
            }
            await page.screenshot({path:path.join(output,'r5-responsivo-'+width+'.png'),fullPage:true});
        }
        page.off('request',watch);
        assert.deepEqual(mutations,[],'Simulação não pode enviar operações');
        assert.deepEqual(external,[],'Simulação não pode chamar provedores');
        assert.deepEqual(await get('/resumo'+period),summary);
        assert.deepEqual(await get('/movimentos'+period+'&limite=200'),ledger);
        assert.deepEqual(errors,[]);
        console.log('R5: corte 7, cinco movimentos, saldo 10000 centavos e nove simulações sem efeito financeiro.');
    }finally{await browser.close();}
});
