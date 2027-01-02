const { test }=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const core=require('../js/vitalis-client.js');

test('UI-01-R1: perfis autenticados, entrada, gráficos e acessibilidade', {
  skip:!process.env.VITALIS_PLAYWRIGHT_MODULE||!process.env.FINANCE_CREDENTIALS,
  timeout:600000
},async()=>{
  const {chromium,firefox}=require(process.env.VITALIS_PLAYWRIGHT_MODULE);
  const output=process.env.UI01_SCREENSHOTS, assets=process.env.VITALIS_BROWSER_ASSETS;
  const credentials=await fs.readFile(process.env.FINANCE_CREDENTIALS,'utf8');
  const password=/Senha sintética: (.+)/.exec(credentials)[1];
  const base='http://127.0.0.1:5500', previous=process.env.UI01_BEFORE_URL;
  const observations={profiles:[],accessibility:[],performance:[],responsive:[],limitations:[]};
  await fs.mkdir(output,{recursive:true});
  async function routes(c){
    await c.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
    await c.route('https://cdn.jsdelivr.net/**',r=>{
      const u=new URL(r.request().url());
      const f=u.pathname.endsWith('.woff2')?'bootstrap-icons/font/fonts/bootstrap-icons.woff2':
        u.pathname.endsWith('.woff')?'bootstrap-icons/font/fonts/bootstrap-icons.woff':
        u.pathname.includes('bootstrap-icons')?'bootstrap-icons/font/bootstrap-icons.min.css':
        u.pathname.endsWith('.js')?'bootstrap/dist/js/bootstrap.bundle.min.js':'bootstrap/dist/css/bootstrap.min.css';
      return r.fulfill({path:path.join(assets,f),contentType:f.endsWith('.css')?'text/css':f.endsWith('.js')?'text/javascript':f.endsWith('.woff')?'font/woff':'font/woff2'});
    });
  }
  const browser=await chromium.launch({headless:true});
  async function audit(page,name){
    await page.addScriptTag({path:process.env.VITALIS_AXE_PATH});
    const violations=await page.evaluate(async()=>(await axe.run(document,{
      runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}
    })).violations.map(v=>({id:v.id,impact:v.impact,targets:v.nodes.map(n=>n.target)})));
    observations.accessibility.push({page:name,violations});
    return violations;
  }
  try{
    // Páginas públicas e estados de acesso disponíveis sem credenciais.
    const publicContext=await browser.newContext({viewport:{width:1366,height:768},bypassCSP:true});
    await routes(publicContext);
    try{
      const p=await publicContext.newPage();
      for(const name of ['register.html','cadastro-profissional.html','aceitar-convite.html','confirmacao-consulta.html']){
        await p.goto(base+'/'+name,{waitUntil:'networkidle'});
        await audit(p,'publico/'+name);
        await p.screenshot({path:path.join(output,'r1-publico-'+name+'.png'),fullPage:true});
      }
    }finally{await publicContext.close();}
    for(const [role,email] of [
      ['titular','titular.b3@example.test'],['secretaria','secretaria.ui@example.test'],
      ['profissional','profissional.ui@example.test'],['administrador','admin.ui@example.test'],
      ['paciente','paciente.ui@example.test']
    ]){
      const c=await browser.newContext({viewport:{width:1366,height:768},locale:'pt-BR',bypassCSP:true});
      await routes(c);
      const p=await c.newPage();
      try{
        await p.goto(base+'/');
        await p.waitForURL('**/login.html');
        if(role==='titular'){
          await p.screenshot({path:path.join(output,'r1-login.png')});
          await audit(p,'login');
        }
        await p.locator('#email').fill(email);await p.locator('#senha').fill(password);
        await p.locator('#login-form button[type=submit]').click();
        const home=role==='titular'?'consultorio.html':role==='profissional'?'dashboard-medico.html':
          role==='paciente'?'dashboard-paciente.html':'dashboard-secretaria.html';
        await p.waitForURL('**/'+home,{timeout:30000});
        const clinic=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('vitalis.activeClinic')));
        assert.ok(clinic);
        const pages=[...new Set([home,...core.workspaceNavigation(clinic).map(x=>x.href)])];
        if(role==='titular')pages.push('financeiro.html');
        observations.profiles.push({role,pages});
        for(const name of pages){
          await p.goto(base+'/'+name,{waitUntil:'domcontentloaded'});
          assert.equal(new URL(p.url()).pathname,'/'+name);
          await p.waitForLoadState('networkidle',{timeout:20000});
          if(name==='financeiro.html'){
            await p.locator('.finance-cash-hero').waitFor();
            assert.equal(await p.locator('.finance-donut').count(),1);
            assert.match(await p.locator('.finance-cash-hero').innerText(),/100,00/);
            assert.match(await p.locator('.finance-donut-body').innerText(),/Pix/);
          }
          await p.screenshot({path:path.join(output,'r1-'+role+'-'+name+'.png'),fullPage:true});
          const violations=await audit(p,role+'/'+name);

          for(const [width,height] of [[320,568],[375,667],[390,844],[768,1024],[1024,768],[1366,768],[1920,1080]]){
            await p.setViewportSize({width,height});
            const size=await p.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
            observations.responsive.push({role,page:name,...size});

          }
          await p.setViewportSize({width:1366,height:768});
        }
        await p.goto(base+'/login.html');
        await p.goto(base+'/index.html');await p.waitForURL('**/login.html');
      }finally{await c.close();}
    }
    // Vídeo curto de foco e hover, sem registrar credenciais ou login.
    const videoContext=await browser.newContext({viewport:{width:1366,height:768},
      recordVideo:{dir:path.join(output,'videos'),size:{width:1366,height:768}}});
    await routes(videoContext);
    try{
      const p=await videoContext.newPage();await p.goto(base+'/login.html');
      await p.locator('#email').fill('titular.b3@example.test');await p.locator('#senha').fill(password);
      await p.locator('#login-form button[type=submit]').click();await p.waitForURL('**/consultorio.html');
      await p.goto(base+'/financeiro.html');await p.locator('.finance-cash-hero').waitFor();
      for(const tab of ['Contas a receber','Cobranças','Visão geral']){
        const b=p.getByRole('button',{name:tab,exact:true});await b.hover();await p.waitForTimeout(450);
        await b.click();await p.waitForTimeout(450);
      }
    }finally{await videoContext.close();}
    // Comparação autenticada com a UI-01 anterior, no mesmo banco sintético.
    const old=await browser.newContext({viewport:{width:1366,height:768},locale:'pt-BR',bypassCSP:true});
    await routes(old);
    try{
      const p=await old.newPage();await p.goto(previous+'/login.html');
      await p.locator('#email').fill('titular.b3@example.test');await p.locator('#senha').fill(password);
      await p.locator('#login-form button[type=submit]').click();await p.waitForURL('**/consultorio.html');
      await p.goto(previous+'/financeiro.html');await p.locator('.finance-card').first().waitFor();
      await p.screenshot({path:path.join(output,'r1-antes-financeiro-autenticado.png'),fullPage:true});
    }finally{await old.close();}
    for(const [label,origin] of [['antes',previous],['depois',base]]){
      const c=await browser.newContext();await routes(c);
      const p=await c.newPage(),cdp=await c.newCDPSession(p);
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
      for(let i=0;i<5;i++){
        const start=Date.now();await p.goto(origin+'/login.html',{waitUntil:'load'});
        observations.performance.push({label,cpu:4,ms:Date.now()-start});
      }
      await c.close();
    }
    const ff=await firefox.launch({headless:true});
    try{const c=await ff.newContext();await routes(c);const p=await c.newPage();
      await p.goto(base+'/');await p.waitForURL('**/login.html');assert.ok(await p.locator('#login-form').isVisible());await c.close();
    }finally{await ff.close();}
    assert.deepEqual(observations.accessibility.filter(x=>x.violations.length),[],'Acessibilidade global');
    assert.deepEqual(observations.responsive.filter(x=>x.scroll>x.width),[],'Overflow global');
    observations.limitations.push('Chrome comercial e hardware físico exigem homologação local. Evolução temporal indisponível no resumo da API.');
  }finally{
    await fs.writeFile(path.join(output,'r1-observacoes.json'),JSON.stringify(observations,null,2));
    await browser.close();
  }
});
