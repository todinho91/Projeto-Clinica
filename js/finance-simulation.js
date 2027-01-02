(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.FinanceSimulation=factory();})(globalThis,()=>{
    // Simulação volátil, sem rede, QR bancário ou efeito no livro.
    function create(id, amount, method, now=Date.now()) {
        if(!/^[1-9]\d*$/.test(amount)||!['pix','credito','debito'].includes(method))throw Error('Dados inválidos');
        return {id,amount,method,expires:now+300000,state:'pendente',version:0,seen:[]};
    }
    function apply(record,event,now=Date.now()){
        if(event.id!==record.id||event.amount!==record.amount)throw Error('Valor ou cobrança divergente');
        if(record.seen.includes(event.eventId))return record;
        if(!event.eventId||!Number.isSafeInteger(event.version))throw Error('Evento inválido');
        if(event.version<=record.version)return record;
        if(record.state!=='pendente')throw Error('Estado final');
        const state=now>=record.expires?'expirada':event.state;
        if(!['confirmada','cancelada','expirada'].includes(state))throw Error('Estado inválido');
        return {...record,state,version:event.version,seen:[...record.seen,event.eventId]};
    }
    return {create,apply};
});
