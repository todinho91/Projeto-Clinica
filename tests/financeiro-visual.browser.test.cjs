const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');

test('R4: interface integrada, teclado e resoluções', {
    skip:!process.env.VITALIS_PLAYWRIGHT_MODULE||!process.env.FINANCE_CREDENTIALS,
    timeout:240000
},async()=>{
    const {chromium}=require(process.env.VITALIS_PLAYWRIGHT_MODULE);
    const password=/Senha sintética: (.+)/.exec(await fs.readFile(process.env.FINANCE_CREDENTIALS,'utf8'))[1];
    const output=process.env.FINANCE_SCREENSHOTS||'/tmp/vitalis-r4-visual';
    await fs.mkdir(output,{recursive:true});
    const browser=await chromium.launch({headless:true});
    const context=await browser.newContext({locale:'pt-BR'});
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('requestfailed',r=>errors.push(r.method()+' '+new URL(r.url()).pathname+' '+r.failure()?.errorText));
    const assets=process.env.VITALIS_BROWSER_ASSETS;
    if(assets)await page.route('https://cdn.jsdelivr.net/**',route=>{
        const u=route.request().url();
        const file=u.includes('bootstrap-icons')?'bootstrap-icons/font/bootstrap-icons.min.css':
            u.includes('.js')?'bootstrap/dist/js/bootstrap.bundle.min.js':'bootstrap/dist/css/bootstrap.min.css';
        return route.fulfill({path:path.join(assets,file),contentType:file.endsWith('.js')?'text/javascript':'text/css'});
    });
    const base='http://127.0.0.1:5500';
    const ready=async()=>{
        try{await page.waitForFunction(()=>document.querySelector('#finance-workspace')?.hidden===false &&
            !document.querySelector('#finance-content')?.textContent.includes('Carregando…'));}
        catch(e){console.error('Falha ao carregar',page.url(),(await page.locator('body').innerText()).slice(0,1200),errors);throw e;}
    };
    const tabs=['overview','receber','pagar','movimentos','cobrancas','relatorios','pendentes'];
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
        // O mesmo login e a mesma API sintética servem à comparação com o HTML da R3.
        if(process.env.FINANCE_BEFORE_ROOT){
            const root=path.resolve(process.env.FINANCE_BEFORE_ROOT);
            const before=async route=>{
                const pathname=decodeURIComponent(new URL(route.request().url()).pathname);
                const file=path.resolve(root,'.'+pathname);
                if(!file.startsWith(root+path.sep))return route.abort();
                try{
                    await fs.access(file);
                    const type=file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':
                        file.endsWith('.html')?'text/html':undefined;
                    return await route.fulfill({path:file,...(type?{contentType:type}:{})});
                }
                catch{return route.continue();}
            };
            await page.route(base+'/**',before);
            for(const width of [1366,390]){
                await page.setViewportSize({width,height:900});
                await page.goto(base+'/financeiro.html');await ready();
                for(const tab of tabs){
                    await page.locator('[data-tab="'+tab+'"]').click();await ready();
                    await page.screenshot({path:path.join(output,'antes-'+tab+'-'+width+'.png'),fullPage:true});
                }
            }
            await page.unroute(base+'/**',before);
        }
        for(const width of [360,390,768,1024,1366,1920]){
            await page.setViewportSize({width,height:900});
            await page.goto(base+'/financeiro.html');await ready();
            for(const tab of tabs){
                await page.locator('[data-tab="'+tab+'"]').click();await ready();
                assert.equal(await page.locator('[data-tab="'+tab+'"]').getAttribute('aria-current'),'page');
                const layout=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,viewport:innerWidth}));
                assert.ok(layout.scroll<=layout.viewport,tab+' com rolagem horizontal em '+width+': '+JSON.stringify(layout));
                if([390,1366].includes(width)||tab==='overview')
                    await page.screenshot({path:path.join(output,'depois-'+tab+'-'+width+'.png'),fullPage:true});
            }
            console.log('Resolução validada',width);
        }
        if(process.env.VITALIS_AXE_PATH){
            await page.locator('[data-tab="overview"]').click();await ready();
            await page.addScriptTag({path:process.env.VITALIS_AXE_PATH});
            const violations=await page.evaluate(async()=> (await window.axe.run(document,{
                runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}
            })).violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})));
            assert.deepEqual(violations,[],'Acessibilidade WCAG automatizada');
        }
        await page.locator('[data-tab="receber"]').click();await ready();
        await page.getByRole('button',{name:'Nova receita'}).focus();
        await page.keyboard.press('Enter');
        await page.getByRole('dialog').waitFor();
        assert.ok(await page.evaluate(()=>document.querySelector('dialog').contains(document.activeElement)));
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({state:'hidden'});
        assert.deepEqual(errors,[]);
    }finally{await browser.close();}
});
