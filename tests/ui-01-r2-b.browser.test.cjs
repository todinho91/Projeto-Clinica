const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');

test('UI-01-R2-B: navegação, guias e evidências sintéticas', {
  skip:!process.env.VITALIS_PLAYWRIGHT_MODULE || !process.env.FINANCE_CREDENTIALS,
  timeout:600000
},async()=>{
  const {chromium}=require(process.env.VITALIS_PLAYWRIGHT_MODULE);
  const core=require('../js/vitalis-client.js');
  const password=/Senha sintética: (.+)/.exec(await fs.readFile(process.env.FINANCE_CREDENTIALS,'utf8'))[1];
  const output=process.env.UI01_SCREENSHOTS;
  assert.ok(output && process.env.VITALIS_BROWSER_ASSETS);
  await fs.mkdir(output,{recursive:true});
  const browser=await chromium.launch({headless:true});
  const report={pages:[],accessibility:[],responsive:[],performance:[],errors:[]};
  const base='http://127.0.0.1:5500';
  async function route(context){
    await context.route('https://cdn.jsdelivr.net/**',r=>{
      const u=new URL(r.request().url());
      const f=u.pathname.endsWith('.woff2')?'bootstrap-icons/font/fonts/bootstrap-icons.woff2':
        u.pathname.endsWith('.woff')?'bootstrap-icons/font/fonts/bootstrap-icons.woff':
        u.pathname.includes('bootstrap-icons')?'bootstrap-icons/font/bootstrap-icons.min.css':
        u.pathname.endsWith('.js')?'bootstrap/dist/js/bootstrap.bundle.min.js':'bootstrap/dist/css/bootstrap.min.css';
      return r.fulfill({path:path.join(process.env.VITALIS_BROWSER_ASSETS,f)});
    });
  }
  async function login(p,email){
    await p.goto(base+'/login.html');
    await p.locator('#email').fill(email);await p.locator('#senha').fill(password);
    await p.locator('#login-form button[type=submit]').click();
    await p.waitForURL(url=>!url.pathname.endsWith('/login.html')&&!url.pathname.endsWith('/index.html'));
  }
  async function dismiss(p){
    const close=p.getByRole('button',{name:'Encerrar tutorial'});
    if(await close.isVisible())await close.click();
  }
  try{
    for(const [role,email] of [['titular','titular.b3@example.test'],['secretaria','secretaria.ui@example.test'],
      ['profissional','profissional.ui@example.test'],['administrador','admin.ui@example.test']]){
      const c=await browser.newContext({viewport:{width:1366,height:768},locale:'pt-BR',bypassCSP:true,
        recordVideo:role==='titular'?{dir:path.join(output,'videos'),size:{width:1366,height:768}}:undefined});
      await route(c);const p=await c.newPage();
      p.on('pageerror',e=>report.errors.push({role,error:e.message}));
      try{
        await login(p,email);
        const clinic=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('vitalis.activeClinic')));
        const pages=[...new Set([core.dashboardForRole(clinic.papel,clinic),...core.workspaceNavigation(clinic).map(x=>x.href),
          ...(role==='titular'?['financeiro.html']:[])])];
        for(const name of pages){
          await p.goto(base+'/'+name,{waitUntil:'networkidle'});
          assert.equal(new URL(p.url()).pathname,'/'+name);
          await p.locator('.premium-hero').waitFor();
          await p.waitForTimeout(250);
          const guide=p.locator('.premium-guide[role=dialog]');
          if(await guide.isVisible()){
            await p.screenshot({path:path.join(output,role+'-'+name+'-guia.png')});
            await p.keyboard.press('Escape');await guide.waitFor({state:'hidden'});
          }
          await p.reload({waitUntil:'networkidle'});await p.waitForTimeout(250);
          assert.equal(await guide.count(),0,'Guia dispensado não deve reaparecer: '+name);
          const help=p.locator('.premium-help').filter({visible:true}).first();
          if(await help.isVisible()){
            await help.click();await p.getByRole('button',{name:'Rever tutorial desta tela'}).click();
            await guide.waitFor();await p.getByRole('button',{name:'Pular',exact:true}).click();
          }
          await p.screenshot({path:path.join(output,role+'-'+name+'-desktop.png'),fullPage:true});
          if(process.env.VITALIS_AXE_PATH){
            await p.addScriptTag({path:process.env.VITALIS_AXE_PATH});
            const violations=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)})));
            report.accessibility.push({role,name,violations});
          }
          for(const width of [320,390,768,1024,1366,1920]){
            await p.setViewportSize({width,height:900});
            const layout=await p.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
            report.responsive.push({role,name,...layout});
            assert.ok(layout.scroll<=width,'Overflow '+role+'/'+name+' '+width);
            if(width===390)await p.screenshot({path:path.join(output,role+'-'+name+'-mobile.png'),fullPage:true});
          }
          await p.setViewportSize({width:1366,height:768});
          report.pages.push({role,name});
        }
        if(role==='titular'){
          await p.goto(base+'/financeiro.html#overview');await p.locator('#finance-workspace').waitFor();
          for(const tab of ['overview','receber','pagar','movimentos','cobrancas','relatorios','pendentes']){
            await p.locator('[data-tab="'+tab+'"]').click();
            await p.waitForFunction(()=>!document.querySelector('#finance-content')?.textContent.includes('Carregando…'));
            await p.waitForTimeout(200);await dismiss(p);
            await p.screenshot({path:path.join(output,'finance-'+tab+'.png'),fullPage:true});
          }
          await p.goto(base+'/consultorio.html');await p.waitForTimeout(300);await dismiss(p);
          await p.locator('.premium-collapse').click();assert.ok(await p.locator('body').evaluate(e=>e.classList.contains('premium-collapsed')));
          await p.locator('.premium-collapse').click();
          const stored=await p.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('vitalis:guide:')));
          assert.ok(stored.length>1);
        }
      }finally{await c.close();}
    }
    const perf=await browser.newContext();await route(perf);
    try{
      const p=await perf.newPage(),cdp=await perf.newCDPSession(p);
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
      for(const [label,origin] of [['R1','http://127.0.0.1:5501'],['R2',base]]){
        for(let i=0;i<5;i++){
          await p.goto(origin+'/login.html',{waitUntil:'load'});
          const ms=await p.evaluate(()=>performance.getEntriesByType('navigation')[0]?.loadEventEnd);
          report.performance.push({label,cpu:4,loadEventEndMs:ms});
        }
      }
    }finally{await perf.close();}
    assert.deepEqual(report.errors,[]);
  }finally{
    await fs.writeFile(path.join(output,'r2-b-report.json'),JSON.stringify(report,null,2));
    await browser.close();
  }
});
