const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const { confirmPracticeTestEnvironment } = require('./mysql-test-safety');

async function verifyWeeklyLocationRegression({ setup, config, pool, controllers, clinicId, ownerId, response, patientIdentification }) {
    const [[profile]] = await setup.execute(`
        SELECT p.id, cu.sessao_versao FROM profissionais p
        JOIN clinica_usuarios cu ON cu.clinica_id=p.clinica_id AND cu.usuario_id=p.usuario_id
        WHERE p.clinica_id=? AND p.usuario_id=?
    `, [clinicId, ownerId]);
    const professionalId = Number(profile.id);
    const owner = {
        userId: ownerId, auth: { membershipVersion: Number(profile.sessao_versao) },
        tenant: { clinicId, role: 'profissional', isPractice: true }, workspaceOwner: true
    };
    const location = async (name) => {
        const res = response();
        await controllers.practice.createLocation({ ...owner, body: {
            nome: name, endereco_linha: 'Rua Sintética, 1', cidade: 'Cidade Teste', uf: 'SP'
        } }, res);
        assert.equal(res.statusCode, 201);
        return Number(res.body.id);
    };
    const a = await location('Regressão A');
    const b = await location('Regressão B');
    const inactive = await location('Regressão Inativa');
    const slot = (day, start, end, type = 'atendimento') => ({
        dia_semana: day, tipo: type, inicio: start, fim: end
    });
    const update = async (id, intervals, actor = owner, professional = professionalId) => {
        const res = response();
        await controllers.availability.replaceWeeklyAvailability({
            ...actor, params: { professionalId: String(professional) },
            body: { consultorio_local_id: id, intervalos: intervals }
        }, res);
        return res;
    };
    const status = async (id, value) => {
        const res = response();
        await controllers.practice.updateLocationStatus({
            ...owner, params: { id: String(id) }, body: { status: value }
        }, res);
        return res;
    };
    const snapshot = async () => {
        const [rows] = await setup.execute(`
            SELECT id, profissional_id, consultorio_local_id, dia_semana, tipo,
                   inicio_local, fim_local, status
            FROM disponibilidades_profissional WHERE clinica_id=? ORDER BY id
        `, [clinicId]);
        const [[audit]] = await setup.execute(`
            SELECT COUNT(*) AS total FROM auditoria WHERE clinica_id=?
              AND acao='disponibilidade_semanal_atualizada'
        `, [clinicId]);
        return { rows, audit: Number(audit.total) };
    };
    const activeAt = async (id) => {
        const [rows] = await setup.execute(`
            SELECT dia_semana, tipo, TIME_FORMAT(inicio_local,'%H:%i') AS inicio,
                   TIME_FORMAT(fim_local,'%H:%i') AS fim
            FROM disponibilidades_profissional
            WHERE clinica_id=? AND profissional_id=? AND consultorio_local_id=? AND status='ativo'
            ORDER BY dia_semana,inicio_local
        `, [clinicId, professionalId, id]);
        return rows.map(row => ({ ...row }));
    };
    const first = [slot(1,'08:00','12:00'), slot(1,'12:00','13:00','descanso'), slot(2,'08:00','10:00')];
    assert.equal((await update(a, first)).statusCode, 200);
    assert.equal((await update(b, [slot(0,'16:00','17:00')])).statusCode, 200);
    for (const overlap of [
        slot(1,'08:00','12:00'), slot(1,'11:00','14:00'), slot(1,'09:00','10:00'),
        slot(1,'07:00','14:00')
    ]) {
        const before = await snapshot();
        assert.equal((await update(b, [overlap])).statusCode, 409, 'sobreposição recusada');
        assert.deepEqual(await snapshot(), before, 'grade e auditoria preservadas após 409');
    }
    const allowed = [slot(1,'13:00','14:00'), slot(1,'14:00','15:00'),
        slot(2,'10:00','11:00'), slot(3,'08:00','12:00')];
    assert.equal((await update(b, allowed)).statusCode, 200, 'adjacência, descanso e dias distintos');
    assert.deepEqual(await activeAt(b), allowed);
    // Uma grade inativa mantém os horários e deixa de bloquear outras unidades.
    assert.equal((await update(inactive, [slot(4,'15:00','16:00')])).statusCode, 200);
    assert.equal((await status(inactive, 'inativo')).statusCode, 200);
    assert.equal((await update(b, [...allowed, slot(4,'15:00','16:00')])).statusCode, 200);
    const beforeReactivation = await snapshot();
    assert.equal((await status(inactive, 'ativo')).statusCode, 409);
    assert.deepEqual((await snapshot()).rows, beforeReactivation.rows);
    assert.equal((await update(inactive, [])).statusCode, 404);
    const [[blockedAudit]] = await setup.execute(`SELECT COUNT(*) AS total FROM auditoria
        WHERE clinica_id=? AND entidade_id=? AND acao='local_atendimento_reativacao_bloqueada'`,
    [clinicId, inactive]);
    assert.equal(Number(blockedAudit.total), 1);
    await setup.execute(`
        INSERT INTO disponibilidades_profissional
          (clinica_id,profissional_id,consultorio_local_id,dia_semana,tipo,inicio_local,fim_local,status)
        VALUES (?,?,NULL,5,'atendimento','10:00','11:00','ativo')
    `, [clinicId, professionalId]);
    const beforeLegacy = await snapshot();
    assert.equal((await update(b, [slot(5,'10:30','11:30')])).statusCode, 409);
    assert.deepEqual(await snapshot(), beforeLegacy, 'legado sem local também protege a grade');
    // Outro profissional no mesmo tenant não participa da comparação.
    const [otherUser] = await setup.execute(`
        INSERT INTO usuarios (nome,email,senha_hash,status,motivo_bloqueio)
        VALUES ('Profissional Sintético Auxiliar','auxiliar.agenda@example.test','fixture','ativo','nenhum')
    `);
    await setup.execute(`
        INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel,status) VALUES (?,?,'profissional','ativo')
    `, [clinicId, otherUser.insertId]);
    const [otherProfessional] = await setup.execute(`
        INSERT INTO profissionais (clinica_id,usuario_id,nome_exibicao,status) VALUES (?,?,'Auxiliar','ativo')
    `, [clinicId, otherUser.insertId]);
    await setup.execute(`
        INSERT INTO disponibilidades_profissional
          (clinica_id,profissional_id,consultorio_local_id,dia_semana,tipo,inicio_local,fim_local,status)
        VALUES (?,?,?,0,'atendimento','17:00','18:00','ativo')
    `, [clinicId, otherProfessional.insertId, a]);
    assert.equal((await update(b, [slot(0,'17:00','18:00')])).statusCode, 200);
    assert.equal((await update(b, [slot(0,'17:00','18:00')], owner, Number(otherProfessional.insertId))).statusCode, 404);
    const [secretaryUser] = await setup.execute(`
        INSERT INTO usuarios (nome,email,senha_hash,status,motivo_bloqueio)
        VALUES ('Secretária Sintética','secretaria.agenda@example.test','fixture','ativo','nenhum')
    `);
    await setup.execute(`
        INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel,status) VALUES (?,?,'secretaria','ativo')
    `, [clinicId, secretaryUser.insertId]);
    const [[secretaryMembership]] = await setup.execute(
        'SELECT sessao_versao FROM clinica_usuarios WHERE clinica_id=? AND usuario_id=?',
        [clinicId, secretaryUser.insertId]
    );
    const secretary = { ...owner, userId: Number(secretaryUser.insertId),
        auth: { membershipVersion: Number(secretaryMembership.sessao_versao) },
        tenant: { ...owner.tenant, role: 'secretaria' } };
    const beforeDenied = await snapshot();
    assert.equal((await update(b, [], secretary)).statusCode, 403);
    assert.equal((await update(b, [], { ...owner, auth: { membershipVersion: 0 } })).statusCode, 403);
    assert.deepEqual(await snapshot(), beforeDenied);
    assert.equal((await update(a, [])).statusCode, 200);
    assert.equal((await update(b, [])).statusCode, 200);

    // As duas requisições só começam depois de obter conexões MySQL distintas.
    const race = async (firstOperation, secondOperation) => {
        const original = pool.getConnection;
        const ids = [];
        let open;
        const gate = new Promise(resolve => { open = resolve; });
        pool.getConnection = async function () {
            const connection = await original.call(pool);
            const [[row]] = await connection.query('SELECT CONNECTION_ID() AS id');
            ids.push(Number(row.id));
            if (ids.length === 2) open();
            await gate;
            return connection;
        };
        try {
            const results = await Promise.all([firstOperation(), secondOperation()]);
            assert.equal(new Set(ids).size, 2, 'conexões independentes');
            return results;
        } finally { pool.getConnection = original; }
    };
    const auditBeforeRace = (await snapshot()).audit;
    let results = await race(
        () => update(a, [slot(6,'08:00','12:00')]),
        () => update(b, [slot(6,'09:00','10:00')])
    );
    assert.deepEqual(results.map(r => r.statusCode).sort(), [200,409]);
    assert.equal((await snapshot()).audit, auditBeforeRace + 1);
    assert.equal((await activeAt(a)).length + (await activeAt(b)).length, 1);
    assert.equal((await update(a, [])).statusCode, 200);
    assert.equal((await update(b, [])).statusCode, 200);
    results = await race(
        () => update(a, [slot(6,'08:00','09:00')]),
        () => update(b, [slot(6,'09:00','10:00')])
    );
    assert.deepEqual(results.map(r => r.statusCode), [200,200]);
    assert.deepEqual(await activeAt(a), [slot(6,'08:00','09:00')]);
    assert.deepEqual(await activeAt(b), [slot(6,'09:00','10:00')]);
    results = await race(
        () => update(b, [slot(4,'15:00','16:00')]),
        () => status(inactive, 'ativo')
    );
    assert.deepEqual(results.map(r => r.statusCode).sort(), [200,409]);
    const [[state]] = await setup.execute(
        'SELECT status FROM consultorio_locais WHERE clinica_id=? AND id=?', [clinicId, inactive]
    );
    assert.equal(state.status === 'ativo', results[1].statusCode === 200);

    // Uma reserva concorrente impede retirar sua janela ou perde para a grade já alterada.
    assert.equal((await update(a, [slot(5,'20:00','21:00')])).statusCode, 200);
    const specialty = response();
    await controllers.specialty.createSpecialty({ ...owner, body: { nome: 'Especialidade Regressão' } }, specialty);
    assert.equal(specialty.statusCode, 201);
    const patient = response();
    await controllers.patient.createPatient({ ...owner, body: {
        nome: 'Paciente Sintético Regressão', email: 'paciente.agenda.regressao@example.test',
        telefone: '11987654321', preferencia_contato: 'whatsapp', data_nascimento: '1990-01-15',
        status: 'ativo', ...patientIdentification(202)
    } }, patient);
    assert.equal(patient.statusCode, 201);
    const date = new Date(Date.now() + 14 * 86400000);
    date.setUTCDate(date.getUTCDate() + ((5 - date.getUTCDay() + 7) % 7));
    const bookingBody = { paciente_id: patient.body.id, profissional_id: professionalId,
        especialidade_id: specialty.body.id, consultorio_local_id: a,
        inicio_local: date.toISOString().slice(0,10) + 'T20:00', duracao_minutos: 30 };
    const book = async () => {
        const res = response();
        await controllers.appointment.agendarConsulta({ ...owner, body: bookingBody }, res);
        return res;
    };
    results = await race(() => update(a, []), book);
    if (results[1].statusCode === 201) {
        assert.equal(results[0].statusCode, 409);
    } else {
        assert.equal(results[0].statusCode, 200);
        assert.equal(results[1].statusCode, 409);
        assert.equal((await update(a, [slot(5,'20:00','21:00')])).statusCode, 200);
        assert.equal((await book()).statusCode, 201);
    }
    const [[booked]] = await setup.execute(`SELECT COUNT(*) AS total FROM consultas
        WHERE clinica_id=? AND profissional_id=? AND consultorio_local_id=? AND status='agendada'`,
    [clinicId, professionalId, a]);
    assert.equal(Number(booked.total), 1);
    assert.deepEqual(await activeAt(a), [slot(5,'20:00','21:00')]);
    assert.equal((await status(a, 'inativo')).statusCode, 409);
    const deletion = response();
    await controllers.practice.deleteLocation({ ...owner, params: { id: String(a) } }, deletion);
    assert.equal(deletion.statusCode, 409);

    // Força erros reais do InnoDB em conexões exclusivas e compara o estado após rollback.
    const raw = await mysql.createConnection(config);
    const blocker = await mysql.createConnection(config);
    await confirmPracticeTestEnvironment(raw, config.database);
    await confirmPracticeTestEnvironment(blocker, config.database);
    const [[rawId]] = await raw.query('SELECT CONNECTION_ID() AS id');
    const [[blockerId]] = await blocker.query('SELECT CONNECTION_ID() AS id');
    assert.notEqual(Number(rawId.id), Number(blockerId.id));
    const runOnRaw = async (intercept) => {
        const original = pool.getConnection;
        let nativeError;
        const wrapped = new Proxy(raw, {
            get(target, prop) {
                if (prop === 'release') return () => {};
                if (prop === 'execute') return async (sql, params) => {
                    try {
                        if (intercept) await intercept(sql);
                        return await target.execute(sql, params);
                    } catch (error) { nativeError = error.code; throw error; }
                };
                const value = target[prop];
                return typeof value === 'function' ? value.bind(target) : value;
            }
        });
        pool.getConnection = async () => wrapped;
        try { return { res: await update(a, [slot(5,'20:00','21:00')]), nativeError }; }
        finally { pool.getConnection = original; }
    };
    try {
        const beforeTimeout = await snapshot();
        await blocker.beginTransaction();
        await blocker.execute('SELECT id FROM profissionais WHERE clinica_id=? AND id=? FOR UPDATE',
            [clinicId, professionalId]);
        await raw.query('SET SESSION innodb_lock_wait_timeout=1');
        const timeout = await runOnRaw();
        assert.equal(timeout.nativeError, 'ER_LOCK_WAIT_TIMEOUT');
        assert.equal(timeout.res.statusCode, 409);
        await blocker.rollback();
        assert.deepEqual(await snapshot(), beforeTimeout);

        await setup.query('CREATE TABLE agenda_regression_locks (id INT PRIMARY KEY, value INT NOT NULL) ENGINE=InnoDB');
        await setup.query('INSERT INTO agenda_regression_locks (id,value) VALUES ' +
            Array.from({ length: 64 }, (_, i) => `(${i + 1},0)`).join(','));
        await raw.query('SET SESSION innodb_lock_wait_timeout=10');
        await blocker.beginTransaction();
        await blocker.execute('UPDATE agenda_regression_locks SET value=value+1');
        const beforeDeadlock = await snapshot();
        let blockerWait;
        const deadlock = await runOnRaw(async (sql) => {
            if (!/UPDATE disponibilidades_profissional SET status/.test(sql)) return;
            blockerWait = blocker.execute(
                'SELECT id FROM profissionais WHERE clinica_id=? AND id=? FOR UPDATE',
                [clinicId, professionalId]
            ).then(() => null, error => error);
            let waiting = false;
            for (let i=0; i<200; i++) {
                const [[row]] = await setup.query(`
                    SELECT COUNT(*) AS total FROM performance_schema.data_lock_waits w
                    JOIN performance_schema.threads t ON t.THREAD_ID=w.REQUESTING_THREAD_ID
                    WHERE t.PROCESSLIST_ID=?
                `, [blockerId.id]);
                if (Number(row.total)) { waiting = true; break; }
                await new Promise(resolve => setTimeout(resolve, 20));
            }
            assert.ok(waiting, 'conexão concorrente aguarda a trava do profissional');
            await raw.execute('SELECT id FROM agenda_regression_locks WHERE id=1 FOR UPDATE');
        });
        assert.equal(deadlock.nativeError, 'ER_LOCK_DEADLOCK');
        assert.equal(deadlock.res.statusCode, 409);
        assert.equal(await blockerWait, null);
        await blocker.rollback();
        assert.deepEqual(await snapshot(), beforeDeadlock);
    } finally {
        await blocker.rollback().catch(() => {});
        await Promise.all([raw.end(), blocker.end()]);
    }
}
module.exports = { verifyWeeklyLocationRegression };
