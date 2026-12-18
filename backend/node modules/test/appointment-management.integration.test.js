const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const mysql = require('mysql2/promise');
const { loadDatabaseConfig } = require('../scripts/db/config');
const { runMigrations } = require('../scripts/db/migrator');
const {
    assertAppointmentDisposableDatabaseName,
    confirmAppointmentTestEnvironment
} = require('../support/mysql-test-safety');

const enabled = process.env.APPOINTMENT_INTEGRATION_TEST === '1';
const migrationsDir = path.join(__dirname, '..', '..', 'database', 'migrations');

function response() {
    return {
        statusCode: null, body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; }
    };
}

async function resetSchema(connection, database) {
    await confirmAppointmentTestEnvironment(connection, database);
    const tables = [
        'prontuario_envelopes', 'prontuario_chaves', 'prontuario_negativas',
        'prontuario_versoes', 'prontuario_registros',
        'pacientes_identificacao_administrativa',
        'auditoria_agenda_pessoal', 'bloqueios_pessoais_profissional', 'agenda_profissional_mutex',
        'consultorio_delegacoes', 'consultorio_locais', 'consultorios_profissionais', 'verificacoes_identidade_profissional', 'identidades_profissionais',
        'auditoria_plataforma', 'convites_clinica', 'confirmacoes_consulta_eventos',
        'confirmacoes_consulta', 'bloqueios_profissional',
        'disponibilidades_profissional', 'auditoria', 'documentos_clinicos',
        'consultas_historico', 'consultas', 'pacientes', 'profissional_especialidades',
        'profissionais', 'especialidades', 'clinica_usuarios', 'operadores_plataforma',
        'usuarios', 'clinicas', 'schema_migrations'
    ];
    await connection.query('SET FOREIGN_KEY_CHECKS = 0');
    try {
        for (const table of tables) await connection.query(`DROP TABLE IF EXISTS \`${table}\``);
    } finally {
        await connection.query('SET FOREIGN_KEY_CHECKS = 1');
    }
}

