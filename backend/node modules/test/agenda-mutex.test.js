const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomBytes } = require('node:crypto');
Object.assign(process.env, { DB_HOST: '127.0.0.1', DB_USER: 'fixture', DB_PASSWORD: 'fixture', DB_DATABASE: 'fixture', PORT: '3000', JWT_SECRET: randomBytes(32).toString('hex') });
const { acquireProfessionalAgendaMutex } = require('../support/agenda-mutex');

test('agenda verificada usa uma trava por identidade global entre contextos', async () => {
    const calls = [];
    const executor = { async execute(sql, params) {
        calls.push({ sql, params });
        if (/FROM identidades_profissionais/.test(sql)) return [[{ status_verificacao: 'verificada' }]];
        if (/SELECT chave FROM agenda_profissional_mutex/.test(sql)) return [[{ chave: params[0] }]];
        return [{ affectedRows: 1 }];
    } };
    const first = await acquireProfessionalAgendaMutex(executor, 11, 3, { usuario_id: 70 });
    const second = await acquireProfessionalAgendaMutex(executor, 92, 8, { usuario_id: 70 });
    assert.equal(first, 70); assert.equal(second, 70);
    assert.deepEqual(calls.filter((call) => /INSERT IGNORE/.test(call.sql)).map((call) => call.params[0]), ['u:70', 'u:70']);
    assert.equal(calls.filter((call) => /FOR UPDATE/.test(call.sql)).length, 4);
});

test('agenda não verificada usa trava isolada por profissional e consultório', async () => {
    const keys = [];
    const executor = { async execute(sql, params) {
        if (/FROM identidades_profissionais/.test(sql)) return [[{ status_verificacao: 'pendente' }]];
        if (/INSERT IGNORE/.test(sql)) { keys.push(params[0]); return [{ affectedRows: 1 }]; }
        return [[{ chave: params[0] }]];
    } };
    assert.equal(await acquireProfessionalAgendaMutex(executor, 11, 3, { usuario_id: 70 }), null);
    assert.equal(await acquireProfessionalAgendaMutex(executor, 92, 8, { usuario_id: 70 }), null);
    assert.deepEqual(keys, ['c:11:p:3', 'c:92:p:8']);
});

test('rotas consolidadas de agenda e bloqueios pessoais recusam secretária e papéis institucionais', () => {
    const router = require('../routes');
    for (const [path, method] of [
        ['/consultas/agenda-pessoal', 'get'],
        ['/consultas/agenda-pessoal/bloqueios', 'post'],
        ['/consultas/agenda-pessoal/bloqueios/:id/cancelar', 'patch']
    ]) {
        const route = router.stack.find((layer) => layer.route?.path === path && layer.route.methods[method]);
        assert.ok(route, `rota ausente ${method.toUpperCase()} ${path}`);
        const authorize = route.route.stack[0].handle;
        let allowed = false; authorize({ tenant: { role: 'profissional' } }, { status() { return this; }, json() {} }, () => { allowed = true; });
        assert.equal(allowed, true);
        for (const role of ['secretaria', 'administrador', 'paciente']) {
            let called = false; const response = { statusCode: 0, status(code) { this.statusCode = code; return this; }, json() {} };
            authorize({ tenant: { role } }, response, () => { called = true; });
            assert.equal(called, false); assert.equal(response.statusCode, 403);
        }
    }
});

test('sessão profissional revogada não consegue ler agenda consolidada', async (t) => {
    const pool = require('../config/database');
    const controller = require('../controllers/consultaController');
    const calls = [];
    t.mock.method(pool, 'execute', async (sql) => {
        calls.push(sql);
        if (/status_verificacao = 'verificada'/.test(sql)) return [[{ usuario_id: 7 }]];
        if (/sessao_versao/.test(sql)) return [[]];
        throw new Error(`SQL inesperado: ${sql}`);
    });
    const result = { statusCode: 0, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await controller.personalAgenda({ query: { data_inicio: '2032-01-05', data_fim: '2032-01-05' },
        userId: 7, auth: { membershipVersion: 2 }, tenant: { clinicId: 11, role: 'profissional' } }, result);
    assert.equal(result.statusCode, 403, JSON.stringify(calls));
    assert.equal(calls.some((sql) => /FROM consultas c/.test(sql)), false);
    assert.match(calls.find((sql) => /current_member/.test(sql)), /sessao_versao = \?/);
});
