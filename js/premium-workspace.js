/* Vitalis UI-01-R2-B. Presentation and local guide preferences only. */
(() => {
    'use strict';
    const page = location.pathname.split('/').pop();
    const finance = page === 'financeiro.html';
    const pages = {
        'consultorio.html':['Meu consultório','building',['.vitalis-practice-metrics','Indicadores','Acompanhe os indicadores do consultório.'],['.vitalis-practice-shortcuts','Acesso rápido','Abra os módulos disponíveis pelos atalhos.'],['#practice-location-form','Locais','Cadastre ou edite os locais de atendimento neste formulário.']],
        'dashboard-medico.html':['Painel profissional','chart',['.vitalis-doctor-metrics','Resumo','Acompanhe os totais da sua agenda.'],['#proximo-atendimento','Próximo atendimento','Confira o próximo atendimento autorizado.'],['#filtros-agenda-medico','Filtros','Selecione a data e a situação para consultar sua agenda.']],
        'dashboard-secretaria.html':['Visão geral','chart',['#summary-title','Resumo','Consulte os indicadores da rotina.'],['#agenda-title','Agenda','Acompanhe os atendimentos disponíveis.']],
        'agenda.html':['Agenda','calendar',['#consulta-form','Agendamento','Os campos permitem preparar um agendamento.'],['#agenda-filtros','Filtros','Ajuste o período e a situação dos atendimentos.'],['#agenda-lista','Atendimentos','Consulte os registros e as ações disponíveis.']],
        'calendario.html':['Calendário','calendar',['#calendar-period-label','Período','Use os controles próximos para mudar o período.'],['#calendar-filters','Filtros','Selecione os filtros disponíveis para seu perfil.'],['#calendar-grid','Calendário','Consulte os atendimentos exibidos no período.']],
        'pacientes.html':['Pacientes','people',['#paciente-form','Cadastro','Preencha os campos necessários para o cadastro autorizado.'],['#pacientes-lista','Diretório','Consulte os pacientes com a proteção de dados aplicada.']],
        'prontuario-experimental.html':['Prontuário clínico','record',['.clinical-synthetic-notice','Ambiente experimental','Use somente dados sintéticos. As restrições clínicas permanecem ativas.'],['.clinical-context-panel','Atendimento','Selecione apenas um atendimento autorizado.'],['#hist-titulo','Histórico','Consulte a linha do tempo autorizada.']],
        'especialidades.html':['Especialidades','tag',['#especialidade-form','Cadastro','Informe a especialidade neste formulário.'],['#especialidades-lista','Listagem','Consulte os registros disponíveis.']],
        'disponibilidade.html':['Disponibilidade e bloqueios','clock',['#disponibilidade-semanal-form','Grade semanal','Organize os intervalos de atendimento e descanso.'],['#bloqueio-form','Bloqueios','Prepare uma exceção indicando o período.'],['#bloqueios-lista','Histórico','Consulte os bloqueios cadastrados.']],
        'equipe.html':['Secretária e acessos','people',['#convite-form','Convites','Prepare convites e selecione o papel permitido.'],['#equipe-lista','Acessos','Consulte os vínculos e seus estados.']],
        'configuracoes-clinica.html':['Configurações','settings',['#configuracoes-clinica-form','Dados do espaço','Revise os dados antes de salvar.']],
        'profissionais.html':['Profissionais','people',['#profissional-form','Cadastro','Gerencie os dados permitidos do profissional.']],
        'financeiro.html':['Financeiro','wallet']
    };
    const spec = pages[page];
    if (!spec) return;
    const core = window.VitalisCore;
    if (!core) return;
    const session = core.createSession(window.sessionStorage);
    const clinic = session.activeClinic;
    const authorized = () => Boolean(session.identityToken && session.clinicToken && session.activeClinic?.id === clinic?.id
        && session.activeClinic?.papel === clinic?.papel && clinic?.id && (finance
            ? core.isPracticeOwner(clinic) : core.roleCanAccessPage(clinic.papel, page, clinic)));
    const paths = {
        building:'M3 21V5l9-3v19M12 8h8v13M1 21h22M6 8h2m-2 4h2m-2 4h2m8-5h2m-2 4h2',
        chart:'M3 3v18h18M7 16v-5m5 5V7m5 9V4',
        calendar:'M3 5h18v16H3zM7 2v6m10-6v6M3 11h18m-14 4h4m3 0h4',
        people:'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 21v-2a7 7 0 0 1 14 0v2m1-16a4 4 0 0 1 0 8m2 2a6 6 0 0 1 3 6',
        record:'M5 2h10l5 5v15H5zM15 2v6h5M8 12h9m-9 4h9',
        tag:'M3 4h9l9 9-8 8-10-10zM8 8h.1',
        clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l4 3',
        settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2l2 3 4-1 2 3-2 4 4 2-1 4-4 1-2 4h-5l-2-4-4-1-2-4 4-2-2-4 3-3 3 1z',
        wallet:'M3 6h17v15H3zM3 6l14-4v4m3 7h-6v4h6',
        help:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3h.1'
    };
    const ns = 'http://www.w3.org/2000/svg';
    function svg(kind, cls = '') {
        const s = document.createElementNS(ns, 'svg');
        s.setAttribute('viewBox','0 0 24 24'); s.setAttribute('aria-hidden','true');
        s.setAttribute('focusable','false'); if (cls) s.setAttribute('class',cls);
        const p = document.createElementNS(ns,'path'); p.setAttribute('d',paths[kind] || paths.chart);
        s.append(p); return s;
    }
    function button(text, cls, action) {
        const b = document.createElement('button'); b.type='button'; b.className=cls; b.textContent=text;
        b.addEventListener('click',action); return b;
    }
    const groupFor = {
        'consultorio.html':0,'dashboard-medico.html':0,'dashboard-secretaria.html':0,
        'agenda.html':1,'calendario.html':1,'pacientes.html':1,'prontuario-experimental.html':1,
        'financeiro.html':2,'especialidades.html':3,'disponibilidade.html':3,'equipe.html':3,
        'configuracoes-clinica.html':3,'profissionais.html':3
    };
    const groupNames = ['Visão geral','Atendimento','Gestão financeira','Configurações'];
    const financeLabels = {overview:'Visão financeira',receber:'Contas a receber',pagar:'Contas a pagar',
        movimentos:'Movimentações',cobrancas:'Cobranças',relatorios:'Relatórios',pendentes:'Operações pendentes'};
    let financeAllowed = false, navReady = false, currentTour = null, helpPanel = null, focusReturn = null;
    const financeTab = () => Object.hasOwn(financeLabels,location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
    function groupLinks(nav) {
        if (!authorized() || (!finance && nav.dataset.ready !== 'true')) return;
        const links = [...nav.querySelectorAll('a[href]')].filter(a => !a.dataset.premiumFinance && !a.dataset.premiumAnchor);
        if(core.isPracticeOwner(clinic)){
            for(const [href,label] of [['disponibilidade.html#bloqueio-form','Bloqueios'],
                ['consultorio.html#practice-location-form','Locais de atendimento']]){
                const a=document.createElement('a');a.href=href;a.dataset.premiumAnchor='true';
                a.append(svg(href.startsWith('disponibilidade')?'clock':'building','premium-nav-icon'),document.createTextNode(label));
                links.push(a);
            }
        }
        const groups = groupNames.map((name,i) => {
            const d=document.createElement('details'); d.className='premium-nav-group';
            const s=document.createElement('summary'); s.textContent=name; d.append(s);
            d.open=i===groupFor[page] || i===0; return d;
        });
        for (const a of links) {
            const href=(a.getAttribute('href')||'').split('#')[0];
            const n=a.dataset.premiumAnchor ? 3 : groupFor[href] ?? 0;
            if(a.dataset.premiumAnchor) a.classList.remove('active');
            if (href===page && (a.hash ? a.hash===location.hash : !location.hash || !['#bloqueio-form','#practice-location-form'].includes(location.hash)) && !finance) {
                a.classList.add('active'); a.setAttribute('aria-current','page');
            }
            groups[n].append(a);
        }
        if (financeAllowed || finance) {
            for (const [key,label] of Object.entries(financeLabels)) {
                const a=document.createElement('a'); a.href='financeiro.html#'+key;
                a.dataset.premiumFinance='true'; a.append(svg('wallet','premium-nav-icon'),document.createTextNode(label));
                if (finance && financeTab()===key) { a.classList.add('active'); a.setAttribute('aria-current','page'); }
                groups[2].append(a);
            }
        }
        nav.replaceChildren(...groups.filter(g=>g.children.length>1));
        navReady=true;
        scheduleGuide();
    }
    function setupNav() {
        let nav=document.querySelector('.vitalis-nav');
        if (finance && !nav && authorized()) {
            const aside=document.createElement('aside'); aside.className='vitalis-sidebar premium-finance-sidebar';
            aside.setAttribute('aria-label','Navegação do consultório');
            const brand=document.createElement('a');brand.href='consultorio.html';brand.className='vitalis-brand';
            const mark=document.createElement('span');mark.className='vitalis-brand-mark';
            const img=document.createElement('img');img.src='img/heart-pulse-fill.svg';img.alt='';mark.append(img);
            const name=document.createElement('strong');name.textContent='Vitalis';brand.append(mark,name);
            nav=document.createElement('nav');nav.className='vitalis-nav';nav.dataset.ready='true';nav.setAttribute('aria-label','Módulos');
            for(const item of core.workspaceNavigation(clinic)){
                const a=document.createElement('a');a.href=item.href;a.append(svg('chart','premium-nav-icon'),document.createTextNode(item.label));nav.append(a);
            }
            const footer=document.createElement('div');footer.className='vitalis-sidebar-footer';
            const logout=button('Sair','premium-logout',()=>{session.clear();location.assign('login.html');});
            footer.append(button('Ajuda e tutoriais','premium-help',()=>openHelp()),logout);aside.append(brand,nav,footer);document.body.prepend(aside);
            document.body.classList.add('premium-finance-shell');
            const menu=button('Menu','premium-finance-menu',()=>{
                const mobile=matchMedia('(max-width: 991px)').matches;
                const on=document.body.classList.toggle(mobile?'premium-mobile-open':'premium-collapsed');
                menu.setAttribute('aria-expanded',String(mobile?on:!on));
            });
            menu.setAttribute('aria-label','Alternar menu');menu.setAttribute('aria-expanded','true');
            aside.addEventListener('click',e=>{if(e.target.closest('a'))document.body.classList.remove('premium-mobile-open');});
            document.querySelector('.finance-top-inner')?.prepend(menu);
        }
        if (!nav) return;
        if (finance) {if(financeAllowed)groupLinks(nav);return;}
        const update=()=>{if(nav.dataset.ready==='true')groupLinks(nav);};
        const observer=new MutationObserver(records=>{
            if(records.some(r=>r.type==='attributes' && r.attributeName==='data-ready')) update();
        });
        observer.observe(nav,{attributes:true,attributeFilter:['data-ready']});
        update();
        if (authorized() && core.isPracticeOwner(clinic)) {
            fetch((window.VITALIS_API_URL || 'http://localhost:3000/api')+'/financeiro/v1/capacidade',{
                headers:{Authorization:'Bearer '+session.clinicToken},cache:'no-store'
            }).then(r=>r.ok?r.json():null).then(cap=>{
                if (!authorized() || !cap?.autorizado || cap.ambiente!=='sintetico') return;
                financeAllowed=true;
                nav.querySelector('#finance-nav')?.remove();
                groupLinks(nav);
            }).catch(()=>{});
        }
    }
    function enhanceHero() {
        const hero=document.querySelector('.vitalis-welcome, .finance-heading');
        if (!hero) return;
        const kind=spec[1];hero.classList.add('premium-hero');hero.dataset.illustration=kind;
        const art=document.createElement('div');art.className='premium-art';art.setAttribute('aria-hidden','true');
        const frame=document.createElement('span');frame.className='premium-art-frame';
        const bars=document.createElement('span');bars.className='premium-art-lines';
        frame.append(bars,svg(kind));
        art.append(frame);hero.append(art);
    }
    function setupShell() {
        const sidebar=document.querySelector('.vitalis-sidebar');
        const footer=sidebar?.querySelector('.vitalis-sidebar-footer');
        if (footer && !footer.querySelector('.premium-help')) {
            const help=button('Ajuda e tutoriais','premium-help',()=>openHelp());
            help.prepend(svg('help','premium-nav-icon'));footer.prepend(help);
        }
        const top=document.querySelector('.vitalis-topbar');
        if(top && sidebar) {
            const toggle=button('☰','premium-collapse',()=>{
                const collapsed=document.body.classList.toggle('premium-collapsed');
                document.querySelectorAll('.premium-nav-group').forEach(d=>{
                    if(collapsed){d.dataset.wasOpen=String(d.open);d.open=true;}
                    else if(d.dataset.wasOpen!==undefined)d.open=d.dataset.wasOpen==='true';
                });
                toggle.setAttribute('aria-expanded',String(!collapsed));
                toggle.setAttribute('aria-label',collapsed?'Expandir menu':'Recolher menu');
            });
            toggle.setAttribute('aria-label','Recolher menu');toggle.setAttribute('aria-expanded','true');top.prepend(toggle);
        }
        if(finance) document.querySelector('.finance-top-inner')?.append(button('Ajuda','premium-help',()=>openHelp()));
    }
    function key() {
        const user=Number(session.user?.id), id=Number(clinic?.id);
        if(!Number.isSafeInteger(user)||user<1||!Number.isSafeInteger(id)||id<1||!authorized())return null;
        const module=finance?'financeiro:'+financeTab():page;
        return 'vitalis:guide:v1:'+user+':'+id+':'+clinic.papel+':'+module;
    }
    function read(k) {try{return k?localStorage.getItem(k):null;}catch{return null;}}
    function save(k,state) {try{if(k)localStorage.setItem(k,state);}catch{}}
    function visible(el) {
        return el && !el.closest('[hidden], [inert], details:not([open]) > :not(summary)')
            && el.getClientRects().length && getComputedStyle(el).visibility!=='hidden'
            && !el.matches(':disabled');
    }
    function guideSteps() {
        let steps=spec.slice(2);
        if(finance) {
            const key=financeTab();
            steps=[['#finance-tabs','Seções financeiras','Alterne entre as áreas financeiras autorizadas.'],
                ['#finance-content',financeLabels[key],'Consulte os dados e ações disponíveis nesta seção.'],
                ...({
                    overview:[['.finance-filters','Período','Ajuste o intervalo usado nos indicadores.'],['.finance-grid','Indicadores','Os cartões mostram os valores retornados pela API.']],
                    receber:[['#finance-content button','Ações','Os botões disponíveis abrem os formulários de recebimento.']],
                    pagar:[['#finance-content button','Ações','Os botões disponíveis abrem os formulários de pagamento.']],
                    movimentos:[['#finance-content button','Movimentações','Consulte os filtros e o histórico disponíveis.']],
                    cobrancas:[['#finance-content button','Simulação','As cobranças são simuladas. Nenhum pagamento real é iniciado.']],
                    relatorios:[['.finance-filters','Período','Selecione o intervalo do relatório.']],
                    pendentes:[['#recovery-gate','Pendências','Revise o estado antes de reconhecer uma operação.']]
                })[key]||[]];
        }
        return steps.map(([selector,title,text])=>({element:[...document.querySelectorAll(selector)].find(visible),title,text}))
            .filter(s=>s.element);
    }
    function closeHelp() {if(helpPanel){helpPanel.remove();helpPanel=null;}}
    function endGuide(state,restore=true) {
        if(!currentTour)return;
        const t=currentTour;currentTour=null;
        t.steps.forEach(s=>s.element.classList.remove('premium-guide-target'));
        t.panel.remove();if(state)save(t.key,state);
        if(restore && focusReturn?.isConnected)focusReturn.focus({preventScroll:true});
    }
    function positionGuide() {
        const t=currentTour;if(!t)return;
        const target=t.steps[t.index].element;
        if(!target.isConnected || !visible(target)){endGuide(null);return;}
        const r=target.getBoundingClientRect(), p=t.panel, w=p.offsetWidth,h=p.offsetHeight;
        const x=Math.max(12,Math.min(innerWidth-w-12,r.left));
        let y=r.bottom+12;
        if(y+h>innerHeight-12)y=r.top-h-12;
        p.style.left=x+'px';p.style.top=Math.max(12,Math.min(innerHeight-h-12,y))+'px';
    }
    function showStep() {
        const t=currentTour;if(!t)return;
        t.steps.forEach(s=>s.element.classList.remove('premium-guide-target'));
        const s=t.steps[t.index];s.element.classList.add('premium-guide-target');
        s.element.scrollIntoView({block:'nearest',behavior:'instant'});
        t.title.textContent=s.title;t.text.textContent=s.text;
        t.progress.textContent='Passo '+(t.index+1)+' de '+t.steps.length;
        t.prev.disabled=t.index===0;t.next.textContent=t.index===t.steps.length-1?'Concluir':'Próximo';
        positionGuide();t.next.focus({preventScroll:true});
    }
    function startGuide() {
        if(!authorized())return;
        const steps=guideSteps();if(!steps.length)return;
        endGuide(null,false);closeHelp();focusReturn=document.activeElement;
        const panel=document.createElement('section');panel.className='premium-guide';
        panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','false');
        panel.setAttribute('aria-labelledby','premium-guide-title');panel.setAttribute('aria-describedby','premium-guide-text');
        const title=document.createElement('h2');title.id='premium-guide-title';
        const text=document.createElement('p');text.id='premium-guide-text';
        const progress=document.createElement('p');progress.className='premium-guide-progress';progress.setAttribute('aria-live','polite');
        const prev=button('Anterior','premium-secondary',()=>{if(currentTour?.index>0){currentTour.index--;showStep();}});
        const skip=button('Pular','premium-secondary',()=>endGuide('dispensado'));
        const next=button('Próximo','premium-primary',()=>{if(!currentTour)return;
            if(currentTour.index===steps.length-1)endGuide('concluido');else{currentTour.index++;showStep();}});
        const close=button('×','premium-close',()=>endGuide('dispensado'));close.setAttribute('aria-label','Encerrar tutorial');
        const actions=document.createElement('div');actions.className='premium-guide-actions';actions.append(prev,skip,next);
        panel.append(close,progress,title,text,actions);document.body.append(panel);
        currentTour={steps,index:0,panel,title,text,progress,prev,next,key:key()};showStep();
    }
    function openHelp() {
        if(!authorized())return;
        endGuide(null,false);closeHelp();focusReturn=document.activeElement;
        const panel=document.createElement('section');panel.className='premium-guide premium-help-panel';
        panel.setAttribute('role','dialog');panel.setAttribute('aria-label','Ajuda desta tela');
        const title=document.createElement('h2');title.textContent='Ajuda · '+spec[0];
        const close=button('Fechar','premium-secondary',()=>{closeHelp();focusReturn?.focus();});
        const start=button('Rever tutorial desta tela','premium-primary',startGuide);
        panel.append(title);
        for(const s of guideSteps()){const p=document.createElement('p');p.textContent=s.title+' · '+s.text;panel.append(p);}
        panel.append(start,close);document.body.append(panel);helpPanel=panel;start.focus();
    }
    let scheduled=false, lastKey=null;
    function scheduleGuide() {
        if(scheduled)return;scheduled=true;
        setTimeout(()=>{
            scheduled=false;
            if(!authorized() || (finance && document.querySelector('#finance-workspace')?.hidden)
                || (!finance && !navReady))return;
            const k=key();
            if(k===lastKey || !guideSteps().length)return;
            if(currentTour)endGuide(null,false);
            lastKey=k;
            if(!read(k))startGuide();
        },150);
    }
    window.addEventListener('resize',positionGuide);window.addEventListener('scroll',positionGuide,{passive:true});
    document.addEventListener('keydown',e=>{
        if(e.key==='Escape' && currentTour){e.preventDefault();endGuide('dispensado');}
        else if(e.key==='Escape' && helpPanel){closeHelp();focusReturn?.focus();}
    });
    window.addEventListener('pagehide',()=>{endGuide(null,false);closeHelp();});
    window.addEventListener('pageshow',e=>{if(e.persisted){lastKey=null;scheduleGuide();}});
    document.addEventListener('vitalis:finance-ready',()=>{
        if(!finance)return;
        if(!financeAllowed){financeAllowed=true;setupNav();}
        if(lastKey!==key()){endGuide(null,false);lastKey=null;}
        const nav=document.querySelector('.premium-finance-sidebar .vitalis-nav');
        if(nav)groupLinks(nav);scheduleGuide();
    });
    document.addEventListener('DOMContentLoaded',()=>{
        if(!authorized())return;
        enhanceHero();setupShell();if(!finance)setupNav();
        if(finance && !document.querySelector('#finance-workspace')?.hidden)scheduleGuide();
        // Some module panels are revealed after authorized data is loaded.
        const root=document.querySelector('main');
        if(root) {
            const observer=new MutationObserver(()=>{if(lastKey===null)scheduleGuide();});
            observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
        }
    });
})();