test('MySQL 8 valida concorrência, transições, rollback e isolamento da agenda', {
    skip: !enabled
}, async () => {
    const config = loadDatabaseConfig(process.env, 'TEST_DB_');
    assertAppointmentDisposableDatabaseName(config.database);
    Object.assign(process.env, {
        DB_HOST: config.host, DB_PORT: String(config.port), DB_USER: config.user,
        DB_PASSWORD: config.password, DB_DATABASE: config.database,
        JWT_SECRET: randomBytes(32).toString('hex')
    });
    const setup = await mysql.createConnection({ ...config, multipleStatements: true });
    let pool;
    try {
        await resetSchema(setup, config.database);
        await runMigrations({ connection: setup, migrationsDir, logger: { info() {} } });

        const [clinics] = await setup.execute(`INSERT INTO clinicas (nome, slug, timezone, status) VALUES
            ('Aurora Agenda Teste', 'aurora-agenda-test', 'America/Sao_Paulo', 'ativa'),
            ('Horizonte Agenda Teste', 'horizonte-agenda-test', 'America/Sao_Paulo', 'ativa')`);
        const auroraId = Number(clinics.insertId); const horizonteId = auroraId + 1;
        const hash = '$2b$10$fixturefixturefixturefixturefixturefixturefixturefixture';
        const [users] = await setup.execute(`INSERT INTO usuarios
            (nome, email, senha_hash, status, motivo_bloqueio) VALUES
            ('Secretaria Aurora', 'agenda.secretaria.aurora@example.test', ?, 'ativo', 'nenhum'),
            ('Profissional Aurora', 'agenda.profissional.aurora@example.test', ?, 'ativo', 'nenhum'),
            ('Paciente Aurora', 'agenda.paciente.aurora@example.test', ?, 'ativo', 'nenhum'),
            ('Secretaria Horizonte', 'agenda.secretaria.horizonte@example.test', ?, 'ativo', 'nenhum'),
            ('Profissional Horizonte', 'agenda.profissional.horizonte@example.test', ?, 'ativo', 'nenhum'),
            ('Paciente Horizonte', 'agenda.paciente.horizonte@example.test', ?, 'ativo', 'nenhum')`,
        [hash, hash, hash, hash, hash, hash]);
        const secretaryAurora = Number(users.insertId); const professionalAuroraUser = secretaryAurora + 1;
        const patientAuroraUser = secretaryAurora + 2; const secretaryHorizonte = secretaryAurora + 3;
        const professionalHorizonteUser = secretaryAurora + 4; const patientHorizonteUser = secretaryAurora + 5;
        await setup.execute(`INSERT INTO clinica_usuarios (clinica_id, usuario_id, papel, status) VALUES
            (?, ?, 'secretaria', 'ativo'), (?, ?, 'profissional', 'ativo'), (?, ?, 'paciente', 'ativo'),
            (?, ?, 'secretaria', 'ativo'), (?, ?, 'profissional', 'ativo'), (?, ?, 'paciente', 'ativo')`,
        [auroraId, secretaryAurora, auroraId, professionalAuroraUser, auroraId, patientAuroraUser,
            horizonteId, secretaryHorizonte, horizonteId, professionalHorizonteUser,
            horizonteId, patientHorizonteUser]);
        const [membershipRows] = await setup.execute(`
            SELECT clinica_id, usuario_id, sessao_versao
            FROM clinica_usuarios
            WHERE clinica_id IN (?, ?)
        `, [auroraId, horizonteId]);
        const membershipVersionByLink = new Map(membershipRows.map((row) => [
            `${Number(row.clinica_id)}:${Number(row.usuario_id)}`,
            Number(row.sessao_versao)
        ]));
        const actorContext = (clinicId, userId, role) => {
            const membershipVersion = membershipVersionByLink.get(`${clinicId}:${userId}`);
            assert.ok(Number.isInteger(membershipVersion));
            return {
                userId,
                auth: { membershipVersion },
                tenant: { clinicId, role }
            };
        };
        const secretaryAuroraContext = actorContext(
            auroraId, secretaryAurora, 'secretaria'
        );
        const secretaryHorizonteContext = actorContext(
            horizonteId, secretaryHorizonte, 'secretaria'
        );
        const professionalAuroraContext = actorContext(
            auroraId, professionalAuroraUser, 'profissional'
        );
        const professionalHorizonteContext = actorContext(
            horizonteId, professionalHorizonteUser, 'profissional'
        );
        const patientAuroraContext = actorContext(
            auroraId, patientAuroraUser, 'paciente'
        );
        const patientHorizonteContext = actorContext(
            horizonteId, patientHorizonteUser, 'paciente'
        );
        const [specialties] = await setup.execute(`INSERT INTO especialidades (clinica_id, nome, status) VALUES
            (?, 'Clínica Geral', 'ativa'), (?, 'Psicologia', 'ativa')`, [auroraId, horizonteId]);
        const auroraSpecialty = Number(specialties.insertId); const horizonteSpecialty = auroraSpecialty + 1;
        const [auroraProfessional] = await setup.execute(`INSERT INTO profissionais
            (clinica_id, usuario_id, nome_exibicao, tipo_profissional, status)
            VALUES (?, ?, 'Profissional Aurora', 'Médico', 'ativo')`, [auroraId, professionalAuroraUser]);
        const [horizonteProfessional] = await setup.execute(`INSERT INTO profissionais
            (clinica_id, usuario_id, nome_exibicao, tipo_profissional, status)
            VALUES (?, ?, 'Profissional Horizonte', 'Psicólogo', 'ativo')`, [horizonteId, professionalHorizonteUser]);
        const auroraProfessionalId = Number(auroraProfessional.insertId);
        const horizonteProfessionalId = Number(horizonteProfessional.insertId);
        await setup.execute(`INSERT INTO profissional_especialidades
            (clinica_id, profissional_id, especialidade_id) VALUES (?, ?, ?), (?, ?, ?)`,
        [auroraId, auroraProfessionalId, auroraSpecialty,
            horizonteId, horizonteProfessionalId, horizonteSpecialty]);
        const [auroraPatient] = await setup.execute(`INSERT INTO pacientes
            (clinica_id, usuario_id, nome, email, telefone, preferencia_contato, status) VALUES
            (?, ?, 'Paciente Aurora', 'agenda.paciente.aurora@example.test', '43999998888', 'whatsapp', 'ativo')`,
        [auroraId, patientAuroraUser]);
        const [horizontePatient] = await setup.execute(`INSERT INTO pacientes
            (clinica_id, usuario_id, nome, email, status) VALUES
            (?, ?, 'Paciente Horizonte', 'agenda.paciente.horizonte@example.test', 'ativo')`,
        [horizonteId, patientHorizonteUser]);
        const auroraPatientId = Number(auroraPatient.insertId);
        const horizontePatientId = Number(horizontePatient.insertId);
        await setup.execute(`INSERT INTO disponibilidades_profissional
            (clinica_id, profissional_id, dia_semana, tipo, inicio_local, fim_local, status)
            VALUES (?, ?, 1, 'atendimento', '08:00', '18:00', 'ativo')`,
        [auroraId, auroraProfessionalId]);

        pool = require('../config/database');
        const controller = require('../controllers/consultaController');
        const request = {
            ...secretaryAuroraContext,
            body: {
                paciente_id: auroraPatientId, profissional_id: auroraProfessionalId,
                especialidade_id: auroraSpecialty, inicio_local: '2032-05-10T14:00',
                duracao_minutos: 30
            }
        };
        const first = response(); const second = response();
        await Promise.all([
            controller.agendarConsulta(request, first),
            controller.agendarConsulta({ ...request, body: { ...request.body } }, second)
        ]);
        assert.deepEqual([first.statusCode, second.statusCode].sort(), [201, 409]);
        const appointmentId = first.statusCode === 201 ? first.body.id : second.body.id;

        // A synthetic verified physician may work in both a personal practice and an institution.
        await setup.execute(`INSERT INTO identidades_profissionais
            (usuario_id, tipo_profissional, conselho_tipo, conselho_numero, conselho_uf, status_verificacao)
            VALUES (?, 'Médico', 'CRM', '123456', 'PR', 'verificada')`, [professionalAuroraUser]);
        await setup.execute(`INSERT INTO consultorios_profissionais (clinica_id, titular_usuario_id, status)
            VALUES (?, ?, 'ativo')`, [auroraId, professionalAuroraUser]);
        const [locations] = await setup.execute(`INSERT INTO consultorio_locais
            (clinica_id, nome, endereco_linha, cidade, uf, cep, status) VALUES
            (?, 'Unidade Centro', 'Rua Sintética 1', 'Londrina', 'PR', '86000000', 'ativo'),
            (?, 'Unidade Norte', 'Rua Sintética 2', 'Cambé', 'PR', '86100000', 'ativo')`, [auroraId, auroraId]);
        const locationOne = Number(locations.insertId); const locationTwo = locationOne + 1;
        await setup.execute(`INSERT INTO disponibilidades_profissional
            (clinica_id, profissional_id, consultorio_local_id, dia_semana, tipo, inicio_local, fim_local, status)
            VALUES (?, ?, ?, 1, 'atendimento', '08:00', '18:00', 'ativo'),
                   (?, ?, ?, 1, 'atendimento', '08:00', '18:00', 'ativo')`,
        [auroraId, auroraProfessionalId, locationOne, auroraId, auroraProfessionalId, locationTwo]);
        const practiceRequest = {
            ...professionalAuroraContext,
            tenant: { ...professionalAuroraContext.tenant, isPractice: true }, workspaceOwner: true,
            body: { paciente_id: auroraPatientId, profissional_id: auroraProfessionalId,
                especialidade_id: auroraSpecialty, inicio_local: '2032-05-10T14:00',
                duracao_minutos: 30, consultorio_local_id: locationTwo }
        };
        const conflictAcrossLocal = response();
        await controller.agendarConsulta(practiceRequest, conflictAcrossLocal);
        assert.equal(conflictAcrossLocal.statusCode, 409, 'a consulta antiga sem local continua bloqueando o horário');
        const adjacentPractice = response();
        await controller.agendarConsulta({ ...practiceRequest, body: { ...practiceRequest.body,
            inicio_local: '2032-05-10T14:30' } }, adjacentPractice);
        assert.equal(adjacentPractice.statusCode, 201, 'horários adjacentes não se sobrepõem');
        await setup.execute(`INSERT INTO clinica_usuarios (clinica_id, usuario_id, papel, status)
            VALUES (?, ?, 'profissional', 'ativo')`, [horizonteId, professionalAuroraUser]);
        const [crossMembership] = await setup.execute(`SELECT sessao_versao FROM clinica_usuarios
            WHERE clinica_id = ? AND usuario_id = ?`, [horizonteId, professionalAuroraUser]);
        membershipVersionByLink.set(`${horizonteId}:${professionalAuroraUser}`, Number(crossMembership[0].sessao_versao));
        const [crossProfile] = await setup.execute(`INSERT INTO profissionais
            (clinica_id, usuario_id, nome_exibicao, tipo_profissional, status)
            VALUES (?, ?, 'Profissional Aurora', 'Médico', 'ativo')`, [horizonteId, professionalAuroraUser]);
        const crossProfessionalId = Number(crossProfile.insertId);
        await setup.execute(`INSERT INTO profissional_especialidades
            (clinica_id, profissional_id, especialidade_id) VALUES (?, ?, ?)`,
        [horizonteId, crossProfessionalId, horizonteSpecialty]);
        await setup.execute(`INSERT INTO disponibilidades_profissional
            (clinica_id, profissional_id, dia_semana, tipo, inicio_local, fim_local, status)
            VALUES (?, ?, 1, 'atendimento', '08:00', '18:00', 'ativo')`,
        [horizonteId, crossProfessionalId]);
        const crossContextReservation = response();
        await controller.agendarConsulta({
            ...actorContext(horizonteId, professionalAuroraUser, 'profissional'),
            body: { paciente_id: horizontePatientId, profissional_id: crossProfessionalId,
                especialidade_id: horizonteSpecialty, inicio_local: '2032-05-10T14:30', duracao_minutos: 30 }
        }, crossContextReservation);
        assert.equal(crossContextReservation.statusCode, 409, 'a mesma identidade verificada não pode reservar simultaneamente em outra clínica');
        const simultaneousPractice = response(); const simultaneousInstitution = response();
        await Promise.all([
            controller.agendarConsulta({ ...practiceRequest, body: { ...practiceRequest.body, inicio_local: '2032-05-10T15:30' } }, simultaneousPractice),
            controller.agendarConsulta({ ...actorContext(horizonteId, professionalAuroraUser, 'profissional'),
                body: { paciente_id: horizontePatientId, profissional_id: crossProfessionalId,
                    especialidade_id: horizonteSpecialty, inicio_local: '2032-05-10T15:30', duracao_minutos: 30 }
            }, simultaneousInstitution)
        ]);
        assert.deepEqual([simultaneousPractice.statusCode, simultaneousInstitution.statusCode].sort(), [201, 409],
            'duas requisições concorrentes em contextos diferentes devem serializar na identidade verificada');
        const localChange = response();
        await controller.agendarConsulta({ ...practiceRequest, body: { ...practiceRequest.body, inicio_local: '2032-05-10T16:00' } }, localChange);
        assert.equal(localChange.statusCode, 201);
        const rescheduledLocation = response();
        await controller.reschedule({ ...practiceRequest, params: { id: String(localChange.body.id) }, body: {
            paciente_id: auroraPatientId, profissional_id: auroraProfessionalId, especialidade_id: auroraSpecialty,
            inicio_local: '2032-05-10T16:30', duracao_minutos: 30, versao: 1, consultorio_local_id: locationOne
        } }, rescheduledLocation);
        assert.equal(rescheduledLocation.statusCode, 200, 'reagendamento pode trocar o local mantendo a versão');
        const [rescheduledRows] = await setup.execute(`SELECT c.consultorio_local_id, h.local_anterior_id, h.local_novo_id
            FROM consultas c JOIN consultas_historico h ON h.clinica_id = c.clinica_id AND h.consulta_id = c.id
            WHERE c.clinica_id = ? AND c.id = ? ORDER BY h.versao DESC LIMIT 1`,
        [auroraId, localChange.body.id]);
        assert.deepEqual([Number(rescheduledRows[0].consultorio_local_id), Number(rescheduledRows[0].local_anterior_id), Number(rescheduledRows[0].local_novo_id)],
            [locationOne, locationTwo, locationOne]);
        const practiceController = require('../controllers/consultorioController');
        const disableLocation = response();
        await practiceController.updateLocationStatus({ ...practiceRequest,
            params: { id: String(locationTwo) }, body: { status: 'inativo' }
        }, disableLocation);
        assert.equal(disableLocation.statusCode, 409, 'local com consulta futura não pode ser desativado');
        const [[stillActive]] = await setup.execute(`SELECT status FROM consultorio_locais WHERE clinica_id = ? AND id = ?`, [auroraId, locationTwo]);
        assert.equal(stillActive.status, 'ativo');
        await assert.rejects(setup.execute(`INSERT INTO consultas
            (clinica_id, paciente_id, profissional_id, especialidade_id, consultorio_local_id,
             inicio_em, fim_em, status, versao, criado_por_usuario_id)
            VALUES (?, ?, ?, ?, ?, '2032-05-10 12:00:00', '2032-05-10 12:30:00', 'agendada', 1, ?)`,
        [horizonteId, horizontePatientId, horizonteProfessionalId, horizonteSpecialty, locationOne, secretaryHorizonte]),
        (error) => error.code === 'ER_NO_REFERENCED_ROW_2');

        const confirmationController = require('../controllers/confirmacaoConsultaController');
        const prepared = response();
        await confirmationController.requestConfirmation({
            ...secretaryAuroraContext,
            params: { id: String(appointmentId) }, body: { versao: 1 }
        }, prepared);
        assert.equal(prepared.statusCode, 201);
        assert.equal(prepared.body.estado_entrega, 'nao_enviado');
        const repeatedPreparation = response();
        await confirmationController.requestConfirmation({
            ...secretaryAuroraContext,
            params: { id: String(appointmentId) }, body: { versao: 1 }
        }, repeatedPreparation);
        assert.equal(repeatedPreparation.statusCode, 200);
        assert.equal(repeatedPreparation.body.idempotente, true);
        assert.equal(repeatedPreparation.body.whatsapp_url, null);
        const replacementA = response(); const replacementB = response();
        const replacementRequest = {
            ...secretaryAuroraContext,
            params: { id: String(appointmentId) },
            body: {
                versao: 1, substituir: true,
                confirmacao_id_esperada: prepared.body.confirmacao_id
            }
        };
        await Promise.all([
            confirmationController.requestConfirmation(replacementRequest, replacementA),
            confirmationController.requestConfirmation({
                ...replacementRequest, body: { ...replacementRequest.body }
            }, replacementB)
        ]);
        assert.deepEqual([replacementA.statusCode, replacementB.statusCode].sort(), [200, 201]);
        const replacement = replacementA.statusCode === 201 ? replacementA : replacementB;
        const replacementMessage = new URL(replacement.body.whatsapp_url).searchParams.get('text');
        const replacementLink = replacementMessage.match(
            /https?:\/\/[^\s]+confirmacao-consulta\.html#token=[A-Za-z0-9_-]+/
        )[0];
        const replacementToken = new URLSearchParams(new URL(replacementLink).hash.slice(1)).get('token');
        const publicConcurrent = response(); const manualConcurrent = response();
        await Promise.all([
            confirmationController.respondPublic({
                body: { token: replacementToken, resposta: 'confirmada' }
            }, publicConcurrent),
            confirmationController.manualResponse({
                ...secretaryAuroraContext,
                params: { id: String(appointmentId) }, body: { versao: 1, resposta: 'recusada' }
            }, manualConcurrent)
        ]);
        const concurrentStatuses = [publicConcurrent.statusCode, manualConcurrent.statusCode];
        assert.equal(concurrentStatuses.includes(409), true);
        assert.equal(concurrentStatuses.some((status) => status === 200 || status === 201), true);

        const crossTenantConfirmation = response();
        await confirmationController.requestConfirmation({
            ...secretaryHorizonteContext,
            params: { id: String(appointmentId) }, body: { versao: 1 }
        }, crossTenantConfirmation);
        assert.equal(crossTenantConfirmation.statusCode, 404);

        const partialOverlap = response();
        await controller.agendarConsulta({
            ...request, body: { ...request.body, inicio_local: '2032-05-10T13:45' }
        }, partialOverlap);
        assert.equal(partialOverlap.statusCode, 409);

        const crossTenant = response();
        await controller.agendarConsulta({
            ...request,
            body: { ...request.body, paciente_id: horizontePatientId, inicio_local: '2032-05-10T15:00' }
        }, crossTenant);
        assert.equal(crossTenant.statusCode, 404);

        const confirmed = response();
        await controller.updateStatusConsulta({
            ...secretaryAuroraContext,
            params: { id: String(appointmentId) }, body: { status: 'confirmada', versao: 1 }
        }, confirmed);
        assert.equal(confirmed.statusCode, 200);
        const stale = response();
        await controller.updateStatusConsulta({
            ...secretaryAuroraContext,
            params: { id: String(appointmentId) }, body: { status: 'cancelada', versao: 1 }
        }, stale);
        assert.equal(stale.statusCode, 409);
        const invalidTransition = response();
        await controller.updateStatusConsulta({
            ...secretaryAuroraContext,
            params: { id: String(appointmentId) }, body: { status: 'agendada', versao: 2 }
        }, invalidTransition);
        assert.equal(invalidTransition.statusCode, 400);

        await setup.execute('UPDATE pacientes SET status = \'inativo\' WHERE clinica_id = ? AND id = ?',
            [auroraId, auroraPatientId]);
        const inactivePatient = response();
        await controller.agendarConsulta({
            ...request, body: { ...request.body, inicio_local: '2032-05-10T15:00' }
        }, inactivePatient);
        assert.equal(inactivePatient.statusCode, 404);
        await setup.execute('UPDATE pacientes SET status = \'ativo\' WHERE clinica_id = ? AND id = ?',
            [auroraId, auroraPatientId]);

        const availabilityController = require('../controllers/disponibilidadeController');
        const conflictingBlock = response();
        await availabilityController.createBlock({
            ...professionalAuroraContext,
            tenant: { ...professionalAuroraContext.tenant, isPractice: true }, workspaceOwner: true,
            params: { professionalId: String(auroraProfessionalId) },
            body: {
                tipo: 'indisponibilidade', inicio_local: '2032-05-10T13:30',
                fim_local: '2032-05-10T14:30', motivo: 'Conflito sintético'
            }
        }, conflictingBlock);
        assert.equal(conflictingBlock.statusCode, 409);
        const incompatibleWeekly = response();
        await availabilityController.replaceWeeklyAvailability({
            ...professionalAuroraContext,
            tenant: { ...professionalAuroraContext.tenant, isPractice: true }, workspaceOwner: true,
            params: { professionalId: String(auroraProfessionalId) },
            body: { consultorio_local_id: locationTwo, intervalos: [
                { dia_semana: 1, tipo: 'atendimento', inicio: '16:01', fim: '18:00' }
            ] }
        }, incompatibleWeekly);
        assert.equal(incompatibleWeekly.statusCode, 409);

        const forcedBySecretary = response();
        await controller.updateStatusConsulta({
            ...secretaryAuroraContext,
            params: { id: String(appointmentId) },
            body: { status: 'realizada', versao: 2 }
        }, forcedBySecretary);
        assert.equal(forcedBySecretary.statusCode, 403);

        const crossClinicDoctor = response();
        await controller.concluirAtendimento({
            ...professionalHorizonteContext,
            params: { id: String(appointmentId) }, body: { versao: 2 }
        }, crossClinicDoctor);
        assert.equal(crossClinicDoctor.statusCode, 404);

        await setup.execute(`UPDATE consultas
            SET inicio_em = '2020-05-10 17:00:00.000000', fim_em = '2020-05-10 17:30:00.000000'
            WHERE clinica_id = ? AND id = ?`, [auroraId, appointmentId]);
        const concludeFirst = response(); const concludeSecond = response();
        await Promise.all([
            controller.concluirAtendimento({
                ...professionalAuroraContext,
                params: { id: String(appointmentId) }, body: { versao: 2 }
            }, concludeFirst),
            controller.concluirAtendimento({
                ...professionalAuroraContext,
                params: { id: String(appointmentId) }, body: { versao: 2 }
            }, concludeSecond)
        ]);
        assert.deepEqual([concludeFirst.statusCode, concludeSecond.statusCode].sort(), [200, 409]);

        const doctorAgenda = response();
        await controller.getMinhaAgenda({
            ...professionalAuroraContext
        }, doctorAgenda);
        assert.equal(doctorAgenda.statusCode, 200);
        assert.equal(doctorAgenda.body.some((item) => item.id === appointmentId
            && item.status === 'realizada'), true);

        const secretaryAgenda = response();
        await controller.getMinhaAgenda({
            ...secretaryAuroraContext
        }, secretaryAgenda);
        assert.equal(secretaryAgenda.statusCode, 200);
        assert.equal(secretaryAgenda.body.some((item) => item.id === appointmentId
            && item.status === 'realizada'), true);

        const secondAppointment = response();
        await controller.agendarConsulta({
            ...request, body: { ...request.body, inicio_local: '2032-05-10T15:00' }
        }, secondAppointment);
        assert.equal(secondAppointment.statusCode, 201);
        await setup.execute(`UPDATE pacientes SET confirmacao_vitalis_ativa = 1
            WHERE clinica_id = ? AND id = ?`, [auroraId, auroraPatientId]);
        const portalRequest = response();
        await confirmationController.requestConfirmation({
            ...secretaryAuroraContext,
            params: { id: String(secondAppointment.body.id) },
            body: { versao: 1, canal_esperado: 'portal_vitalis' }
        }, portalRequest);
        assert.equal(portalRequest.statusCode, 201);
        assert.equal(portalRequest.body.canal_selecionado, 'portal_vitalis');
        assert.equal(portalRequest.body.whatsapp_url, null);
        const portalConfirmed = response(); const portalDeclined = response();
        await Promise.all([
            confirmationController.authenticatedPatientResponse({
                ...patientAuroraContext,
                params: { id: String(secondAppointment.body.id) },
                body: { versao: 1, resposta: 'confirmada' }
            }, portalConfirmed),
            confirmationController.authenticatedPatientResponse({
                ...patientAuroraContext,
                params: { id: String(secondAppointment.body.id) },
                body: { versao: 1, resposta: 'recusada' }
            }, portalDeclined)
        ]);
        assert.deepEqual([portalConfirmed.statusCode, portalDeclined.statusCode].sort(), [201, 409]);
        const crossPatientResponse = response();
        await confirmationController.authenticatedPatientResponse({
            ...patientHorizonteContext,
            params: { id: String(secondAppointment.body.id) },
            body: { versao: 1, resposta: 'confirmada' }
        }, crossPatientResponse);
        assert.equal(crossPatientResponse.statusCode, 404);
        const cancelConcurrent = response(); const rescheduleConcurrent = response();
        await Promise.all([
            controller.cancelarConsulta({
                ...secretaryAuroraContext,
                params: { id: String(secondAppointment.body.id) }, body: { versao: 1 }
            }, cancelConcurrent),
            controller.reschedule({
                ...secretaryAuroraContext,
                params: { id: String(secondAppointment.body.id) },
                body: {
                    paciente_id: auroraPatientId, profissional_id: auroraProfessionalId,
                    especialidade_id: auroraSpecialty, inicio_local: '2032-05-10T16:00',
                    duracao_minutos: 30, versao: 1
                }
            }, rescheduleConcurrent)
        ]);
        assert.deepEqual([cancelConcurrent.statusCode, rescheduleConcurrent.statusCode].sort(), [200, 409]);

        const auroraCalendar = response();
        await controller.listCalendar({
            ...secretaryAuroraContext,
            query: { data_inicio: '2032-05-10', data_fim: '2032-05-16', status: 'todos' }
        }, auroraCalendar);
        assert.equal(auroraCalendar.statusCode, 200);
        assert.equal(auroraCalendar.body.consultas.some((item) => item.id === secondAppointment.body.id
            && item.paciente_nome === 'Paciente Aurora'), true);

        const horizonteCalendar = response();
        await controller.listCalendar({
            ...secretaryHorizonteContext,
            query: { data_inicio: '2032-05-10', data_fim: '2032-05-16', status: 'todos' }
        }, horizonteCalendar);
        assert.equal(horizonteCalendar.statusCode, 200);
        // A disputa anterior pode ser vencida por qualquer tenant. O calendário
        // deve conter exclusivamente a reserva vencedora do próprio tenant.
        const institutionWon = simultaneousInstitution.statusCode === 201;
        assert.deepEqual(horizonteCalendar.body.consultas.map(item => item.id),
            institutionWon ? [simultaneousInstitution.body.id] : []);
        if (institutionWon) assert.equal(horizonteCalendar.body.consultas[0].paciente_id, horizontePatientId);

        const doctorCrossFilter = response();
        await controller.listCalendar({
            ...professionalAuroraContext,
            query: {
                data_inicio: '2032-05-10', data_fim: '2032-05-16', status: 'todos',
                profissional_id: String(horizonteProfessionalId)
            }
        }, doctorCrossFilter);
        assert.equal(doctorCrossFilter.statusCode, 403);

        await setup.query(`ALTER TABLE consultas_historico
            ADD CONSTRAINT chk_consulta_rollback_teste
            CHECK (NOT (acao = 'agendada' AND inicio_novo = '2032-05-10 20:00:00.000000'))`);
        try {
            const failed = response();
            await controller.agendarConsulta({
                ...request, body: { ...request.body, inicio_local: '2032-05-10T17:00' }
            }, failed);
            assert.equal(failed.statusCode, 500);
            const [[partial]] = await setup.execute(`SELECT COUNT(*) AS total FROM consultas
                WHERE clinica_id = ? AND inicio_em = '2032-05-10 20:00:00.000000'`, [auroraId]);
            assert.equal(Number(partial.total), 0);
        } finally {
            await setup.query('ALTER TABLE consultas_historico DROP CHECK chk_consulta_rollback_teste');
        }

        const [[evidence]] = await setup.execute(`SELECT
            (SELECT COUNT(*) FROM consultas WHERE clinica_id = ?) AS consultas,
            (SELECT COUNT(*) FROM consultas_historico WHERE clinica_id = ?) AS historico,
            (SELECT COUNT(*) FROM auditoria WHERE clinica_id = ? AND entidade_tipo = 'consulta') AS auditoria,
            (SELECT COUNT(*) FROM consultas WHERE clinica_id = ?) AS horizonte`,
        [auroraId, auroraId, auroraId, horizonteId]);
        const expectedAurora = institutionWon ? 4 : 5;
        assert.equal(Number(evidence.consultas), expectedAurora);
        assert.ok(Number(evidence.historico) >= expectedAurora);
        assert.ok(Number(evidence.auditoria) >= expectedAurora);
        assert.equal(Number(evidence.horizonte), institutionWon ? 1 : 0);
    } finally {
        await pool?.end();
        await setup.end();
    }
});
