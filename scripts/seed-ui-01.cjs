// Exclusivo do script de homologação UI-01. Usa os contratos financeiros existentes.
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const base = 'http://127.0.0.1:3000/api';
async function request(path, token, body) {
    const response = await fetch(base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    if (!response.ok) throw Error('Falha HTTP ' + response.status);
    return response.json();
}
async function main() {
    if (process.env.NODE_ENV !== 'test' || process.env.FINANCE_SYNTHETIC_API !== '1'
        || process.env.DB_DATABASE !== 'vitalis_finance_b2_test'
        || !['127.0.0.1', 'localhost'].includes(process.env.DB_HOST)) throw Error('Ambiente não autorizado.');
    const credentials = await fs.readFile(process.argv[2], 'utf8');
    const password = /Senha sintética: (.+)/.exec(credentials)?.[1];
    if (!password) throw Error('Credenciais sintéticas indisponíveis.');
    const identity = await request('/auth/login', null, { email: 'titular.b3@example.test', senha: password });
    if (identity.clinicas.length !== 1) throw Error('Contexto sintético inesperado.');
    const { token } = await request('/auth/select-clinic', identity.token, { clinica_id: Number(identity.clinicas[0].id) });
    const finance = (p, body) => request('/financeiro/v1' + p, token, body);
    async function operation(tipo, dados) {
        const id = randomUUID();
        await finance('/recuperacao/preparar', { id, tipo, dados });
        await finance('/recuperacao/' + id + '/retomar', { reautorizar: false });
        await finance('/recuperacao/' + id + '/confirmar-leitura', {});
    }
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const stamp = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
        second: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() - 5000)).replace(' ', 'T') + '-03:00';
    await operation('criar', { natureza: 'receber', descricao: 'Consulta sintética UI-01', valor_centavos: '20000', competencia: day });
    await operation('criar', { natureza: 'pagar', descricao: 'Material sintético UI-01', valor_centavos: '8000', competencia: day });
    async function obligations() { return (await finance('/obrigacoes?limite=200')).obrigacoes; }
    async function pay(name, amount, meio, modalidade) {
        const o = (await obligations()).find(x => x.descricao === name);
        if (!o) throw Error('Obrigação sintética não encontrada.');
        await operation('baixar', { id: o.id, versao: o.versao, valor_centavos: amount, meio,
            ...(modalidade ? { modalidade_cartao: modalidade } : {}), efetivado_em: stamp() });
    }
    await pay('Consulta sintética UI-01', '5000', 'pix');
    await pay('Consulta sintética UI-01', '10000', 'cartao', 'credito');
    await pay('Consulta sintética UI-01', '5000', 'cartao', 'debito');
    await pay('Material sintético UI-01', '8000', 'pix');
    const movements = (await finance('/movimentos?limite=200')).movimentos;
    const credit = movements.find(x => x.modalidade_cartao === 'credito' && x.tipo === 'baixa');
    const receivable = (await obligations()).find(x => x.descricao === 'Consulta sintética UI-01');
    if (!credit || !receivable) throw Error('Movimento sintético não encontrado.');
    await operation('estornar', { id: credit.id, versao: receivable.versao, valor_centavos: '2000',
        motivo: 'Estorno sintético UI-01', confirmacao: true, efetivado_em: stamp() });
    // Confere o cenário A antes de acrescentar pendências para demonstração.
    const summary=await finance('/resumo?inicio='+day+'&fim='+day);
    const totals=summary.competencia_e_caixa;
    if(summary.saldo_periodo!=='10000'||totals.receitas_recebidas!=='18000'||totals.despesas_pagas!=='8000'
        ||totals.a_receber!=='2000'||totals.a_pagar!=='0'||String(summary.corte)!=='7')throw Error('Cenário A divergente.');
    // Obrigações futuras demonstram pendências sem retroatividade ou baixas artificiais.
    const next=new Date(Date.now()+86400000);
    const tomorrow=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(next);
    await operation('criar',{natureza:'pagar',descricao:'Serviço sintético pendente',valor_centavos:'6000',competencia:day,vencimento:tomorrow});
    await operation('criar',{natureza:'receber',descricao:'Atendimento sintético previsto',valor_centavos:'4000',competencia:day,vencimento:tomorrow});
    console.log('Cenário financeiro sintético preenchido. Caixa R$ 100,00; receitas líquidas R$ 180,00; despesas R$ 80,00; a receber R$ 60,00; a pagar R$ 60,00.');
}
main().catch(() => { console.error('Não foi possível preparar o cenário UI-01.'); process.exitCode = 1; });
