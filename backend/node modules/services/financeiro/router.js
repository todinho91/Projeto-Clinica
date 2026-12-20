const express = require('express');
const service = require('./service');
const V = require('./validation');

function syntheticEnabled(env = process.env) {
    return env.NODE_ENV === 'test' && env.FINANCE_SYNTHETIC_API === '1'
        && ['127.0.0.1', 'localhost'].includes(env.DB_HOST)
        && env.DB_DATABASE === 'vitalis_finance_b2_test'
        && typeof env.FINANCE_OPERATION_KEY === 'string' && Buffer.byteLength(env.FINANCE_OPERATION_KEY) >= 32
        && env.FINANCE_OPERATION_KEY !== env.JWT_SECRET;
}
function createFinanceRouter(pool) {
    if (!syntheticEnabled()) throw new Error('API financeira restrita a testes sintéticos.');
    const router = express.Router();
    const auth = req => ({ ...req.auth, userId: req.userId });
    const wrap = handler => async (req, res) => {
        res.set({ 'Cache-Control': 'no-store, private', Pragma: 'no-cache' });
        try { return res.json(await handler(req)); }
        catch (error) {
            if (error instanceof V.FinanceError) return res.status(error.status).json({ error: error.code });
            return res.status(500).json({ error: 'FINANCEIRO_ERRO_INTERNO' });
        }
    };
    router.post('/operacoes/preparar', wrap(req => {
        V.fields(req.body, ['tipo']);
        return service.prepare(pool, auth(req), req.body.tipo, process.env.FINANCE_OPERATION_KEY);
    }));
    router.get('/operacoes/:id', wrap(req => service.operation(pool, auth(req), req.params.id)));
    router.post('/operacoes/:tipo/executar', wrap(req => {
        V.fields(req.body, ['dados','comprovante']);
        return service.execute(pool, auth(req), req.params.tipo, req.body.dados, req.body.comprovante,
            req.get('Idempotency-Key'), process.env.FINANCE_OPERATION_KEY);
    }));
    // O comprovante é obtido em /operacoes/preparar e enviado no cabeçalho.
    const command = (type, parameter = null) => wrap(req => {
        if (parameter) {
            if (!req.body || Object.hasOwn(req.body, 'id')) V.fail(400, 'CAMPOS_INVALIDOS');
        }
        const dados = parameter ? { ...req.body, id: req.params[parameter] } : req.body;
        return service.execute(pool, auth(req), type, dados, req.get('Operation-Proof'),
            req.get('Idempotency-Key'), process.env.FINANCE_OPERATION_KEY);
    });
    router.post('/obrigacoes', command('criar'));
    router.post('/obrigacoes/:id/baixas', command('baixar', 'id'));
    router.post('/movimentos/:id/estornos', command('estornar', 'id'));
    router.post('/obrigacoes/:id/cancelamento', command('cancelar', 'id'));
    router.post('/obrigacoes/:id/substituicoes', command('substituir', 'id'));
    router.post('/obrigacoes/:id/retificacoes', command('retificar', 'id'));
    router.get('/obrigacoes', wrap(async req => {
        V.fields(req.query, ['corte','natureza','estado','apos','limite']);
        const result = await service.read(pool, auth(req), { cut: req.query.corte });
        if (req.query.natureza && !['receber','pagar'].includes(req.query.natureza)) V.fail(400, 'NATUREZA_INVALIDA');
        if (req.query.estado && !['aberta','parcial','quitada','cancelada','substituida'].includes(req.query.estado)) V.fail(400, 'ESTADO_INVALIDO');
        const after = req.query.apos == null ? 0n : BigInt(V.id(req.query.apos));
        const limit = req.query.limite == null ? 100 : Number(req.query.limite);
        if (!Number.isInteger(limit) || limit < 1 || limit > 200) V.fail(400, 'LIMITE_INVALIDO');
        const filtered = result.obrigacoes.filter(o =>
            BigInt(o.id) > after && (!req.query.natureza || o.natureza === req.query.natureza)
            && (!req.query.estado || o.estado === req.query.estado))
            .sort((a,b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1);
        const page = filtered.slice(0, limit);
        return { corte: result.corte, fuso: result.fuso, obrigacoes: page,
            proximo_apos: filtered.length > limit ? page[page.length - 1].id : null };
    }));
    router.get('/obrigacoes/:id', wrap(req => {
        V.fields(req.query, ['corte']);
        return service.read(pool, auth(req), { cut: req.query.corte, id: req.params.id });
    }));
    router.get('/movimentos', wrap(async req => {
        V.fields(req.query, ['corte']);
        const r = await service.read(pool, auth(req), { cut: req.query.corte });
        return { corte: r.corte, movimentos: r.movimentos };
    }));
    router.get('/caixa', wrap(async req => {
        V.fields(req.query, ['corte']);
        const r = await service.read(pool, auth(req), { cut: req.query.corte });
        return { corte: r.corte, fuso: r.fuso, caixa: r.caixa };
    }));
    return router;
}
module.exports = { syntheticEnabled, createFinanceRouter };
