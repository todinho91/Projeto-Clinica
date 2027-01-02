(() => {
    const $ = id => document.getElementById(id);
    const root = $('finance-content'), status = $('finance-status'), dialog = $('finance-dialog');
    const fields = $('dialog-fields'), form = $('finance-form'), submit = $('dialog-submit');
    async function api(path, options = {}) {
        const headers = new Headers(options.headers || {});
        if (session.clinicToken) headers.set('Authorization', 'Bearer '+session.clinicToken);
        if (options.body) headers.set('Content-Type','application/json');
        let response, data;
        try {
            response=await fetch(API_URL+'/financeiro/v1'+path,{...options,headers});
            data=await response.json();
        } catch {
            const e=new Error('Comunicação interrompida. O resultado pode ser desconhecido.');
            e.status=0; throw e;
        }
        if(!response.ok){
            const e=new Error(data.error||'ERRO_INTERNO');e.status=response.status;e.code=data.error;throw e;
        }
        return data;
    }
    const messages = {
        SALDO_INSUFICIENTE:'O valor excede o saldo disponível.',
        VERSAO_DIVERGENTE:'A obrigação foi alterada. Feche e atualize os dados antes de tentar novamente.',
        COMPROVANTE_EXPIRADO:'O comprovante expirou. Revise a operação.',
        RETROATIVIDADE_BLOQUEADA:'A data informada não é permitida para esta operação.',
        EFETIVACAO_INVALIDA:'A data de efetivação é inválida.',
        VALOR_INVALIDO:'O valor informado é inválido.',
        DATA_INVALIDA:'A data informada é inválida.',
        ESTORNO_EXCEDE_BAIXA:'O estorno excede o valor efetivamente movimentado.',
        OBRIGACAO_INATIVA:'A obrigação não permite esta operação.',
        SALDO_LIQUIDO_NAO_ZERO:'A obrigação possui movimentação líquida.',
        SESSAO_REVOGADA:'Sessão revogada. Entre novamente para consultar a operação.',
        NOVA_SESSAO_NECESSARIA:'Entre novamente para recuperar operações.',
        TITULAR_VERIFICADO_OBRIGATORIO:'Acesso reservado ao titular autorizado.',
        REAUTORIZACAO_NECESSARIA:'Confirme a recuperação nesta sessão.'
    };
    const explain = e => messages[e.code] || (e.status===401?'Sessão expirada. Entre novamente.':
        e.status===403?'Acesso não autorizado.':e.status===0?e.message:'Não foi possível concluir a operação.');
    const definitive = e => [400,404,409,422].includes(e.status) && [
        'SALDO_INSUFICIENTE','VERSAO_DIVERGENTE','COMPROVANTE_EXPIRADO','RETROATIVIDADE_BLOQUEADA',
        'EFETIVACAO_INVALIDA','VALOR_INVALIDO','DATA_INVALIDA','ESTORNO_EXCEDE_BAIXA','OBRIGACAO_INATIVA',
        'SALDO_LIQUIDO_NAO_ZERO','CAMPOS_INVALIDOS','MODALIDADE_INVALIDA','CONSULTA_JA_VINCULADA',
        'OBRIGACAO_NAO_ENCONTRADA','BAIXA_NAO_ENCONTRADA','LOCAL_NAO_ENCONTRADO','LOCAL_INALTERADO',
        'DEVOLUCAO_NAO_CONFIRMADA','NATUREZA_IMUTAVEL','TEXTO_INVALIDO','MEIO_INVALIDO'
    ].includes(e.code);
    const post=(path,body)=>api(path,{method:'POST',body:JSON.stringify(body)});
    const labels = { pix:'Pix', cartao:'Cartão', cartao_credito:'Cartão de crédito',
        cartao_debito:'Cartão de débito', dinheiro:'Dinheiro', outro:'Outro' };
    const states = { aberta:'Pendente', parcial:'Parcial', quitada:'Quitada', cancelada:'Cancelada', substituida:'Substituída' };
    let tab = ['overview','receber','pagar','movimentos','cobrancas','relatorios','pendentes'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview', zone = 'America/Sao_Paulo', cut = null, cursor = null, stack = [], generation = 0;
    let period, locations = [], currentCommand = null, pending = null, simulation = null, busy = false;
    const simulationDraft={method:'pix',value:''};
    let recoveryGate='loading', gateGeneration=0;
    async function refreshRecoveryGate() {
        const n=++gateGeneration, banner=$('recovery-gate');
        recoveryGate='loading';
        try {
            let after=null, found=false;
            do {
                const r=await api('/recuperacao'+query({apos:after}));
                found=r.operacoes.length>0;after=r.proximo_apos;
            } while(!found && after);
            if(n!==gateGeneration)return;
            recoveryGate=found?'blocked':'clear';
            banner.replaceChildren();banner.hidden=!found;
            if(found)banner.append(el('p','Há operações com resultado desconhecido ou ainda não reconhecidas. Novos lançamentos estão bloqueados até a resolução.'),
                button('Revisar pendências',()=>{tab='pendentes';render(true);}));
        } catch(e) {
            if(n!==gateGeneration)return;
            recoveryGate='error';banner.hidden=false;
            banner.replaceChildren(el('p','Não foi possível verificar operações pendentes. Novos lançamentos estão bloqueados.'),
                button('Verificar novamente',refreshRecoveryGate));
        }
    }
    window.addEventListener('focus',()=>{if(period)refreshRecoveryGate();});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden&&period)refreshRecoveryGate();});
    function el(tag, text, cls) {
        const e = document.createElement(tag);
        if (text != null) e.textContent = text;
        if (cls) e.className = cls;
        return e;
    }
    const paths={
        overview:'M3 3h8v8H3z M13 3h8v5h-8z M13 10h8v11h-8z M3 13h8v8H3z',
        receber:'M3 7h18v12H3z M3 11h18 M7 15h4',
        pagar:'M4 5h16v14H4z M8 9h8 M8 13h5',
        movimentos:'M3 8h17l-4-4 M21 16H4l4 4',
        cobrancas:'M3 6h18v13H3z M3 10h18 M7 15h4',
        relatorios:'M4 20V4 M4 20h16 M8 16v-5 M13 16V7 M18 16V5',
        pendentes:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2',
        caixa:'M3 7h18v13H3z M3 7l14-4v4 M16 13h5',
        card:'M3 5h18v14H3z M3 10h18 M7 15h4',
        dinheiro:'M3 6h18v12H3z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
        positive:'M4 17l6-6 4 4 6-9 M15 6h5v5',
        negative:'M4 7l6 6 4-4 6 9 M15 18h5v-5',
        clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2'
    };
    function icon(name) {
        if(name==='pix'){
            const img=el('img',null,'finance-icon finance-pix-icon');
            img.src='img/pix-simbolo.svg';img.alt='';img.setAttribute('aria-hidden','true');return img;
        }
        const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg');
        for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
            'stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',class:'finance-icon'}))svg.setAttribute(k,v);
        const p=document.createElementNS(ns,'path');p.setAttribute('d',paths[name]||paths.clock);svg.append(p);return svg;
    }
    function button(text, fn) {
        const b = el('button', text); b.type = 'button'; b.addEventListener('click', fn);
        if(/^(Nova receita|Nova despesa|Registrar baixa|Reconhecer registro|Retomar mesma operação)$/.test(text))b.classList.add('finance-primary');
        if(text==='Cancelar')b.classList.add('finance-danger');
        return b;
    }
    document.querySelectorAll('[data-tab]').forEach(b=>b.prepend(icon(b.dataset.tab)));
    $('dialog-submit').classList.add('finance-primary');
    function actions(...items) { const a = el('div', null, 'finance-actions'); a.append(...items); return a; }
    function money(value) {
        let n = BigInt(value || '0'), sign = n < 0n ? '-' : '';
        if (n < 0n) n = -n;
        return sign + 'R$ ' + String(n / 100n).replace(/\B(?=(\d{3})+(?!\d))/g,'.') + ',' + String(n % 100n).padStart(2,'0');
    }
    function cents(value) {
        const m = /^(\d{1,6})(?:[,.](\d{1,2}))?$/.exec(value.trim());
        if (!m) throw Error('Informe um valor válido em reais.');
        const n = BigInt(m[1]) * 100n + BigInt((m[2] || '').padEnd(2,'0'));
        if (n < 1n || n > 10000000n) throw Error('Valor permitido de R$ 0,01 a R$ 100.000,00.');
        return String(n);
    }
    function stamp(date = new Date()) {
        const p = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', { timeZone:zone, year:'numeric',
            month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',
            hourCycle:'h23',timeZoneName:'longOffset' }).formatToParts(date).map(x=>[x.type,x.value]));
        const offset = p.timeZoneName.replace('GMT','').replace('−','-') || 'Z';
        return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+':'+p.second+offset;
    }
    const today = () => stamp().slice(0,10);
    const dateLabel = d => d ? d.slice(0,10).split('-').reverse().join('/') : '—';
    const query = o => '?' + new URLSearchParams(Object.entries(o).filter(([,v])=>v != null && v !== '')).toString();
    function input(name, title, type='text', value='', options=null, required=true) {
        const label = el('label',title), control = el(options ? 'select' : 'input');
        control.name = name; control.required = required; control.setAttribute('aria-label',title);
        if (!options) control.type = type;
        else for (const [v,t] of options) { const opt = el('option',t); opt.value=v; control.append(opt); }
        control.value = value; label.append(control); fields.append(label); return control;
    }
    function showDialog(title, setup, build) {
        if(recoveryGate!=='clear'){
            status.textContent='Resolva as operações pendentes antes de lançar.';
            refreshRecoveryGate();tab='pendentes';render(true);return;
        }
        if (pending) { status.textContent = 'Existe uma operação sem resposta. Consulte ou repita a mesma operação antes de continuar.'; return; }
        submit.type='submit';submit.onclick=null;
        fields.replaceChildren(); $('dialog-title').textContent = title; $('dialog-status').textContent = '';
        submit.textContent = 'Confirmar'; submit.disabled=false; submit.hidden=false; $('dialog-check').hidden=true;
        $('dialog-cancel').onclick=closeCommand;
        setup(); currentCommand = build; dialog.showModal();
    }
    function value(name) { return new FormData(form).get(name) || ''; }
    function locationField(selected='') {
        input('local','Local de atendimento','text',selected,[['','Sem local'], ...locations.map(l=>[l.id,l.nome])],false);
    }
    async function loadLocations() {
        if (!locations.length) locations = (await api('/locais')).locais;
    }
    async function create(kind) {
        try { await loadLocations(); } catch(e) { status.textContent=e.message; return; }
        showDialog(kind==='receber'?'Nova receita':'Nova despesa',()=>{
            input('descricao','Descrição'); input('valor','Valor em reais','text');
            input('competencia','Competência','date',today()); input('vencimento','Vencimento','date','',null,false);
            locationField();
            if (kind==='receber') {
                const consult=input('consulta','Consulta vinculada (opcional)','text','',[['','Sem consulta']],false);
                let after=null;
                const more=button('Buscar consultas', async()=>{
                    more.disabled=true;
                    try {
                        const r=await api('/consultas'+query({apos:after}));
                        for(const c of r.consultas){const o=el('option','#'+c.id+' · '+c.inicio_utc+' UTC');o.value=c.id;consult.append(o);}
                        after=r.proximo_apos;
                        more.textContent=after?'Mais consultas':'Consultas carregadas';
                        more.disabled=!after;
                    } catch(e){ $('dialog-status').textContent=e.message; more.disabled=false; }
                });
                fields.append(more);
            }
        },()=>({type:'criar',body:{natureza:kind,descricao:value('descricao'),valor_centavos:cents(value('valor')),
            competencia:value('competencia'),vencimento:value('vencimento')||null,local_id:value('local')||null,
            consulta_id:value('consulta')||null}}));
    }
    function movement(o) {
        showDialog(o.natureza==='receber'?'Registrar recebimento manual':'Registrar pagamento manual',()=>{
            input('valor','Valor em reais','text',String(BigInt(o.saldo_centavos)/100n)+','+String(BigInt(o.saldo_centavos)%100n).padStart(2,'0'));
            input('meio','Meio','text','pix',[['pix','Pix'],['credito','Cartão de crédito'],['debito','Cartão de débito'],['dinheiro','Dinheiro'],['outro','Outro']]);
        },()=>{
            const method=value('meio'), card=['credito','debito'].includes(method);
            return {type:'baixar',body:{id:o.id,versao:o.versao,valor_centavos:cents(value('valor')),
                meio:card?'cartao':method,...(card?{modalidade_cartao:method}:{}),efetivado_em:stamp()}};
        });
    }
    async function modify(o,type) {
        try { await loadLocations(); } catch(e){status.textContent=e.message;return;}
        showDialog({cancelar:'Cancelar obrigação',substituir:'Substituir obrigação',retificar:'Retificar local'}[type],()=>{
            input('motivo','Motivo');
            if(type==='retificar')locationField(o.local_id||'');
            if(type==='substituir'){
                input('descricao','Descrição','text',o.descricao); input('valor','Novo valor em reais');
                input('competencia','Competência','date',today());input('vencimento','Vencimento','date','',null,false);locationField(o.local_id||'');
            }
        },()=>({type,body:{id:o.id,versao:o.versao,motivo:value('motivo'),
            ...(type==='retificar'?{local_id:value('local')||null}:{}),
            ...(type==='substituir'?{substituta:{natureza:o.natureza,descricao:value('descricao'),valor_centavos:cents(value('valor')),
                competencia:value('competencia'),vencimento:value('vencimento')||null,local_id:value('local')||null}}:{})}}));
    }
    function refund(o,m) {
        showDialog('Registrar devolução real',()=>{
            input('valor','Valor devolvido em reais');input('motivo','Motivo da devolução');
            input('confirmacao','Confirme a devolução efetiva','text','',[['','Selecione'],['sim','O dinheiro foi devolvido']]);
        },()=>{
            if(value('confirmacao')!=='sim')throw Error('Confirme a devolução efetiva.');
            return {type:'estornar',body:{id:m.id,versao:o.versao,valor_centavos:cents(value('valor')),
                motivo:value('motivo'),confirmacao:true,efetivado_em:stamp()}};
        });
    }
    function lockForm(locked) {
        busy=locked; submit.disabled=locked;
        $('dialog-cancel').disabled=locked; $('dialog-check').disabled=locked;
        for(const control of fields.querySelectorAll('input,select,textarea,button'))control.disabled=locked;
    }
    async function finishRejected(error) {
        // Encerrar no servidor antes de permitir outro identificador.
        const result=await post('/recuperacao/'+pending.id+'/encerrar',{});
        if(result.estado==='confirmada'){
            pending.confirmed=true;await showConfirmed(pending.id);return;
        }
        if(pending.recovered){
            pending=null;dialog.close();submit.type='submit';submit.onclick=null;
            status.textContent=explain(error)+' Crie uma operação corrigida.';
            await refreshRecoveryGate();await render(true);return;
        }
        pending=null; await refreshRecoveryGate();lockForm(false); submit.textContent='Confirmar';
        $('dialog-check').hidden=true;
        $('dialog-status').textContent=explain(error)+' Corrija os campos ou feche o formulário.';
    }
    function recoveryDetails(r) {
        fields.replaceChildren(el('p',r.tipo+' · '+r.id+' · '+r.estado));
        const names={id:'Referência',versao:'Versão',valor_centavos:'Valor',meio:'Meio',
            modalidade_cartao:'Modalidade',competencia:'Competência',natureza:'Natureza',descricao:'Descrição',
            vencimento:'Vencimento',local_id:'Local',consulta_id:'Consulta',motivo:'Motivo',
            efetivado_em:'Efetivação',confirmacao:'Devolução confirmada',substituta:'Substituta'};
        function details(object,parent) {
            for(const [key,v] of Object.entries(object||{})){
                if(v==null)continue;
                if(typeof v==='object'){const group=el('div',names[key]||key);details(v,group);parent.append(group);}
                else parent.append(el('p',(names[key]||key)+' · '+(key==='valor_centavos'?money(v):
                    ['meio','modalidade_cartao'].includes(key)?labels[v]||v:String(v))));
            }
        }
        details(r.resumo,fields);
    }
    async function showConfirmed(id,record=null) {
        const r=record||await api('/recuperacao/'+id);
        if(r.estado!=='confirmada')throw Error('Resultado confirmado ainda indisponível.');
        pending={id,prepared:true,recovered:true,confirmed:true};
        recoveryDetails(r);
        fields.prepend(el('p','Resultado confirmado pelo servidor. Confira os dados antes de reconhecer.'));
        for(const e of r.resultado?.eventos||[])fields.append(el('p',
            'Evento '+e.tipo+' · Sequência '+e.sequencia+
            (e.obrigacao_id?' · Obrigação #'+e.obrigacao_id:'')+(e.movimento_id?' · Movimento #'+e.movimento_id:'')));
        $('dialog-title').textContent='Resultado da operação';
        $('dialog-status').textContent='O registro permanece pendente de reconhecimento.';
        $('dialog-check').hidden=true;submit.hidden=false;submit.type='button';submit.textContent='Reconhecer registro';
        $('dialog-cancel').onclick=closeCommand;
        submit.onclick=async()=>{
            if(busy||!pending||pending.id!==id)return;
            lockForm(true);
            try{
                await post('/recuperacao/'+id+'/confirmar-leitura',{});
                pending=null;dialog.close();submit.onclick=null;submit.type='submit';
                status.textContent='Reconhecimento registrado.';
                await refreshRecoveryGate();await render(true);
            }catch(e){
                $('dialog-status').textContent='Não foi possível confirmar o reconhecimento. O resultado financeiro permanece registrado. Tente reconhecer novamente.';
            }finally{lockForm(false);}
        };
        if(!dialog.open)dialog.showModal();
    }
    async function sendPending() {
        if(!pending || busy)return;
        lockForm(true); $('dialog-status').textContent='Enviando…';
        try {
            if(pending.confirmed){await showConfirmed(pending.id);return;}
            if(!pending.prepared) {
                await post('/recuperacao/preparar',{id:pending.id,tipo:pending.type,dados:pending.body});
                pending.prepared=true;
            }
            await post('/recuperacao/'+pending.id+'/retomar',{reautorizar:false});
            pending.confirmed=true;
            await showConfirmed(pending.id);
        } catch(e) {
            if(e.code==='RECUPERACAO_PENDENTE' && !pending.prepared){
                pending=null;dialog.close();status.textContent='Resolva a operação anterior antes de continuar.';
                await refreshRecoveryGate();tab='pendentes';await render(true);return;
            }
            if(definitive(e)) {
                try {
                    if(pending.prepared) await finishRejected(e);
                    else {pending=null;lockForm(false);$('dialog-status').textContent=explain(e);}
                    return;
                } catch { /* Resultado do encerramento desconhecido. */ }
            }
            $('dialog-status').textContent=explain(e)+' Consulte ou repita a mesma operação.';
            $('dialog-check').hidden=false; submit.textContent=pending?.confirmed?'Exibir resultado':'Repetir mesma operação';
            for(const control of fields.querySelectorAll('input,select,textarea,button'))control.disabled=true;
        } finally {busy=false;submit.disabled=false;$('dialog-cancel').disabled=false;$('dialog-check').disabled=false;}
    }
    async function inspectPending() {
        if(!pending || busy)return;
        lockForm(true);
        try {
            const r=await api('/recuperacao/'+pending.id);
            if(r.estado==='confirmada'){pending.confirmed=true;await showConfirmed(pending.id,r);return;}
            $('dialog-status').textContent='Estado: '+r.estado+'. '+(r.estado==='expirada'?'Encerre antes de criar outra operação.':'Repita com o mesmo identificador.');
        } catch(e){$('dialog-status').textContent=explain(e)+' Não crie outra operação.';}
        finally{lockForm(false);if(pending)for(const control of fields.querySelectorAll('input,select,textarea,button'))control.disabled=true;}
    }
    $('dialog-check').onclick=inspectPending;
    form.addEventListener('submit',async e=>{
        e.preventDefault();
        if(busy)return;
        if(!pending) {
            try { pending={...currentCommand(),id:crypto.randomUUID(),prepared:false}; }
            catch(err){$('dialog-status').textContent=err.message;return;}
        }
        await sendPending();
    });
    async function closeCommand(){
        if(busy)return;
        if(pending?.confirmed){
            pending=null;dialog.close();submit.onclick=null;submit.type='submit';
            status.textContent='Resultado não reconhecido. Consulte as pendências.';
            await refreshRecoveryGate();await render(true);return;
        }
        if(pending){
            if(!confirm('Encerrar esta tentativa? O servidor verificará se ela já foi registrada.'))return;
            lockForm(true);
            try{
                const r=await post('/recuperacao/'+pending.id+'/encerrar',{});
                if(r.estado==='confirmada'){pending.confirmed=true;await showConfirmed(pending.id);return;}
                status.textContent='Tentativa encerrada.';
            }catch(e){
                // Sem preparação confirmada, nenhuma execução foi solicitada.
                if(!(e.status===404 && !pending.prepared)){
                    $('dialog-status').textContent=explain(e)+' Encerramento não confirmado.';return;
                }
            }finally{lockForm(false);}
        }
        pending=null;dialog.close();await refreshRecoveryGate();await render(true);
    }
    $('dialog-cancel').onclick=closeCommand;
    dialog.addEventListener('cancel',e=>{e.preventDefault();$('dialog-cancel').click();});
    function periodForm(onApply) {
        const f=el('form',null,'finance-filters'), a=el('label','De'), b=el('label','Até');
        const x=el('input'), y=el('input'); x.type=y.type='date';x.required=y.required=true;x.value=period.inicio;y.value=period.fim;
        a.append(x);b.append(y);const go=el('button','Aplicar');go.type='submit';f.append(a,b,go);
        f.onsubmit=e=>{e.preventDefault();if(x.value>y.value){status.textContent='Período inválido.';return;}
            period={inicio:x.value,fim:y.value};onApply();};return f;
    }
    function badge(text,tone='') {
        const b=el('span',text,'finance-badge');if(tone)b.dataset.tone=tone;return b;
    }
    function empty(text){return el('p',text,'finance-empty');}
    // Somente apresentação: proporções são calculadas em centavos inteiros.
    const chartColors=['#125bc4','#0d8279','#7046bd','#b56813','#53718e'];
    const magnitude=v=>BigInt(v)<0n?-BigInt(v):BigInt(v);
    const fraction=(v,total)=>total>0n?Number((magnitude(v)*10000n+total/2n)/total)/100:0;
    function comparisonChart(entries) {
        const panel=el('section',null,'finance-panel finance-chart');
        panel.append(el('p','COMPARATIVO DO PERÍODO','finance-chart-kicker'),el('h3','Receitas e despesas'));
        const values=entries.map(([,v])=>BigInt(v)), positive=values.reduce((a,v)=>v>a?v:a,0n);
        const negative=values.reduce((a,v)=>-v>a?-v:a,0n), range=positive+negative;
        if(!range){panel.append(el('p','Sem movimentações no período.','finance-muted'));return panel;}
        const plot=el('div',null,'finance-column-plot');plot.setAttribute('aria-hidden','true');
        const baseline=range?Number(positive*10000n/range)/100:100;
        plot.style.setProperty('--baseline',baseline+'%');
        const legend=el('ul',null,'finance-chart-legend');
        entries.forEach(([name,v,tone])=>{
            const col=el('div',null,'finance-column'), fill=el('span',null,'finance-column-fill');
            const pct=fraction(v,range);
            fill.dataset.tone=BigInt(v)<0n||tone==='negative'?'negative':'positive';
            fill.style.height=pct+'%';
            fill.style.top=(BigInt(v)<0n?baseline:baseline-pct)+'%';
            col.append(fill);plot.append(col);
            const item=el('li'), dot=el('span',null,'finance-chart-dot');
            dot.dataset.tone=fill.dataset.tone;dot.setAttribute('aria-hidden','true');
            item.append(dot,el('span',name),el('strong',money(v)));legend.append(item);
        });
        panel.append(plot,legend);return panel;
    }
    function paymentChart(entries) {
        const panel=el('section',null,'finance-panel finance-chart');
        panel.append(el('p','DISTRIBUIÇÃO DO PERÍODO','finance-chart-kicker'),el('h3','Receitas por meio de pagamento'));
        const values=entries.map(([,v])=>BigInt(v)), total=values.reduce((a,v)=>a+v,0n);
        if(!entries.length){panel.append(el('p','Sem movimentações no período.','finance-muted'));return panel;}
        const valid=total>0n&&values.every(v=>v>=0n);
        const body=el('div',null,'finance-donut-body'), legend=el('ul',null,'finance-chart-legend');
        if(valid){
            const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg');
            svg.setAttribute('viewBox','0 0 120 120');svg.setAttribute('aria-hidden','true');svg.classList.add('finance-donut');
            function circle(color,dash,offset){
                const c=document.createElementNS(ns,'circle');
                for(const [k,v] of Object.entries({cx:60,cy:60,r:46,fill:'none',stroke:color,'stroke-width':16,
                    pathLength:100,...(dash==null?{}:{'stroke-dasharray':dash+' '+(100-dash),'stroke-dashoffset':-offset,transform:'rotate(-90 60 60)'})}))c.setAttribute(k,v);
                svg.append(c);
            }
            circle('#e1eaf5');let offset=0;
            values.forEach((v,i)=>{const pct=fraction(v,total);if(pct>0)circle(chartColors[i%chartColors.length],pct,offset);offset+=pct;});
            const ring=el('div',null,'finance-donut-wrap'), center=el('div',null,'finance-donut-center');
            center.append(el('small','Total'),el('strong',money(total)));ring.append(svg,center);body.append(ring);
        }else panel.append(el('p','Valores líquidos não permitem distribuição circular. Consulte os valores por meio.','finance-muted'));
        entries.forEach(([name,v],i)=>{
            const item=el('li'), dot=el('span',null,'finance-chart-dot');
            dot.style.backgroundColor=chartColors[i%chartColors.length];dot.setAttribute('aria-hidden','true');
            item.append(dot,el('span',name),el('strong',money(v)));
            if(valid)item.append(el('small',fraction(v,total).toLocaleString('pt-BR',{maximumFractionDigits:2})+'%'));
            legend.append(item);
        });
        body.append(legend);panel.append(body);return panel;
    }
    function movementRow(m){
        const row=el('article',null,'finance-row'), head=el('div',null,'finance-row-head');
        const reversal=m.tipo==='estorno', incoming=m.direcao==='entrada';
        const title=reversal?'Estorno':incoming?'Entrada':'Saída';
        head.append(badge(title,reversal?'warning':incoming?'positive':'negative'),el('strong',money(m.valor_centavos),'finance-amount'));
        row.append(head,el('p',(labels[m.modalidade_cartao?'cartao_'+m.modalidade_cartao:m.meio]||m.meio||'—')+' · '+dateLabel(m.data_local)));
        return row;
    }
    async function overview(target,n) {
        const currentTab=tab,currentPeriod={...period};
        target.append(periodForm(()=>render(true)));
        const data=await api('/resumo'+query({...currentPeriod,corte:cut}));
        if(n!==generation)return;
        cut=data.corte;
        const names=[
            ['receitas_recebidas','Receitas recebidas','positive','positive'],
            ['a_receber','Contas a receber','receber','receivable'],
            ['a_pagar','Contas a pagar','pagar','payable'],
            ['despesas_pagas','Despesas pagas','negative','negative'],
            ['receitas_previstas','Receitas previstas','receber','forecast-in'],
            ['despesas_previstas','Despesas previstas','pagar','forecast-out'],
            ['vencidas','Saldo vencido','clock','overdue']
        ];
        const grid=el('div',null,'finance-grid');
        function card(name,v,ic,tone){
            const c=el('div',null,'finance-card'), top=el('div',null,'finance-card-top'), mark=el('span',null,'finance-card-icon');
            c.dataset.tone=tone;mark.append(icon(ic));top.append(el('span',name),mark);
            c.append(top,el('strong',money(v)));
            if(tone==='featured'&&name==='Saldo de caixa no período'){
                c.classList.add('finance-cash-hero');
                c.append(el('small',dateLabel(currentPeriod.inicio)+' a '+dateLabel(currentPeriod.fim),'finance-hero-period'));
            }
            grid.append(c);
        }
        card('Saldo de caixa no período',data.saldo_periodo,'caixa','featured');
        card('Saldo acumulado de caixa',data.saldo_caixa,'caixa','featured');
        for(const [key,name,ic,tone] of names)card(name,data.competencia_e_caixa[key],ic,tone);
        target.append(el('h2',currentTab==='relatorios'?'Resumo do período':'Indicadores financeiros'),grid,
            el('p','Previstos e pendências por competência. Caixa pela data efetiva. O saldo do período não inclui saldo anterior.','finance-caption'));
        const panels=el('div',null,'finance-panels');
        panels.append(comparisonChart([
            ['Receitas recebidas',data.competencia_e_caixa.receitas_recebidas],
            ['Despesas pagas',data.competencia_e_caixa.despesas_pagas,'negative']]),
            paymentChart(Object.entries(data.receitas_por_meio).map(([k,v])=>[labels[k]||k,v])));
        target.append(panels);
        if(currentTab==='relatorios'){
            const page=await api('/movimentos'+query({...currentPeriod,corte:cut,limite:25,apos:cursor}));
            if(n!==generation)return;
            target.append(el('h3','Movimentações do período'));
            if(!page.movimentos.length)target.append(empty('Sem movimentos no período.'));
            for(const m of page.movimentos)target.append(movementRow(m));
            paging(target,page.proximo_apos,n);
        } else {
            const page=await api('/movimentos'+query({...currentPeriod,corte:cut,limite:5}));
            if(n!==generation)return;
            target.append(el('h3','Movimentações do período'));
            if(!page.movimentos.length)target.append(empty('Sem movimentos no período.'));
            for(const m of page.movimentos)target.append(movementRow(m));
            if(page.proximo_apos)target.append(button('Ver movimentações',()=>{tab='relatorios';render(true);}));
        }
        target.append(el('p','Corte transacional '+data.corte,'finance-caption'));
    }
    async function history(o) {
        let after=null, fixed=null;
        async function page(){
            const r=await api('/obrigacoes/'+o.id+'/historico'+query({apos:after,corte:fixed,limite:50}));
            fixed=r.corte;
            if(!after){fields.replaceChildren();$('dialog-title').textContent='Histórico da obrigação #'+o.id;}
            more.remove();
            for(const e of r.eventos){
                const row=el('div',e.sequencia+' · '+e.tipo+(e.movimento?' · '+money(e.movimento.valor_centavos):''),'finance-row');
                if(e.movimento?.tipo==='baixa' && ['aberta','parcial','quitada'].includes(o.estado))
                    row.append(actions(button('Estornar',()=>{dialog.close();refund(o,e.movimento);})));
                fields.append(row);
            }
            after=r.proximo_apos;if(after)fields.append(more);
        }
        const more=button('Mais eventos',()=>page().catch(e=>{$('dialog-status').textContent=e.message;}));
        submit.type='submit';submit.onclick=null;
        fields.replaceChildren();$('dialog-status').textContent='';submit.hidden=true;$('dialog-check').hidden=true;dialog.showModal();
        try {await page();}catch(e){$('dialog-status').textContent=e.message;}
        $('dialog-cancel').onclick=()=>{dialog.close();submit.hidden=false;};
    }
    function obligationRow(o) {
        const row=el('article',null,'finance-row'), head=el('div',null,'finance-row-head');
        const title=el('div');title.append(el('h3',o.descricao),badge(states[o.estado]||o.estado,
            o.estado==='quitada'?'positive':o.estado==='cancelada'?'negative':'warning'));
        head.append(title,el('strong',money(o.valor_centavos),'finance-amount'));
        row.append(head,el('p','Saldo '+money(o.saldo_centavos)+' · Competência '+dateLabel(o.competencia)+' · Vencimento '+dateLabel(o.vencimento)));
        const a=actions(button('Histórico',()=>history(o)));
        if(['aberta','parcial'].includes(o.estado))a.append(button('Registrar baixa',()=>movement(o)));
        if(['aberta','parcial','quitada'].includes(o.estado))a.append(button('Retificar local',()=>modify(o,'retificar')));
        if(['aberta','cancelada'].includes(o.estado) && o.pago_centavos==='0') {
            if(o.estado==='aberta')a.append(button('Cancelar',()=>modify(o,'cancelar')));
            a.append(button('Substituir',()=>modify(o,'substituir')));
        }
        row.append(a);return row;
    }
    async function obligations(target,n) {
        const top=el('div',null,'finance-section-head');
        top.append(el('h2',tab==='receber'?'Contas a receber':'Contas a pagar'),button(tab==='receber'?'Nova receita':'Nova despesa',()=>create(tab)));
        target.append(top);
        const filters=el('div',null,'finance-filters'), label=el('label','Estado'), filter=el('select');
        filter.setAttribute('aria-label','Estado');
        for(const [k,v] of [['','Todos os estados'],...Object.entries(states)]){const o=el('option',v);o.value=k;filter.append(o);}
        const selected=window.financeFilter||'';filter.value=selected;
        filter.onchange=()=>{window.financeFilter=filter.value;render(true);};label.append(filter);filters.append(label);target.append(filters);
        const r=await api('/obrigacoes'+query({natureza:tab,estado:selected,limite:25,apos:cursor,corte:cut}));
        if(n!==generation)return;
        cut=r.corte;
        if(!r.obrigacoes.length)target.append(empty('Nenhuma obrigação encontrada para este filtro.'));
        for(const o of r.obrigacoes)target.append(obligationRow(o));
        paging(target,r.proximo_apos,n);
    }
    function paging(target,next,n) {
        const a=actions();
        if(stack.length)a.append(button('Anterior',()=>{if(n!==generation)return;cursor=stack.pop();render();}));
        if(next)a.append(button('Próxima página',()=>{if(n!==generation)return;stack.push(cursor);cursor=next;render();}));
        target.append(a);
    }
    async function movements(target,n){
        const r=await api('/movimentos'+query({limite:25,apos:cursor,corte:cut}));if(n!==generation)return;cut=r.corte;
        target.append(el('h2','Movimentações'));
        if(!r.movimentos.length)target.append(empty('Nenhuma movimentação.'));
        for(const m of r.movimentos)target.append(movementRow(m));
        paging(target,r.proximo_apos,n);
    }
    function simulate(target) {
        target.append(el('h2','Simulação de cobranças'),el('p','Simulação local e temporária. Nenhum dinheiro é movimentado e nenhuma baixa é criada.','finance-caption'));
        const f=el('form',null,'finance-filters'), l=el('label','Valor em reais'), v=el('input');
        v.required=true;v.value=simulationDraft.value;v.oninput=()=>{simulationDraft.value=v.value;};l.append(v);f.append(l);
        const set=el('fieldset',null,'finance-methods');set.append(el('legend','Meio de pagamento'));
        for(const [key,name,ic] of [['pix','Pix','pix'],['credito','Cartão de crédito','card'],['debito','Cartão de débito','card']]){
            const label=el('label'), radio=el('input');radio.type='radio';radio.name='meio-simulacao';radio.value=key;radio.checked=key===simulationDraft.method;
            radio.onchange=()=>{simulationDraft.method=key;};label.append(radio,icon(ic),el('span',name));set.append(label);
        }
        const go=el('button','Simular','finance-primary');go.type='submit';f.append(go);
        f.onsubmit=e=>{e.preventDefault();try{simulation=FinanceSimulation.create(crypto.randomUUID(),cents(v.value),simulationDraft.method);render();}catch(err){status.textContent=err.message;}};
        target.append(set,f);
        if(simulation){
            const panel=el('section',null,'finance-panel');panel.append(el('h3','Resumo da simulação'),
                el('p',money(simulation.amount)+' · '+({pix:'Pix',credito:'Cartão de crédito',debito:'Cartão de débito'}[simulation.method]||'Meio selecionado')),
                badge(({pendente:'Pendente',confirmada:'Confirmada',cancelada:'Cancelada',expirada:'Expirada'})[simulation.state],
                    ({pendente:'warning',confirmada:'positive',cancelada:'negative',expirada:'neutral'})[simulation.state]));
            const audit=el('details');audit.append(el('summary','Identificador para auditoria'),el('p',simulation.id));panel.append(audit);
            if(simulation.state==='pendente'){
                const controls=actions();
                for(const state of ['confirmada','cancelada','expirada']){
                    const action=button('Simular '+state,()=>{
                        try {simulation=FinanceSimulation.apply(simulation,{id:simulation.id,amount:simulation.amount,
                            eventId:crypto.randomUUID(),version:1,state});render();}catch(e){status.textContent=e.message;}
                    });
                    if(state==='confirmada')action.classList.add('finance-primary');
                    if(state==='cancelada')action.classList.add('finance-danger');
                    controls.append(action);
                }
                panel.append(controls);
            }
            target.append(panel);
        }
    }
    async function recoveryTab(target,n){
        target.append(el('h2','Operações pendentes'),el('p','Somente operações do titular neste consultório. Uma nova sessão exige confirmação explícita.'));
        const r=await api('/recuperacao'+query({apos:cursor}));
        if(n!==generation)return;
        if(!r.operacoes.length)target.append(el('p','Nenhuma operação pendente.'));
        for(const item of r.operacoes){
            const row=el('article',null,'finance-row');
            const titles={criar:'Criação de obrigação',baixar:'Baixa',estornar:'Estorno',cancelar:'Cancelamento',
                substituir:'Substituição',retificar:'Retificação'};
            const head=el('div',null,'finance-row-head');
            head.append(el('h3',titles[item.tipo]||'Operação financeira'),badge(item.estado,'warning'));
            const audit=el('details');audit.append(el('summary','Identificador para auditoria'),el('p',item.id));
            row.append(head,audit,actions(button('Revisar',()=>reviewRecovery(item.id))));target.append(row);
        }
        paging(target,r.proximo_apos,n);
    }
    async function reviewRecovery(id){
        if(busy||pending||dialog.open)return;
        busy=true;
        try{
            const r=await api('/recuperacao/'+id);
            if(dialog.open)return;
            if(r.estado==='confirmada'){await showConfirmed(id,r);return;}
            recoveryDetails(r);
            fields.append(el('p','Comprovante válido até '+new Date(r.expira_em).toLocaleString('pt-BR')));
            $('dialog-title').textContent='Revisar operação';
            $('dialog-status').textContent=r.outra_sessao?'Esta operação foi preparada em outra sessão.':'';
            $('dialog-check').hidden=true;submit.hidden=false;submit.textContent=r.estado==='confirmada'?'Reconhecer registro':
                r.estado==='expirada'?'Encerrar tentativa':'Retomar mesma operação';
            $('dialog-cancel').disabled=false;
            pending={id,prepared:true,recovered:true};
            $('dialog-cancel').onclick=closeCommand;
            currentCommand=null;
            submit.type='button';
            submit.onclick=async()=>{
                if(busy||!pending)return;
                if(pending.confirmed){
                    try{await showConfirmed(id);}catch(e){$('dialog-status').textContent=explain(e);}
                    return;
                }
                if(r.estado==='expirada'){await closeCommand();return;}
                if(r.estado!=='confirmada'&&r.outra_sessao&&!confirm('Reautorizar esta operação na sessão atual?'))return;
                lockForm(true);
                try{
                    await post('/recuperacao/'+id+'/retomar',{reautorizar:r.outra_sessao});
                    pending.confirmed=true;
                    await showConfirmed(id);
                }catch(e){
                    if(definitive(e)){
                        try{await finishRejected(e);return;}catch{}
                    }
                    $('dialog-status').textContent=explain(e)+' Consulte o estado antes de tentar novamente.';
                }finally{lockForm(false);}
            };
            dialog.showModal();
        }catch(e){status.textContent=explain(e);}finally{busy=false;}
    }
    async function render(reset=false){
        if(reset){cut=null;cursor=null;stack=[];}
        const n=++generation, target=el('div');root.replaceChildren(el('p','Carregando…'));
        document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-current',b.dataset.tab===tab?'page':'false'));
        try{
            if(tab==='overview'||tab==='relatorios')await overview(target,n);
            else if(tab==='receber'||tab==='pagar')await obligations(target,n);
            else if(tab==='movimentos')await movements(target,n);
            else if(tab==='pendentes')await recoveryTab(target,n);
            else simulate(target);
            if(n===generation){root.replaceChildren(target);document.dispatchEvent(new Event('vitalis:finance-ready'));}
        }catch(e){if(n===generation)root.replaceChildren(el('p',e.message),button('Tentar novamente',()=>render(true)));}
    }
    document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
        tab=b.dataset.tab;window.financeFilter='';
        if(location.hash!=='#'+tab)history.replaceState(null,'','#'+tab);render(true);
    });
    window.addEventListener('hashchange',()=>{
        const next=location.hash.slice(1)||'overview';
        const control=[...document.querySelectorAll('[data-tab]')].find(b=>b.dataset.tab===next);
        if(control && !$('finance-workspace').hidden && next!==tab)control.click();
    });
    (async()=>{
        if(!session.clinicToken){status.textContent='Selecione um consultório autorizado.';return;}
        try{
            const cap=await api('/capacidade');
            if(!cap.autorizado||cap.ambiente!=='sintetico')throw Error('Acesso indisponível.');
            zone=cap.fuso;period={inicio:today().slice(0,7)+'-01',fim:today()};
            status.textContent='';await refreshRecoveryGate();$('finance-workspace').hidden=false;await render(true);
        }catch{status.textContent='Financeiro indisponível ou acesso não autorizado.';}
    })();
})();
