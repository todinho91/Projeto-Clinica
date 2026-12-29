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
    router.get('/capacidade', wrap(req => service.workspace(pool, auth(req), { kind: 'capacidade' })));
    router.get('/locais', wrap(req => service.workspace(pool, auth(req), { kind: 'locais' })));
    router.get('/consultas', wrap(req => {
        V.fields(req.query, ['apos']);
        return service.workspace(pool, auth(req), { kind: 'consultas', after: req.query.apos == null ? '0' : V.id(req.query.apos) });
    }));
    router.get('/resumo', wrap(req => {
        V.fields(req.query, ['inicio','fim','corte']);
        return service.summary(pool, auth(req), { inicio: req.query.inicio, fim: req.query.fim, cut: req.query.corte });
    }));
    const secret = () => process.env.FINANCE_OPERATION_KEY;
    router.get('/recuperacao', wrap(req => {
        V.fields(req.query, ['apos']);
        return service.recoveryList(pool, auth(req), secret(), req.query.apos == null ? '0' : V.id(req.query.apos));
    }));
    router.post('/recuperacao/preparar', wrap(req => {
        V.fields(req.body, ['id','tipo','dados']);
        return service.prepareDurable(pool, auth(req), req.body.tipo, req.body.dados, secret(), req.body.id);
    }));
    router.get('/recuperacao/:id', wrap(req => service.recoveryStatus(pool, auth(req), req.params.id, secret())));
    router.post('/recuperacao/:id/retomar', wrap(req => {
        V.fields(req.body, ['reautorizar']);
        return service.resume(pool, auth(req), req.params.id, secret(), req.body.reautorizar === true);
    }));
    router.post('/recuperacao/:id/confirmar-leitura', wrap(req => {
        V.fields(req.body, []);
        return service.acknowledge(pool, auth(req), req.params.id, secret());
    }));
    router.post('/recuperacao/:id/encerrar', wrap(req => {
        V.fields(req.body, []);
        return service.closeRecovery(pool, auth(req), req.params.id, secret());
    }));
    router.post('/operacoes/preparar', wrap(req => {
        V.fields(req.body, ['tipo']);
        return service.prepare(pool, auth(req), req.body.tipo, process.env.FINANCE_OPERATION_KEY);
    }));
    router.get('/operacoes/:id', wrap(req => service.operation(pool, auth(req), req.params.id)));
    router.post('/operacoes/:tipo/executar', wrap(req => {
        V.fields(req.body, ['dados','comprovante']);
        return service.executeWithRecovery(pool, auth(req), req.params.tipo, req.body.dados, req.body.comprovante,
            req.get('Idempotency-Key'), process.env.FINANCE_OPERATION_KEY);
    }));
    // O comprovante é obtido em /operacoes/preparar e enviado no cabeçalho.
    const command = (type, parameter = null) => wrap(req => {
        if (parameter) {
            if (!req.body || Object.hasOwn(req.body, 'id')) V.fail(400, 'CAMPOS_INVALIDOS');
        }
        const dados = parameter ? { ...req.body, id: req.params[parameter] } : req.body;
        return service.executeWithRecovery(pool, auth(req), type, dados, req.get('Operation-Proof'),
            req.get('Idempotency-Key'), process.env.FINANCE_OPERATION_KEY);
    });
    router.post('/obrigacoes', command('criar'));
    router.post('/obrigacoes/:id/baixas', command('baixar', 'id'));
    router.post('/movimentos/:id/estornos', command('estornar', 'id'));
    router.post('/obrigacoes/:id/cancelamento', command('cancelar', 'id'));
    router.post('/obrigacoes/:id/substituicoes', command('substituir', 'id'));
    router.post('/obrigacoes/:id/retificacoes', command('retificar', 'id'));
    function limitOf(value) {
        if (value == null) return 100;
        if (typeof value !== 'string' || !/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > 200)
            V.fail(400, 'LIMITE_INVALIDO');
        return Number(value);
    }
    router.get('/obrigacoes', wrap(req => {
        V.fields(req.query, ['corte','natureza','estado','apos','limite']);
        if (req.query.natureza && !['receber','pagar'].includes(req.query.natureza)) V.fail(400, 'NATUREZA_INVALIDA');
        if (req.query.estado && !['aberta','parcial','quitada','cancelada','substituida'].includes(req.query.estado)) V.fail(400, 'ESTADO_INVALIDO');
        return service.listObligations(pool, auth(req), { cut: req.query.corte,
            after: req.query.apos == null ? '0' : V.id(req.query.apos), limit: limitOf(req.query.limite),
            natureza: req.query.natureza, estado: req.query.estado });
    }));
    router.get('/obrigacoes/:id/historico', wrap(req => {
        V.fields(req.query, ['corte','apos','limite']);
        let after = ['0',0];
        if (req.query.apos != null) {
            const m = typeof req.query.apos === 'string' && /^(0|[1-9][0-9]{0,19}):([1-9][0-9]{0,8})$/.exec(req.query.apos);
            if (!m) V.fail(400, 'CURSOR_INVALIDO');
            after = [m[1], Number(m[2])];
        }
        return service.history(pool, auth(req), { id: req.params.id, cut: req.query.corte, after, limit: limitOf(req.query.limite) });
    }));
    router.get('/obrigacoes/:id', wrap(req => {
        V.fields(req.query, ['corte']);
        return service.read(pool, auth(req), { cut: req.query.corte, id: req.params.id });
    }));
    router.get('/movimentos', wrap(req => {
        V.fields(req.query, ['corte','apos','limite','inicio','fim']);
        let period = null;
        if (req.query.inicio != null || req.query.fim != null) {
            period = [V.date(req.query.inicio), V.date(req.query.fim)];
            if (period[0] > period[1]) V.fail(400, 'PERIODO_INVALIDO');
        }
        let after = ['0', 0];
        if (req.query.apos != null) {
            const m = typeof req.query.apos === 'string' && /^(0|[1-9][0-9]{0,19}):([1-9][0-9]{0,8})$/.exec(req.query.apos);
            if (!m) V.fail(400, 'CURSOR_INVALIDO');
            after = [m[1], Number(m[2])];
        }
        return service.ledger(pool, auth(req), { cut: req.query.corte, after, period, limit: limitOf(req.query.limite) });
    }));
    router.get('/caixa', wrap(req => {
        V.fields(req.query, ['corte']);
        return service.ledger(pool, auth(req), { cut: req.query.corte, cash: true });
    }));
    return router;
}
module.exports = { syntheticEnabled, createFinanceRouter };
