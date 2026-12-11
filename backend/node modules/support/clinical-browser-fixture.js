// Only loaded by the guarded synthetic CI integration test, never by server.js.
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const project=path.resolve(__dirname,'../../..');
const origin='http://127.0.0.1:3000';
const clinicalPage='/prontuario-experimental.html';
const CSP="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
function mountStatic(app){
    // Whitelist only the files required for the clinical screen, never expose the repo or uploads.
    for(const file of ['prontuario-experimental.html','dashboard-secretaria.html','css/dashboard.css','css/prontuario-experimental.css','css/style.css','js/prontuario-experimental.js','js/vitalis-client.js','js/main.js']){
        app.get('/'+file,(req,res)=>{
            res.set({'Content-Security-Policy':CSP,'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff',
                'Cache-Control':'no-store, private, max-age=0','Referrer-Policy':'no-referrer'});
            res.sendFile(path.join(project,file));
        });
    }
    app.get('/__browser-bootstrap',(req,res)=>res.set('Cache-Control','no-store').type('html').send('<!doctype html><html lang="pt-BR"><title>Fixture sintética</title><body>Fixture</body></html>'));
}
async function runBrowser({setup,doctor,secretary,clinicA,clinicB,clinicOwn,ap,apB,apOwn,apOther,discardAp,patientOwn,password}){
    const playwright=require(process.env.CLINICAL_PLAYWRIGHT_MODULE);
    const browser=await playwright.chromium.launch({headless:true});
    const artifacts=path.join(process.env.RUNNER_TEMP,'vitalis-clinical-visual');
    await fs.mkdir(artifacts,{recursive:true});
    const contexts=[];
    async function context(viewport){
        const c=await browser.newContext({viewport,serviceWorkers:'block'});
        contexts.push(c);return c;
    }
    async function login(c,email,clinic){
        const response=await c.request.post(origin+'/api/auth/login',{data:{email,senha:password}});
        assert.equal(response.status(),200,'login sintético');
        const identity=await response.json();
        const selected=await c.request.post(origin+'/api/auth/select-clinic',{headers:{Authorization:'Bearer '+identity.token},data:{clinica_id:clinic}});
        assert.equal(selected.status(),200,'seleção de clínica sintética');
        return {identity,clinic:await selected.json()};
    }
    async function openSession(c,session){
        const p=await c.newPage();
        await p.goto(origin+'/__browser-bootstrap');
        await p.evaluate(({identity,clinic})=>{
            sessionStorage.setItem('vitalis.identityToken',identity.token);
            sessionStorage.setItem('vitalis.clinicToken',clinic.token);
            sessionStorage.setItem('vitalis.activeClinic',JSON.stringify(clinic.clinica));
            sessionStorage.setItem('vitalis.user',JSON.stringify(identity.usuario));
            sessionStorage.setItem('vitalis.clinics',JSON.stringify(identity.clinicas));
        },session);
        const response=await p.goto(origin+clinicalPage);
        assert.equal(response.headers()['x-frame-options'],'DENY');
        assert.match(response.headers()['content-security-policy'],/frame-ancestors 'none'/);
        assert.match(response.headers()['cache-control'],/no-store/);
        return p;
    }
    const waitStatus=(p,text)=>p.waitForFunction(t=>document.getElementById('status').textContent.includes(t),text,{timeout:15000});
    const waitVersion=(p,n)=>p.waitForFunction(n=>document.getElementById('estado').textContent.endsWith('versão '+n)&&
        !document.getElementById('consulta').disabled,n,{timeout:15000});
    const waitEnabled=(p,id)=>p.waitForFunction(id=>!document.getElementById(id).disabled&&!document.getElementById(id).hidden,id,{timeout:15000});
    const click=async(p,id)=>{await waitEnabled(p,id);await p.locator('#'+id).click();};
    const checkLayout=async p=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true,'sem rolagem horizontal');
    const resetScroll=async p=>{await p.evaluate(()=>{document.documentElement.scrollTop=0;document.body.scrollTop=0;window.scrollTo({top:0,left:0,behavior:'instant'});});await p.waitForFunction(()=>window.scrollY===0);};
    const noNarrativeInStorage=async(p,marker)=>assert.equal(await p.evaluate(m=>JSON.stringify([Object.entries(sessionStorage),Object.entries(localStorage),location.href]).includes(m),marker),false);
    try{
        const unauth=await context({width:1366,height:768});
        const naked=await unauth.newPage();
        await naked.goto(origin+clinicalPage);
        await waitStatus(naked,'Acesso restrito');
        assert.equal(await naked.locator('#workspace').isVisible(),false);
        const frame=await unauth.newPage();await frame.goto(origin+'/__browser-bootstrap');
        await frame.evaluate(src=>{const i=document.createElement('iframe');i.src=src;document.body.append(i);},origin+clinicalPage);
        await frame.waitForFunction(()=>document.querySelector('iframe')?.contentDocument===null,null,{timeout:10000});
        await unauth.close();
        const staff=await context({width:360,height:800});
        const staffPage=await openSession(staff,await login(staff,'secretaria@example.test',clinicA));
        await staffPage.locator('#access-notice').getByText('O prontuário é restrito ao profissional responsável').waitFor({timeout:15000});
        assert.match(new URL(staffPage.url()).pathname,/dashboard-secretaria\.html$/,'secretaria redirecionada ao painel autorizado');
        assert.equal(await staffPage.locator('#workspace').isVisible(),false);
        await staff.close();
        // The same verified physician works in their autonomous practice as well as clinics.
        // The practice has two synthetic locations; location-to-appointment attribution is
        // deliberately not asserted here because the appointment schema does not yet model it.
        const ownerContext=await context({width:360,height:800});
        const ownerSession=await login(ownerContext,'medico-a@example.test',clinicOwn);
        const ownerAuth={Authorization:'Bearer '+ownerSession.clinic.token};
        const locations=await ownerContext.request.get(origin+'/api/consultorio/contexto',{headers:ownerAuth});
        assert.equal(locations.status(),200);
        const practiceContext=await locations.json();
        assert.equal(practiceContext.locais.length,2);
        const createdReactivationLocation=await ownerContext.request.post(origin+'/api/consultorio/locais',{
            headers:ownerAuth,
            data:{nome:'Local Sintético Reativação',endereco_linha:'Rua de Teste, 1',cidade:'Cidade Fictícia',uf:'PR',cep:'00000-000'}
        });
        const createdReactivationBody=await createdReactivationLocation.json();
        assert.equal(createdReactivationLocation.status(),201,'fixture cria local isolado: '+JSON.stringify(createdReactivationBody));
        const reactivationLocation=createdReactivationBody.id;
        const [[ownProfile]]=await setup.execute(
            'SELECT id FROM profissionais WHERE clinica_id=? AND usuario_id=? AND status=\'ativo\'',
            [clinicOwn,doctor]
        );
        assert.ok(ownProfile);
        let [[ownSpecialty]]=await setup.execute(
            'SELECT especialidade_id FROM profissional_especialidades WHERE clinica_id=? AND profissional_id=? LIMIT 1',
            [clinicOwn,ownProfile.id]
        );
        if(!ownSpecialty){
            const [specialty]=await setup.execute(
                "INSERT INTO especialidades (clinica_id,nome,status) VALUES (?,'Especialidade Sintética Browser','ativa')",
                [clinicOwn]
            );
            await setup.execute(
                'INSERT INTO profissional_especialidades (clinica_id,profissional_id,especialidade_id) VALUES (?,?,?)',
                [clinicOwn,ownProfile.id,specialty.insertId]
            );
            ownSpecialty={especialidade_id:Number(specialty.insertId)};
        }
        assert.ok(ownSpecialty);
        const [otherActiveAttendance]=await setup.execute(`
            SELECT d.dia_semana,d.inicio_local,d.fim_local
            FROM disponibilidades_profissional d
            LEFT JOIN consultorio_locais l ON l.clinica_id=d.clinica_id AND l.id=d.consultorio_local_id
            WHERE d.clinica_id=? AND d.profissional_id=? AND d.status='ativo' AND d.tipo='atendimento'
              AND (d.consultorio_local_id IS NULL
                OR (d.consultorio_local_id<>? AND l.status='ativo'))
        `,[clinicOwn,ownProfile.id,reactivationLocation]);
        const minute=(clock)=>Number(String(clock).slice(0,2))*60+Number(String(clock).slice(3,5));
        const slotCandidates=[];
        for(let day=0;day<7;day++) for(let start=0;start<=22*60;start+=2*60){
            const end=start+120;
            // The fixture's only far-future appointment is 2099-01-01 (Thursday).
            // Leave a wide timezone-safe window around it for the one-time conflict check.
            if(day===4 && start<12*60 && end>6*60) continue;
            if(otherActiveAttendance.some(row=>Number(row.dia_semana)===day
                && start<minute(row.fim_local) && end>minute(row.inicio_local))) continue;
            slotCandidates.push({day,start,end});
        }
        assert.ok(slotCandidates.length,'fixture encontra janela semanal livre nos demais locais');
        const reactivationSlot=slotCandidates[0];
        const slotTime=(minutes)=>`${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`;
        const slotDate=new Date(Date.UTC(2099,0,1));
        slotDate.setUTCDate(slotDate.getUTCDate()+((reactivationSlot.day-slotDate.getUTCDay()+7)%7));
        const slotDateText=slotDate.toISOString().slice(0,10);
        const gradeSaved=await ownerContext.request.put(
            origin+'/api/disponibilidade/profissionais/'+ownProfile.id+'/semana',
            {headers:ownerAuth,data:{consultorio_local_id:reactivationLocation,intervalos:[
                {dia_semana:reactivationSlot.day,tipo:'atendimento',inicio:slotTime(reactivationSlot.start),fim:slotTime(reactivationSlot.end)},
                {dia_semana:reactivationSlot.day,tipo:'descanso',inicio:slotTime(reactivationSlot.end),fim:slotTime(reactivationSlot.end+60)}
            ]}}
        );
        const gradeSavedBody=await gradeSaved.json();
        assert.equal(gradeSaved.status(),200,'grade semanal sintética usa a API real: '+JSON.stringify(gradeSavedBody));
        const convertedToInactive=await ownerContext.request.delete(
            origin+'/api/consultorio/locais/'+reactivationLocation,{headers:ownerAuth}
        );
        assert.equal(convertedToInactive.status(),200);
        assert.equal((await convertedToInactive.json()).deleted,false);
        const hiddenGrade=await ownerContext.request.get(
            origin+'/api/disponibilidade/profissionais/'+ownProfile.id+'?consultorio_local_id='+reactivationLocation,
            {headers:ownerAuth}
        );
        assert.equal(hiddenGrade.status(),404,'local inativo não oferece horários');
        const hiddenSlots=await ownerContext.request.get(origin+'/api/consultas/horarios?'+new URLSearchParams({
            profissional_id:String(ownProfile.id),especialidade_id:String(ownSpecialty.especialidade_id),
            consultorio_local_id:String(reactivationLocation),duracao_minutos:'30',data:slotDateText
        }),{headers:ownerAuth});
        assert.equal(hiddenSlots.status(),404,'cálculo de horários também rejeita local inativo');
        const secretaryBeforeReactivation=await login(ownerContext,'secretaria@example.test',clinicOwn);
        const secretaryStatusChange=await ownerContext.request.patch(
            origin+'/api/consultorio/locais/'+reactivationLocation+'/status',
            {headers:{Authorization:'Bearer '+secretaryBeforeReactivation.clinic.token},data:{status:'ativo'}}
        );
        assert.equal(secretaryStatusChange.status(),403,'secretária não altera o estado dos locais');
        const directInactiveBooking=await ownerContext.request.post(origin+'/api/consultas',{
            headers:ownerAuth,
            data:{paciente_id:patientOwn,profissional_id:Number(ownProfile.id),
                especialidade_id:Number(ownSpecialty.especialidade_id),
                inicio_local:`${slotDateText}T${slotTime(reactivationSlot.start+30)}`,duracao_minutos:30,consultorio_local_id:reactivationLocation}
        });
        assert.equal(directInactiveBooking.status(),404,'API bloqueia reserva direta em local inativo');
        const reactivated=await ownerContext.request.patch(
            origin+'/api/consultorio/locais/'+reactivationLocation+'/status',
            {headers:ownerAuth,data:{status:'ativo'}}
        );
        const reactivatedBody=await reactivated.json();
        assert.equal(reactivated.status(),200,
            'reativação mantém a grade previamente salva: '+JSON.stringify(reactivatedBody));
        const restoredGrade=await ownerContext.request.get(
            origin+'/api/disponibilidade/profissionais/'+ownProfile.id+'?consultorio_local_id='+reactivationLocation,
            {headers:ownerAuth}
        );
        assert.equal(restoredGrade.status(),200);
        assert.deepEqual((await restoredGrade.json()).intervalos.map(({dia_semana,tipo,inicio,fim})=>({dia_semana,tipo,inicio,fim})),[
            {dia_semana:reactivationSlot.day,tipo:'atendimento',inicio:slotTime(reactivationSlot.start),fim:slotTime(reactivationSlot.end)},
            {dia_semana:reactivationSlot.day,tipo:'descanso',inicio:slotTime(reactivationSlot.end),fim:slotTime(reactivationSlot.end+60)}
        ]);
        const cycleOff=await ownerContext.request.patch(
            origin+'/api/consultorio/locais/'+reactivationLocation+'/status',
            {headers:ownerAuth,data:{status:'inativo'}}
        );
        assert.equal(cycleOff.status(),200);
        const cycleOn=await ownerContext.request.patch(
            origin+'/api/consultorio/locais/'+reactivationLocation+'/status',
            {headers:ownerAuth,data:{status:'ativo'}}
        );
        assert.equal(cycleOn.status(),200,'ciclos repetidos mantêm os mesmos intervalos');
        const [[scheduleStates]]=await setup.execute(`
            SELECT
              SUM(status='ativo' AND tipo='atendimento' AND inicio_local=?) AS atendimento,
              SUM(status='ativo' AND tipo='descanso' AND inicio_local=?) AS descanso,
              SUM(status='inativo') AS removidos
            FROM disponibilidades_profissional
            WHERE clinica_id=? AND profissional_id=? AND consultorio_local_id=?
        `,[slotTime(reactivationSlot.start),slotTime(reactivationSlot.end),clinicOwn,ownProfile.id,reactivationLocation]);
        assert.deepEqual(Object.values(scheduleStates).map(Number),[1,1,0]);
        const ownerPage=await openSession(ownerContext,ownerSession);
        await waitStatus(ownerPage,'Selecione um atendimento');
        assert.equal(await ownerPage.locator('#clinical-nav a[href="prontuario-experimental.html"][aria-current="page"]').count(),1);
        assert.equal(await ownerPage.locator('#clinical-nav a[href="consultorio.html"]').count(),1);
        assert.equal(await ownerPage.locator('#consulta option[value="'+apOwn+'"]').count(),1);
        await ownerPage.locator('#abrir-menu').click();
        assert.equal(await ownerPage.locator('#clinical-nav a[aria-current="page"]').isVisible(),true);
        await ownerPage.locator('#fechar-menu').click();
        await ownerPage.locator('#consulta').selectOption(String(apOwn));
        await waitStatus(ownerPage,'Atendimento carregado');
        assert.equal((await ownerPage.locator('#clinic-name').textContent()).trim(),ownerSession.clinic.clinica.nome);
        await click(ownerPage,'criar');await waitVersion(ownerPage,1);
        await click(ownerPage,'descartar');await ownerPage.locator('.vitalis-confirm-button.primary').click();await waitVersion(ownerPage,2);
        await checkLayout(ownerPage);
        await resetScroll(ownerPage);
        await ownerPage.screenshot({path:path.join(artifacts,'consultorio-autonomo-360-prontuario.png')});
        const secretarySession=await login(ownerContext,'secretaria@example.test',clinicOwn);
        const secretaryClinical=await ownerContext.request.get(origin+'/api/prontuarios/capacidade',{
            headers:{Authorization:'Bearer '+secretarySession.clinic.token}
        });
        assert.equal(secretaryClinical.status(),403,'secretária do consultório não acessa API clínica');
        const secretaryPracticePage=await openSession(ownerContext,secretarySession);
            await secretaryPracticePage.locator('#access-notice').getByText('O prontuário é restrito ao profissional responsável').waitFor({timeout:15000});
            assert.match(new URL(secretaryPracticePage.url()).pathname,/dashboard-secretaria\.html$/);
        assert.equal(await secretaryPracticePage.locator('#workspace').isVisible(),false);
        await ownerContext.close();
        for(const [label,viewport,clinic,appointment,foreign] of [
            ['desktop',{width:1366,height:768},clinicA,ap,apB],
            ['mobile',{width:360,height:800},clinicB,apB,ap]
        ]){
            const c=await context(viewport),session=await login(c,'medico-a@example.test',clinic);
            const auth={Authorization:'Bearer '+session.clinic.token};
            const page=await openSession(c,session);
            const errors=[];let consoleLeak=false;
            const marker='SINTETICO_BROWSER_'+label;
            page.on('pageerror',()=>errors.push('pageerror'));
            page.on('dialog',dialog=>{errors.push('unexpected-dialog');void dialog.dismiss();});
            page.on('console',m=>{if(m.text().includes(marker))consoleLeak=true;});
            await page.addInitScript(()=>{window.confirm=()=>{throw new Error('Confirmação nativa inesperada');};});
            await waitStatus(page,'Selecione um atendimento');
            assert.equal(await page.locator('#clinical-nav').getAttribute('data-ready'),'true');
            assert.equal(await page.locator('.vitalis-brand-mark svg').count(),1);
            if(label==='desktop')assert.equal(await page.locator('#clinical-nav a[aria-current="page"]').isVisible(),true);
            if(viewport.width<=991){
                await page.locator('#abrir-menu').click();
                assert.equal(await page.locator('#abrir-menu').getAttribute('aria-expanded'),'true');
                assert.equal(await page.locator('#clinical-nav a[aria-current="page"]').isVisible(),true);
                await page.locator('#fechar-menu').click();
                assert.equal(await page.locator('#abrir-menu').getAttribute('aria-expanded'),'false');
                assert.equal(await page.evaluate(()=>document.activeElement?.id),'abrir-menu');
                await page.locator('#abrir-menu').click();
                await page.keyboard.press('Escape');
                assert.equal(await page.locator('#abrir-menu').getAttribute('aria-expanded'),'false');
                assert.equal(await page.locator('#vitalis-sidebar').evaluate(node=>node.inert),true);
            }
            assert.equal(await page.locator('#consulta option[value="'+foreign+'"]').count(),0);
            assert.equal(await page.locator('#consulta option[value="'+apOther+'"]').count(),0);
            const denied=await c.request.get(origin+'/api/prontuarios/consultas/'+foreign,{headers:auth});
            assert.equal(denied.status(),404);
            await page.locator('#consulta').selectOption(String(appointment));
            await waitStatus(page,'Atendimento carregado');
            assert.match(await page.locator('#paciente').textContent(),/Paciente Fictício/);
            assert.notEqual((await page.locator('#profissional').textContent()).trim(),'—');
            assert.match((await page.locator('#data-atendimento').textContent()).trim(),/\d{2}\/\d{2}\/\d{4} às \d{2}:\d{2} \(/);
            assert.notEqual((await page.locator('#contexto-clinica').textContent()).trim(),'—');
            assert.equal((await page.locator('#clinic-name').textContent()).trim(),session.clinic.clinica.nome);
            await click(page,'criar');await waitVersion(page,1);
            await waitEnabled(page,'salvar');await checkLayout(page);
            // Blank form screenshots: no clinical narratives, only fixtures.
            await resetScroll(page);
            await page.screenshot({path:path.join(artifacts,label+'-formulario-vazio.png')});
            await click(page,'finalizar');await waitStatus(page,'campos obrigatórios');
            assert.match(await page.locator('#erro-evolucao').textContent(),/evolução/i);
            assert.match(await page.locator('#erro-conduta').textContent(),/conduta/i);
            assert.equal(await page.evaluate(()=>document.activeElement?.id),'evolucao');
            await page.locator('#queixa').fill(marker+' <img src=x onerror=alert(1)>');
            await page.locator('#evolucao').fill('Evolução sintética');
            await page.locator('#conduta').fill('Conduta sintética');
            assert.equal(await page.locator('#finalizar').isDisabled(),true);
            // Exercise the real visibility handler deterministically, not an OS notification.
            await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
            assert.equal(await page.locator('#workspace').isVisible(),false);
            await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
            await waitStatus(page,'Acesso revalidado');
            assert.match(await page.locator('#queixa').inputValue(),/SINTETICO_BROWSER_/);
            await click(page,'salvar');await waitVersion(page,2);
            await waitEnabled(page,'salvar');
            assert.equal(await page.locator('#historico-alteracoes').evaluate(node=>node.open),false);
            assert.equal(await page.locator('#versoes img').count(),0);
            await noNarrativeInStorage(page,marker);
            // Verify persisted data with a new document, not simply current DOM state.
            await page.reload();await waitStatus(page,'Selecione um atendimento');
            await page.locator('#consulta').selectOption(String(appointment));await waitVersion(page,2);
            assert.match(await page.locator('#queixa').inputValue(),/SINTETICO_BROWSER_/);
            await page.locator('#queixa').fill(marker+' edição local');
            // Introduce a real competing write immediately before the browser save reaches API.
            const lookup=await c.request.get(origin+'/api/prontuarios/consultas/'+appointment,{headers:auth});
            const rid=(await lookup.json()).registro.id;
            const saveUrl=origin+'/api/prontuarios/'+rid+'/rascunho';
            let competingStatus;
            await page.route(saveUrl,async route=>{
                const competing=await c.request.patch(saveUrl,{headers:auth,data:{versao:2,conteudo:{evolucao:'Versão concorrente sintética',conduta:'Conduta sintética'}}});
                competingStatus=competing.status();
                await route.continue();
            },{times:1});
            const conflictResponse=page.waitForResponse(r=>r.url()===saveUrl&&r.request().method()==='PATCH');
            await click(page,'salvar');assert.equal((await conflictResponse).status(),409);
            assert.equal(competingStatus,200);
            await waitStatus(page,'Conflito detectado');
            assert.equal(await page.locator('#queixa').inputValue(),marker+' edição local');
            assert.equal(await page.locator('#salvar').isDisabled(),true);
            await click(page,'revisar-conflito');await waitStatus(page,'Histórico atualizado');
            assert.match(await page.locator('#versoes').textContent(),/Versão concorrente sintética/);
            await click(page,'reaplicar');await page.locator('.vitalis-confirm-dialog').waitFor({state:'visible'});
            await page.locator('.vitalis-confirm-button.primary').click();await waitStatus(page,'Edição retomada');
            assert.equal(await page.locator('#queixa').inputValue(),marker+' edição local');
            const current=await c.request.get(origin+'/api/prontuarios/consultas/'+appointment,{headers:auth});
            assert.equal(Number((await current.json()).registro.versao_atual),3,'sem reenvio automático');
            await click(page,'salvar');await waitVersion(page,4);
            await click(page,'finalizar');
            await page.locator('.vitalis-confirm-dialog').waitFor({state:'visible'});
            await page.locator('.vitalis-confirm-button.secondary').click();
            assert.equal(await page.locator('.vitalis-confirm-dialog').count(),0);
            assert.equal(await page.evaluate(()=>document.activeElement?.id),'finalizar');
            await click(page,'finalizar');await page.locator('.vitalis-confirm-dialog').waitFor({state:'visible'});
            await page.keyboard.press('Escape');
            assert.equal(await page.locator('.vitalis-confirm-dialog').count(),0);
            assert.match(await page.locator('#estado').textContent(),/Rascunho em edição/);
            await click(page,'finalizar');await page.locator('.vitalis-confirm-dialog').waitFor({state:'visible'});
            await page.locator('.vitalis-confirm-button.primary').click();await waitVersion(page,5);
            await page.locator('#painel-adendo').waitFor({state:'visible'});
            assert.equal(await page.locator('#painel-adendo').evaluate(node=>node.open),false);
            await page.locator('#painel-adendo > summary').click();
            await page.locator('#adendo').waitFor({state:'visible'});
            assert.equal(await page.locator('#editor').isVisible(),false);
            await page.locator('#motivo').fill('Motivo sintético');await page.locator('#texto').fill('Adendo sintético');
            await click(page,'adicionar');await waitVersion(page,6);
            const lookupFinal=await c.request.get(origin+'/api/prontuarios/consultas/'+appointment,{headers:auth});
            const recordId=(await lookupFinal.json()).registro.id;
            let version=6;
            for(let i=0;i<11;i++){
                const response=await c.request.post(origin+'/api/prontuarios/'+recordId+'/adendos',{headers:auth,data:{versao:version,conteudo:{texto:'Adendo sintético '+(i+1),motivo:'Complementação de teste '+(i+1)}}});
                assert.equal(response.status(),200,'adendo sintético '+(i+1));version++;
            }
            await page.reload();await waitStatus(page,'Selecione um atendimento');
            await page.locator('#consulta').selectOption(String(appointment));await waitVersion(page,17);
            assert.equal(await page.locator('#registro-finalizado-bloco').isVisible(),true);
            assert.match(await page.locator('#registro-finalizado').textContent(),/Registro clínico finalizado/);
            assert.match(await page.locator('#registro-finalizado').textContent(),/Evolução sintética/);
            assert.match(await page.locator('#complementacoes').textContent(),/Adendo sintético/);
            assert.equal(await page.locator('#historico-alteracoes').evaluate(node=>node.open),false);
            assert.equal(await page.locator('#complementacoes article').count(),10,'primeira página apresenta até dez adendos');
            await page.locator('#historico-alteracoes > summary').click();
            assert.equal(await page.locator('#historico-alteracoes').evaluate(node=>node.open),true);
            await click(page,'mais-versoes');
            await page.waitForFunction(()=>document.querySelectorAll('#complementacoes article').length===12,{timeout:15000});
            assert.equal(await page.locator('#complementacoes article').count(),12,'a paginação alcança todos os adendos');
            assert.equal(await page.locator('#versoes article').count()>0,true,'versões anteriores acessíveis no histórico');
            assert.doesNotMatch(await page.locator('#registro-finalizado').textContent(),/Adendo sintético/,'adendos não substituem o texto final original');
            await page.locator('#historico-alteracoes > summary').click();
            await resetScroll(page);
            await page.screenshot({path:path.join(artifacts,label==='desktop'?'desktop-1366x768-prontuario.png':'mobile-360x800-prontuario.png'),fullPage:true});
            const [[appointmentState]]=await setup.execute('SELECT status FROM consultas WHERE id=?',[appointment]);
            assert.equal(appointmentState.status,'realizada');
            await noNarrativeInStorage(page,marker);await checkLayout(page);
            if(label==='desktop'){
                await page.setViewportSize({width:1024,height:768});await checkLayout(page);await resetScroll(page);
                await page.screenshot({path:path.join(artifacts,'tablet-1024x768-prontuario.png'),fullPage:true});
                await page.setViewportSize({width:768,height:1024});await checkLayout(page);await resetScroll(page);
                await page.locator('#abrir-menu').click();assert.equal(await page.locator('#clinical-nav a[aria-current="page"]').isVisible(),true);
                await page.locator('#fechar-menu').click();assert.equal(await page.evaluate(()=>document.activeElement?.id),'abrir-menu');
                await page.screenshot({path:path.join(artifacts,'tablet-768x1024-prontuario.png'),fullPage:true});
                await page.locator('#consulta').selectOption(String(discardAp));await waitStatus(page,'Atendimento carregado');
                await click(page,'criar');await waitVersion(page,1);await click(page,'descartar');
                await page.locator('.vitalis-confirm-button.primary').click();await waitVersion(page,2);
                assert.match(await page.locator('#estado').textContent(),/descartado/);
                assert.equal(await page.locator('#editor').isVisible(),false);
            }else{
                await page.setViewportSize({width:390,height:844});await checkLayout(page);await resetScroll(page);
                await page.screenshot({path:path.join(artifacts,'mobile-390x844-prontuario.png'),fullPage:true});
            }
            // Revocation on the actual backend; poll interval is 5s, deadline allows request/CI overhead.
            await setup.execute("UPDATE clinica_usuarios SET status='inativo',sessao_versao=sessao_versao+1 WHERE clinica_id=? AND usuario_id=?",[clinic,doctor]);
            const forbidden=await c.request.get(origin+'/api/prontuarios/capacidade',{headers:auth});
            assert.equal(forbidden.status(),403);
            await page.locator('#workspace').waitFor({state:'hidden',timeout:20000});
            assert.equal(await page.locator('#queixa').inputValue(),'');
            assert.equal(await page.locator('#versoes').textContent(),'');
            assert.equal(consoleLeak,false);assert.equal(errors.length,0);
            console.log('Browser synthetic flow passed: '+label);
            await c.close();
        }
    }finally{
        for(const c of contexts)await c.close().catch(()=>{});
        await browser.close();
    }
}
module.exports={mountStatic,runBrowser};
