(() => {
    const $ = id => document.getElementById(id);
    const root = $('finance-content'), status = $('finance-status'), dialog = $('finance-dialog');
    const fields = $('dialog-fields'), form = $('finance-form'), submit = $('dialog-submit');
    const api = (path, options = {}) => apiRequest('/financeiro/v1' + path, options);
    const labels = { pix:'Pix', cartao:'Cartão', cartao_credito:'Cartão de crédito',
        cartao_debito:'Cartão de débito', dinheiro:'Dinheiro', outro:'Outro' };
    const states = { aberta:'Pendente', parcial:'Parcial', quitada:'Quitada', cancelada:'Cancelada', substituida:'Substituída' };
    let tab = 'overview', zone = 'America/Sao_Paulo', cut = null, cursor = null, stack = [], generation = 0;
    let period, locations = [], currentCommand = null, pending = null, simulation = null;
    function el(tag, text, cls) {
        const e = document.createElement(tag);
        if (text != null) e.textContent = text;
        if (cls) e.className = cls;
        return e;
    }
    function button(text, fn) {
        const b = el('button', text); b.type = 'button'; b.addEventListener('click', fn); return b;
    }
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
        if (pending) { status.textContent = 'Existe uma operação sem resposta. Consulte ou repita a mesma operação antes de continuar.'; return; }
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
    async function sendPending() {
        if(!pending || submit.disabled) return;
        submit.disabled=true; $('dialog-status').textContent='Enviando…';
        try {
            if(!pending.proof) pending.proof=await api('/operacoes/preparar',{method:'POST',body:JSON.stringify({tipo:pending.type})});
            await api('/operacoes/'+pending.type+'/executar',{method:'POST',
                body:JSON.stringify({dados:pending.body,comprovante:pending.proof.comprovante}),
                headers:{'Idempotency-Key':pending.proof.id}});
            pending=null; dialog.close(); status.textContent='Operação registrada.'; await render(true);
        } catch(e) {
            $('dialog-status').textContent=e.message+' Se houve falha de comunicação, consulte ou repita com o mesmo identificador.';
            $('dialog-check').hidden=!pending?.proof;
            submit.textContent='Repetir mesma operação'; submit.disabled=false;
            for(const control of fields.querySelectorAll('input,select,textarea,button'))control.disabled=true;
        }
    }
    $('dialog-check').onclick=async()=>{
        if(!pending?.proof)return;
        try {
            await api('/operacoes/'+pending.proof.id);
            pending=null;dialog.close();status.textContent='Operação localizada.';await render(true);
        } catch { $('dialog-status').textContent='Operação ainda não localizada ou consulta indisponível. Repita com a mesma prova.'; }
    };
    form.addEventListener('submit',async e=>{
        e.preventDefault();
        if(!pending) {
            try { pending=currentCommand(); } catch(err){$('dialog-status').textContent=err.message;return;}
        }
        await sendPending();
    });
    function closeCommand(){
        if(pending?.proof && !confirm('A operação pode ter sido recebida. Consulte seu estado antes de abandonar. Fechar?'))return;
        if(pending?.proof) {status.textContent='Operação pendente de verificação: '+pending.proof.id;return;}
        pending=null;dialog.close();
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
    async function overview(target) {
        target.append(periodForm(()=>render(true)));
        const data=await api('/resumo'+query({...period,corte:cut}));
        cut=data.corte;
        const names={receitas_previstas:'Receitas previstas',despesas_previstas:'Despesas previstas',a_receber:'A receber',
            a_pagar:'A pagar',vencidas:'Saldo vencido',receitas_recebidas:'Receitas recebidas',despesas_pagas:'Despesas pagas'};
        const grid=el('div',null,'finance-grid');
        for(const [key,name] of Object.entries(names)) {
            const c=el('div',name,'finance-card');c.append(el('strong',money(data.competencia_e_caixa[key])));grid.append(c);
        }
        const c=el('div','Saldo de caixa no período','finance-card');c.append(el('strong',money(data.saldo_periodo)));grid.append(c);
        const total=el('div','Saldo acumulado de caixa','finance-card');total.append(el('strong',money(data.saldo_caixa)));grid.append(total);
        target.append(grid,el('p','Previstos e pendências por competência. Recebimentos, pagamentos e caixa pela data efetiva. O saldo do período não inclui saldo anterior.'));
        target.append(el('h3','Receitas por meio de pagamento'));
        const entries=Object.entries(data.receitas_por_meio);
        if(!entries.length)target.append(el('p','Sem movimentos no período.'));
        for(const [key,v] of entries)target.append(el('p',(labels[key]||key)+' · '+money(v)));
        target.append(el('small','Corte transacional '+data.corte));
        if(tab==='relatorios'){
            const page=await api('/movimentos'+query({...period,corte:cut,limite:25,apos:cursor}));
            target.append(el('h3','Movimentações do período'));
            if(!page.movimentos.length)target.append(el('p','Sem movimentos no período.'));
            for(const m of page.movimentos)target.append(el('div',m.tipo+' · '+m.direcao+' · '+money(m.valor_centavos)+' · '+dateLabel(m.data_local),'finance-row'));
            paging(target,page.proximo_apos);
        }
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
        fields.replaceChildren();$('dialog-status').textContent='';submit.hidden=true;$('dialog-check').hidden=true;dialog.showModal();
        try {await page();}catch(e){$('dialog-status').textContent=e.message;}
        $('dialog-cancel').onclick=()=>{dialog.close();submit.hidden=false;};
    }
    function obligationRow(o) {
        const row=el('article',null,'finance-row');
        row.append(el('h3',o.descricao),el('p',states[o.estado]+' · '+money(o.valor_centavos)+' · Saldo '+money(o.saldo_centavos)),
            el('p','Competência '+dateLabel(o.competencia)+' · Vencimento '+dateLabel(o.vencimento)));
        const a=actions(button('Histórico',()=>history(o)));
        if(['aberta','parcial'].includes(o.estado))a.append(button('Registrar baixa',()=>movement(o)));
        if(['aberta','parcial','quitada'].includes(o.estado))a.append(button('Retificar local',()=>modify(o,'retificar')));
        if(['aberta','cancelada'].includes(o.estado) && o.pago_centavos==='0') {
            if(o.estado==='aberta')a.append(button('Cancelar',()=>modify(o,'cancelar')));
            a.append(button('Substituir',()=>modify(o,'substituir')));
        }
        row.append(a);return row;
    }
    async function obligations(target) {
        target.append(actions(button(tab==='receber'?'Nova receita':'Nova despesa',()=>create(tab))));
        const filter=el('select');filter.setAttribute('aria-label','Estado');
        for(const [k,v] of [['','Todos os estados'],...Object.entries(states)]){const o=el('option',v);o.value=k;filter.append(o);}
        const selected=window.financeFilter||'';filter.value=selected;
        filter.onchange=()=>{window.financeFilter=filter.value;render(true);};target.append(filter);
        const r=await api('/obrigacoes'+query({natureza:tab,estado:selected,limite:25,apos:cursor,corte:cut}));
        cut=r.corte;
        if(!r.obrigacoes.length)target.append(el('p','Nenhuma obrigação encontrada.'));
        for(const o of r.obrigacoes)target.append(obligationRow(o));
        paging(target,r.proximo_apos);
    }
    function paging(target,next) {
        const a=actions();
        if(stack.length)a.append(button('Anterior',()=>{cursor=stack.pop();render();}));
        if(next)a.append(button('Próxima página',()=>{stack.push(cursor);cursor=next;render();}));
        target.append(a);
    }
    async function movements(target){
        const r=await api('/movimentos'+query({limite:25,apos:cursor,corte:cut}));cut=r.corte;
        if(!r.movimentos.length)target.append(el('p','Nenhuma movimentação.'));
        for(const m of r.movimentos)target.append(el('div',m.tipo+' · '+m.direcao+' · '+money(m.valor_centavos)+' · '+
            (labels[m.modalidade_cartao?'cartao_'+m.modalidade_cartao:m.meio]||m.meio)+' · '+dateLabel(m.data_local),'finance-row'));
        paging(target,r.proximo_apos);
    }
    function simulate(target) {
        target.append(el('p','Simulação local e temporária. Nenhum dinheiro é movimentado e nenhuma baixa é criada.'));
        const f=el('form',null,'finance-filters'), l=el('label','Valor em reais'), v=el('input'), m=el('select');
        v.required=true;l.append(v);m.setAttribute('aria-label','Meio');
        for(const key of ['pix','credito','debito']){const op=el('option',key);op.value=key;m.append(op);}
        const go=el('button','Simular');go.type='submit';f.append(l,m,go);
        f.onsubmit=e=>{e.preventDefault();try{simulation=FinanceSimulation.create(crypto.randomUUID(),cents(v.value),m.value);render();}catch(err){status.textContent=err.message;}};
        target.append(f);
        if(simulation){
            target.append(el('p','Simulação '+simulation.id+' · '+money(simulation.amount)+' · '+simulation.state));
            if(simulation.state==='pendente')for(const state of ['confirmada','cancelada','expirada'])
                target.append(button('Simular '+state,()=>{
                    try {simulation=FinanceSimulation.apply(simulation,{id:simulation.id,amount:simulation.amount,
                        eventId:crypto.randomUUID(),version:1,state});render();}catch(e){status.textContent=e.message;}
                }));
        }
    }
    async function render(reset=false){
        if(reset){cut=null;cursor=null;stack=[];}
        const n=++generation, target=el('div');root.replaceChildren(el('p','Carregando…'));
        document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-current',b.dataset.tab===tab?'page':'false'));
        try{
            if(tab==='overview'||tab==='relatorios')await overview(target);
            else if(tab==='receber'||tab==='pagar')await obligations(target);
            else if(tab==='movimentos')await movements(target);
            else simulate(target);
            if(n===generation)root.replaceChildren(target);
        }catch(e){if(n===generation)root.replaceChildren(el('p',e.message),button('Tentar novamente',()=>render(true)));}
    }
    document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
        tab=b.dataset.tab;window.financeFilter='';render(true);
    });
    (async()=>{
        if(!session.clinicToken){status.textContent='Selecione um consultório autorizado.';return;}
        try{
            const cap=await api('/capacidade');
            if(!cap.autorizado||cap.ambiente!=='sintetico')throw Error('Acesso indisponível.');
            zone=cap.fuso;period={inicio:today().slice(0,7)+'-01',fim:today()};
            status.textContent='';$('finance-workspace').hidden=false;await render(true);
        }catch{status.textContent='Financeiro indisponível ou acesso não autorizado.';}
    })();
})();
