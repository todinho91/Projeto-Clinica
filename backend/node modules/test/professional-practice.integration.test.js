const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const { loadDatabaseConfig } = require('../scripts/db/config');
const { runMigrations } = require('../scripts/db/migrator');
const { verifyWeeklyLocationRegression } = require('../support/weekly-location-regression');
const { verifyPatientRoutes } = require('../support/patient-route-security-integration');
const { verifyIdentityUpgrade, verifyIdentitySecurity } = require('../support/identity-security-integration');
const { verifyProfessionalIdentity } = require('../support/professional-identity-regression');
const {
    assertPracticeDisposableDatabaseName,
    confirmPracticeTestEnvironment
} = require('../support/mysql-test-safety');

const enabled = process.env.PRACTICE_INTEGRATION_TEST === '1';
const migrationsDir = path.join(__dirname, '..', '..', 'database', 'migrations');

function response() {
    return {
        statusCode: null, body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; }
    };
}

function testCpf(base) {
    let cpf = String(base).replace(/\D/g, '').padStart(9, '0').slice(-9);
    for (let length = 9; length <= 10; length += 1) {
        let sum = 0;
        for (let index = 0; index < length; index += 1) {
            sum += Number(cpf[index]) * (length + 1 - index);
        }
        const remainder = (sum * 10) % 11;
        cpf += String(remainder === 10 ? 0 : remainder);
    }
    return cpf;
}

function patientIdentification(base) {
    return {
        cpf: testCpf(base), cep: '01001000', logradouro: 'Praça da Sé',
        numero: String(base), complemento: '', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP'
    };
}

async function resetSchema(connection, database) {
    await confirmPracticeTestEnvironment(connection, database);
    const [rows] = await connection.query(`
        SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?
    `, [database]);
    await connection.query('SET FOREIGN_KEY_CHECKS = 0');
    try {
        for (const row of rows) {
            const table = String(row.TABLE_NAME).replace(/`/g, '');
            await connection.query(`DROP TABLE IF EXISTS \`${table}\``);
        }
    } finally { await connection.query('SET FOREIGN_KEY_CHECKS = 1'); }
}

async function createOperator(connection, suffix) {
    const hash = await bcrypt.hash(randomBytes(24).toString('hex'), 4);
    const [operatorUser] = await connection.execute(`
        INSERT INTO usuarios (nome, email, senha_hash, status, motivo_bloqueio)
        VALUES (?, ?, ?, 'ativo', 'nenhum')
    `, [`Operador ${suffix}`, `operador.${suffix}@example.test`, hash]);
    const [operator] = await connection.execute(`
        INSERT INTO operadores_plataforma (usuario_id, status) VALUES (?, 'ativo')
    `, [operatorUser.insertId]);
    return { userId: Number(operatorUser.insertId), operatorId: Number(operator.insertId) };
}

async function registerAndVerifyProfessional(connection, controllers, operatorUserId, suffix) {
    const registration = response();
    await controllers.auth.registerProfessional({ body: {
        nome: `Profissional ${suffix}`,
        email: `profissional.${suffix}@example.test`,
        senha: `senha-profissional-${suffix}-segura`,
        tipo_profissional: 'Médico', conselho_tipo: 'CRM',
        conselho_numero: suffix === 'a' ? '000001' : '000002', conselho_uf: 'SP'
    } }, registration);
    assert.equal(registration.statusCode, 201);
    const [[user]] = await connection.execute(
        'SELECT id FROM usuarios WHERE email = ?', [`profissional.${suffix}@example.test`]
    );
    const [[before]] = await connection.execute(`
        SELECT COUNT(*) AS total FROM clinica_usuarios WHERE usuario_id = ?
    `, [user.id]);
    assert.equal(Number(before.total), 0);
    const verification = response();
    await controllers.practice.verifyIdentity({
        userId: operatorUserId, auth: {authVersion:1},
        params: { userId: String(user.id) },
        body: { status_verificacao: 'verificada', fonte: 'CFM_CRM', justificativa: 'Consulta sintética autorizada' }
    }, verification);
    assert.equal(verification.statusCode, 200);
    return Number(user.id);
}

test('MySQL 8 valida fluxo completo, concorrência, rollback e isolamento de consultórios', {
    skip: !enabled
}, async () => {
    const config = loadDatabaseConfig(process.env, 'TEST_DB_');
    assertPracticeDisposableDatabaseName(config.database);
    Object.assign(process.env, {
        DB_HOST: config.host, DB_PORT: String(config.port), DB_USER: config.user,
        DB_PASSWORD: config.password, DB_DATABASE: config.database,
        JWT_SECRET: randomBytes(32).toString('hex'), MAIL_PROVIDER: 'disabled',
        APP_PUBLIC_ORIGIN: 'http://127.0.0.1:5500',
        PATIENT_CPF_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
        PATIENT_CPF_INDEX_KEY: randomBytes(32).toString('base64'),
        PATIENT_CPF_KEY_ID: 'practice-integration-v1'
    });
    const setup = await mysql.createConnection({ ...config, multipleStatements: true });
    let pool;
    let originalSendInvitation;
    try {
        await resetSchema(setup, config.database);
        const legacyUserId = await verifyIdentityUpgrade(setup, migrationsDir);
        pool = require('../config/database');
        const invitationMailer = require('../services/invitation-mailer');
        let capturedInvitationToken = null;
        originalSendInvitation = invitationMailer.sendInvitation;
        invitationMailer.sendInvitation = async (payload) => {
            capturedInvitationToken = payload.token;
            return {
                status: 'accepted_by_provider',
                delivered: false,
                providerMessageId: 'local-integration-test'
            };
        };
        const controllers = {
            auth: require('../controllers/authController'),
            practice: require('../controllers/consultorioController'),
            specialty: require('../controllers/especialidadeController'),
            availability: require('../controllers/disponibilidadeController'),
            patient: require('../controllers/pacienteController'),
            appointment: require('../controllers/consultaController'),
            confirmation: require('../controllers/confirmacaoConsultaController'),
            team: require('../controllers/equipeController')
        };
        const operator = await createOperator(setup, 'm3');
        const reviewer = await createOperator(setup, 'reviewer56r');
        await verifyIdentitySecurity({connection:setup, controllers, operatorUserId:operator.userId, reviewerUserId:reviewer.userId, legacyUserId});
        const ownerA = await registerAndVerifyProfessional(
            setup, controllers, operator.userId, 'a'
        );
        const ownerB = await registerAndVerifyProfessional(
            setup, controllers, operator.userId, 'b'
        );
        const payloadA = {
            nome: 'Consultório A', slug: 'consultorio-a', timezone: 'America/Sao_Paulo',
            nome_exibicao: 'Profissional A'
        };
        const first = response(); const concurrent = response();
        await Promise.all([
            controllers.practice.provision({ userId: ownerA, auth:{authVersion:1}, body: payloadA }, first),
            controllers.practice.provision({ userId: ownerA, auth:{authVersion:1}, body: payloadA }, concurrent)
        ]);
        assert.deepEqual([first.statusCode, concurrent.statusCode].sort(), [201, 409]);
        const clinicA = Number((first.statusCode === 201 ? first : concurrent).body.id);
        const [[complete]] = await setup.execute(`
            SELECT cp.titular_usuario_id, cu.papel, cu.status AS vinculo_status,
                   p.status AS profissional_status
            FROM consultorios_profissionais cp
            JOIN clinica_usuarios cu ON cu.clinica_id = cp.clinica_id
              AND cu.usuario_id = cp.titular_usuario_id
            JOIN profissionais p ON p.clinica_id = cp.clinica_id
              AND p.usuario_id = cp.titular_usuario_id
            WHERE cp.clinica_id = ?
        `, [clinicA]);
        assert.deepEqual({
            titular_usuario_id: Number(complete.titular_usuario_id), papel: complete.papel,
            vinculo_status: complete.vinculo_status, profissional_status: complete.profissional_status
        }, {
            titular_usuario_id: ownerA, papel: 'profissional',
            vinculo_status: 'ativo', profissional_status: 'ativo'
        });

        await setup.query(`ALTER TABLE consultorios_profissionais
            ADD CONSTRAINT chk_consultorio_rollback_teste CHECK (titular_usuario_id <> ${ownerB})`);
        const failed = response();
        await controllers.practice.provision({ userId: ownerB, auth:{authVersion:1}, body: {
            nome: 'Consultório Rollback', slug: 'consultorio-rollback',
            timezone: 'America/Sao_Paulo', nome_exibicao: 'Profissional B'
        } }, failed);
        assert.equal(failed.statusCode, 500);
        const [[rolledBack]] = await setup.execute(`
            SELECT COUNT(*) AS total FROM clinicas WHERE slug = 'consultorio-rollback'
        `);
        assert.equal(Number(rolledBack.total), 0);
        await setup.query(`ALTER TABLE consultorios_profissionais
            DROP CHECK chk_consultorio_rollback_teste`);

        const second = response();
        await controllers.practice.provision({ userId: ownerB, auth:{authVersion:1}, body: {
            nome: 'Consultório B', slug: 'consultorio-b', timezone: 'America/Manaus',
            nome_exibicao: 'Profissional B'
        } }, second);
        assert.equal(second.statusCode, 201);
        const clinicB = Number(second.body.id);

        const [[ownerProfile]] = await setup.execute(`
            SELECT p.id AS profissional_id, cu.sessao_versao
            FROM profissionais p
            JOIN clinica_usuarios cu ON cu.clinica_id = p.clinica_id
              AND cu.usuario_id = p.usuario_id
            WHERE p.clinica_id = ? AND p.usuario_id = ?
        `, [clinicA, ownerA]);
        const ownerRequest = {
            userId: ownerA,
            auth: { membershipVersion: Number(ownerProfile.sessao_versao) },
            tenant: { clinicId: clinicA, role: 'profissional', isPractice: true },
            workspaceOwner: true
        };

        const specialty = response();
        await controllers.specialty.createSpecialty({
            ...ownerRequest, body: { nome: 'Clínica médica' }
        }, specialty);
        assert.equal(specialty.statusCode, 201);
        const [[specialtyLink]] = await setup.execute(`
            SELECT COUNT(*) AS total FROM profissional_especialidades
            WHERE clinica_id = ? AND profissional_id = ? AND especialidade_id = ?
        `, [clinicA, ownerProfile.profissional_id, specialty.body.id]);
        assert.equal(Number(specialtyLink.total), 1);

        const locationA = response();
        await controllers.practice.createLocation({
            ...ownerRequest,
            body: { nome: 'Unidade A', endereco_linha: 'Rua A, 1', cidade: 'São Paulo', uf: 'SP' }
        }, locationA);
        assert.equal(locationA.statusCode, 201);

        const availability = response();
        await controllers.availability.replaceWeeklyAvailability({
            ...ownerRequest,
            params: { professionalId: String(ownerProfile.profissional_id) },
            body: { consultorio_local_id: locationA.body.id, intervalos: Array.from({ length: 7 }, (_, day) => ({
                dia_semana: day, tipo: 'atendimento', inicio: '08:00', fim: '18:00'
            })) }
        }, availability);
        assert.equal(availability.statusCode, 200);

        const patient = response();
        await controllers.patient.createPatient({
            ...ownerRequest,
            body: {
                nome: 'Paciente Sintético M3', email: 'paciente.m3@example.test',
                telefone: '11987654321', preferencia_contato: 'whatsapp',
                data_nascimento: '1990-01-15', status: 'ativo',
                ...patientIdentification(101)
            }
        }, patient);
        assert.equal(patient.statusCode, 201);

        const future = new Date(Date.now() + 7 * 86400000);
        const localDate = `${future.getUTCFullYear()}-${String(future.getUTCMonth() + 1).padStart(2, '0')}-${String(future.getUTCDate()).padStart(2, '0')}`;
        const appointment = response();
        await controllers.appointment.agendarConsulta({
            ...ownerRequest,
            body: {
                paciente_id: patient.body.id,
                profissional_id: Number(ownerProfile.profissional_id),
                especialidade_id: specialty.body.id,
                consultorio_local_id: locationA.body.id,
                inicio_local: `${localDate}T10:00`, duracao_minutos: 30
            }
        }, appointment);
        assert.equal(appointment.statusCode, 201);

        const confirmation = response();
        await controllers.confirmation.requestConfirmation({
            ...ownerRequest,
            params: { id: String(appointment.body.id) },
            body: { versao: 1, canal_esperado: 'whatsapp' }
        }, confirmation);
        assert.equal(confirmation.statusCode, 201);
        assert.equal(confirmation.body.canal_selecionado, 'whatsapp');
        const whatsappText = new URL(confirmation.body.whatsapp_url).searchParams.get('text');
        const token = whatsappText.match(/#token=([A-Za-z0-9_-]+)/)?.[1];
        assert.ok(token);
        const patientAnswer = response();
        await controllers.confirmation.respondPublic({
            body: { token, resposta: 'confirmada' }
        }, patientAnswer);
        assert.equal(patientAnswer.statusCode, 200);
        const [[confirmed]] = await setup.execute(`
            SELECT estado FROM confirmacoes_consulta
            WHERE clinica_id = ? AND consulta_id = ? ORDER BY id DESC LIMIT 1
        `, [clinicA, appointment.body.id]);
        assert.equal(confirmed.estado, 'confirmada');

        const secretary = response();
        await controllers.team.createInvitation({
            ...ownerRequest,
            body: {
                nome: 'Secretária Sintética M3',
                email: 'secretaria.m3@example.test', papel: 'secretaria'
            }
        }, secretary);
        assert.equal(secretary.statusCode, 201);
        assert.ok(capturedInvitationToken);

        const [[pendingSecretary]] = await setup.execute(`
            SELECT cu.id AS vinculo_id, cu.usuario_id, cu.status, cu.sessao_versao,
                   u.status AS usuario_status
            FROM clinica_usuarios cu
            JOIN usuarios u ON u.id = cu.usuario_id
            WHERE cu.clinica_id = ? AND u.email = ?
        `, [clinicA, 'secretaria.m3@example.test']);
        assert.equal(pendingSecretary.status, 'convite_pendente');
        assert.equal(pendingSecretary.usuario_status, 'bloqueado');

        const acceptedInvitation = response();
        await controllers.team.acceptInvitation({
            params: { token: capturedInvitationToken },
            body: { senha: 'senha-secretaria-m3-segura' }
        }, acceptedInvitation);
        assert.equal(acceptedInvitation.statusCode, 200);

        const [[activeSecretary]] = await setup.execute(`
            SELECT cu.id AS vinculo_id, cu.usuario_id, cu.status, cu.sessao_versao,
                   u.status AS usuario_status
            FROM clinica_usuarios cu
            JOIN usuarios u ON u.id = cu.usuario_id
            WHERE cu.id = ? AND cu.clinica_id = ?
        `, [pendingSecretary.vinculo_id, clinicA]);
        assert.equal(activeSecretary.status, 'ativo');
        assert.equal(activeSecretary.usuario_status, 'ativo');
        assert.ok(Number(activeSecretary.sessao_versao) > Number(pendingSecretary.sessao_versao));

        const secretaryRequest = {
            userId: Number(activeSecretary.usuario_id),
            auth: { membershipVersion: Number(activeSecretary.sessao_versao) },
            tenant: { clinicId: clinicA, role: 'secretaria', isPractice: true }
        };
        const secretaryPatient = response();
        await controllers.patient.createPatient({
            ...secretaryRequest,
            body: {
                nome: 'Paciente da Secretária M3',
                email: 'paciente.secretaria.m3@example.test',
                telefone: '11976543210', data_nascimento: '1988-03-20', status: 'ativo',
                ...patientIdentification(102)
            }
        }, secretaryPatient);
        assert.equal(secretaryPatient.statusCode, 201);

        const delegation = response();
        await controllers.team.updatePermissions({
            ...ownerRequest,
            params: { id: String(activeSecretary.vinculo_id) },
            body: { gerenciar_disponibilidade: true }
        }, delegation);
        assert.equal(delegation.statusCode, 200);
        const [[delegatedSecretary]] = await setup.execute(`
            SELECT cu.sessao_versao, cd.gerenciar_disponibilidade
            FROM clinica_usuarios cu
            JOIN consultorio_delegacoes cd
              ON cd.clinica_id = cu.clinica_id AND cd.clinica_usuario_id = cu.id
            WHERE cu.id = ? AND cu.clinica_id = ?
        `, [activeSecretary.vinculo_id, clinicA]);
        assert.equal(Number(delegatedSecretary.gerenciar_disponibilidade), 1);
        assert.ok(Number(delegatedSecretary.sessao_versao) > Number(activeSecretary.sessao_versao));
        const delegatedSecretaryRequest = {
            ...secretaryRequest,
            auth: { membershipVersion: Number(delegatedSecretary.sessao_versao) },
            tenant: {
                ...secretaryRequest.tenant,
                permissions: { manageAvailability: true }
            }
        };

        const delegatedAvailability = response();
        await controllers.availability.replaceWeeklyAvailability({
            ...delegatedSecretaryRequest,
            params: { professionalId: String(ownerProfile.profissional_id) },
            body: { consultorio_local_id: locationA.body.id, intervalos: Array.from({ length: 7 }, (_, day) => ({
                dia_semana: day, tipo: 'atendimento', inicio: '08:00', fim: '18:00'
            })) }
        }, delegatedAvailability);
        assert.equal(delegatedAvailability.statusCode, 200);

        const archivedPatient = response();
        await controllers.patient.updatePatientStatus({
            ...delegatedSecretaryRequest,
            params: { id: String(secretaryPatient.body.id) },
            body: { status: 'inativo' }
        }, archivedPatient);
        assert.equal(archivedPatient.statusCode, 200);
        const [[archivedState]] = await setup.execute(`
            SELECT status FROM pacientes WHERE clinica_id = ? AND id = ?
        `, [clinicA, secretaryPatient.body.id]);
        assert.equal(archivedState.status, 'inativo');

        const reactivatedPatient = response();
        await controllers.patient.updatePatientStatus({
            ...delegatedSecretaryRequest,
            params: { id: String(secretaryPatient.body.id) },
            body: { status: 'ativo' }
        }, reactivatedPatient);
        assert.equal(reactivatedPatient.statusCode, 200);
        const [[reactivatedState]] = await setup.execute(`
            SELECT status FROM pacientes WHERE clinica_id = ? AND id = ?
        `, [clinicA, secretaryPatient.body.id]);
        assert.equal(reactivatedState.status, 'ativo');

        const revokedSecretary = response();
        await controllers.team.updateStatus({
            ...ownerRequest,
            params: { id: String(activeSecretary.vinculo_id) },
            body: { status: 'inativo' }
        }, revokedSecretary);
        assert.equal(revokedSecretary.statusCode, 200);
        const [[inactiveSecretary]] = await setup.execute(`
            SELECT status, sessao_versao
            FROM clinica_usuarios
            WHERE id = ? AND clinica_id = ?
        `, [activeSecretary.vinculo_id, clinicA]);
        assert.equal(inactiveSecretary.status, 'inativo');
        assert.ok(Number(inactiveSecretary.sessao_versao) > Number(activeSecretary.sessao_versao));
        const [[revokedDelegation]] = await setup.execute(`
            SELECT gerenciar_disponibilidade
            FROM consultorio_delegacoes
            WHERE clinica_id = ? AND clinica_usuario_id = ?
        `, [clinicA, activeSecretary.vinculo_id]);
        assert.equal(Number(revokedDelegation.gerenciar_disponibilidade), 0);

        const accessAfterRevocation = response();
        await controllers.patient.createPatient({
            ...delegatedSecretaryRequest,
            body: {
                nome: 'Acesso Revogado M3', email: 'revogado.m3@example.test',
                telefone: '11970000000', data_nascimento: '1992-06-10', status: 'ativo',
                ...patientIdentification(103)
            }
        }, accessAfterRevocation);
        assert.equal(accessAfterRevocation.statusCode, 403);
        const [[revokedWrite]] = await setup.execute(`
            SELECT COUNT(*) AS total
            FROM pacientes
            WHERE clinica_id = ? AND email = 'revogado.m3@example.test'
        `, [clinicA]);
        assert.equal(Number(revokedWrite.total), 0);

        const [secretaryAudit] = await setup.execute(`
            SELECT acao
            FROM auditoria
            WHERE clinica_id = ?
              AND acao IN ('convite_aceito', 'vinculo_status_alterado')
            ORDER BY id
        `, [clinicA]);
        assert.deepEqual(secretaryAudit.map((row) => row.acao), [
            'convite_aceito', 'vinculo_status_alterado'
        ]);
        const [[delegationAudit]] = await setup.execute(`
            SELECT COUNT(*) AS total
            FROM auditoria
            WHERE clinica_id = ? AND acao = 'delegacao_consultorio_alterada'
              AND entidade_id = ?
        `, [clinicA, activeSecretary.vinculo_id]);
        assert.equal(Number(delegationAudit.total), 1);

        const updateLocation = response();
        await controllers.practice.updateLocation({
            userId: ownerA, tenant: { clinicId: clinicA, role: 'profissional' },
            params: { id: String(locationA.body.id) },
            body: { nome: 'Unidade A atualizada', endereco_linha: 'Rua Atualizada, 2', cidade: 'Campinas', uf: 'SP', cep: '13010000' }
        }, updateLocation);
        assert.equal(updateLocation.statusCode, 200);
        const [[updatedLocation]] = await setup.execute(`
            SELECT nome, endereco_linha, cidade, uf, cep, status
            FROM consultorio_locais WHERE clinica_id = ? AND id = ?
        `, [clinicA, locationA.body.id]);
        assert.deepEqual(updatedLocation, {
            nome: 'Unidade A atualizada', endereco_linha: 'Rua Atualizada, 2',
            cidade: 'Campinas', uf: 'SP', cep: '13010000', status: 'ativo'
        });
        const crossTenantEdit = response();
        await controllers.practice.updateLocation({
            userId: ownerB, tenant: { clinicId: clinicB, role: 'profissional' },
            params: { id: String(locationA.body.id) },
            body: { nome: 'Tentativa externa', endereco_linha: 'Rua X, 3', cidade: 'Londrina', uf: 'PR' }
        }, crossTenantEdit);
        assert.equal(crossTenantEdit.statusCode, 404);
        const crossTenant = response();
        await controllers.practice.updateLocationStatus({
            userId: ownerB, tenant: { clinicId: clinicB, role: 'profissional' },
            params: { id: locationA.body.id }, body: { status: 'inativo' }
        }, crossTenant);
        assert.equal(crossTenant.statusCode, 404);

        const crossTenantDelete = response();
        await controllers.practice.deleteLocation({
            userId: ownerB, tenant: { clinicId: clinicB, role: 'profissional' },
            params: { id: String(locationA.body.id) }
        }, crossTenantDelete);
        assert.equal(crossTenantDelete.statusCode, 404);

        const emptyLocation = response();
        await controllers.practice.createLocation({
            ...ownerRequest, body: {
                nome: 'Unidade Sintética Sem Dependências', endereco_linha: 'Rua de Teste, 3',
                cidade: 'São Paulo', uf: 'SP'
            }
        }, emptyLocation);
        assert.equal(emptyLocation.statusCode, 201);
        const emptyDelete = response();
        await controllers.practice.deleteLocation({
            ...ownerRequest, params: { id: String(emptyLocation.body.id) }
        }, emptyDelete);
        assert.equal(emptyDelete.statusCode, 200);
        assert.equal(emptyDelete.body.deleted, true);
        const [[emptyRemoved]] = await setup.execute(
            'SELECT COUNT(*) AS total FROM consultorio_locais WHERE clinica_id = ? AND id = ?',
            [clinicA, emptyLocation.body.id]
        );
        assert.equal(Number(emptyRemoved.total), 0);
        const [[deleteAudit]] = await setup.execute(`
            SELECT COUNT(*) AS total FROM auditoria
            WHERE clinica_id = ? AND entidade_tipo = 'consultorio_local'
              AND entidade_id = ? AND acao = 'local_atendimento_excluido'
        `, [clinicA, emptyLocation.body.id]);
        assert.equal(Number(deleteAudit.total), 1);

        const historicalLocation = response();
        await controllers.practice.createLocation({
            ...ownerRequest, body: {
                nome: 'Unidade Sintética Histórica', endereco_linha: 'Rua de Teste, 4',
                cidade: 'São Paulo', uf: 'SP'
            }
        }, historicalLocation);
        assert.equal(historicalLocation.statusCode, 201);
        await setup.execute(`
            INSERT INTO disponibilidades_profissional (
                clinica_id, profissional_id, consultorio_local_id,
                dia_semana, tipo, inicio_local, fim_local, status
            ) VALUES
              (?, ?, ?, 1, 'atendimento', '19:00', '20:00', 'ativo'),
              (?, ?, ?, 1, 'descanso', '20:00', '20:30', 'ativo'),
              (?, ?, ?, 1, 'atendimento', '20:30', '21:00', 'inativo')
        `, [clinicA, ownerProfile.profissional_id, historicalLocation.body.id,
            clinicA, ownerProfile.profissional_id, historicalLocation.body.id,
            clinicA, ownerProfile.profissional_id, historicalLocation.body.id]);
        const historicalStart = new Date(Date.now() - 2 * 86400000);
        const historicalEnd = new Date(historicalStart.getTime() + 30 * 60000);
        const sqlTime = (value) => value.toISOString().slice(0, 19).replace('T', ' ');
        const [historicalAppointment] = await setup.execute(`
            INSERT INTO consultas (
                clinica_id, paciente_id, profissional_id, consultorio_local_id,
                inicio_em, fim_em, status, criado_por_usuario_id
            ) VALUES (?, ?, ?, ?, ?, ?, 'realizada', ?)
        `, [clinicA, patient.body.id, ownerProfile.profissional_id, historicalLocation.body.id,
            sqlTime(historicalStart), sqlTime(historicalEnd), ownerA]);
        const keepHistorical = response();
        await controllers.practice.deleteLocation({
            ...ownerRequest, params: { id: String(historicalLocation.body.id) }
        }, keepHistorical);
        assert.equal(keepHistorical.statusCode, 200);
        assert.equal(keepHistorical.body.deleted, false);
        assert.equal(keepHistorical.body.status, 'inativo');
        const [[preservedHistorical]] = await setup.execute(`
            SELECT loc.status, c.status AS consulta_status
            FROM consultorio_locais loc
            JOIN consultas c ON c.clinica_id = loc.clinica_id
              AND c.consultorio_local_id = loc.id
            WHERE loc.clinica_id = ? AND loc.id = ? AND c.id = ?
        `, [clinicA, historicalLocation.body.id, historicalAppointment.insertId]);
        assert.deepEqual(preservedHistorical, { status: 'inativo', consulta_status: 'realizada' });
        const [preservedAvailability] = await setup.execute(`
            SELECT tipo, inicio_local, fim_local, status FROM disponibilidades_profissional
            WHERE clinica_id = ? AND profissional_id = ? AND consultorio_local_id = ?
            ORDER BY inicio_local
        `, [clinicA, ownerProfile.profissional_id, historicalLocation.body.id]);
        assert.deepEqual(preservedAvailability.map((row) => ({
            tipo: row.tipo, inicio_local: row.inicio_local, fim_local: row.fim_local, status: row.status
        })), [
            { tipo: 'atendimento', inicio_local: '19:00:00', fim_local: '20:00:00', status: 'ativo' },
            { tipo: 'descanso', inicio_local: '20:00:00', fim_local: '20:30:00', status: 'ativo' },
            { tipo: 'atendimento', inicio_local: '20:30:00', fim_local: '21:00:00', status: 'inativo' }
        ]);
        const hiddenAvailability = response();
        await controllers.availability.getProfessionalAvailability({
            ...ownerRequest, params: { professionalId: String(ownerProfile.profissional_id) },
            query: { consultorio_local_id: String(historicalLocation.body.id) }
        }, hiddenAvailability);
        assert.equal(hiddenAvailability.statusCode, 404, 'grade não é usada enquanto o local está inativo');

        const reactivate = response();
        await controllers.practice.updateLocationStatus({
            ...ownerRequest, params: { id: String(historicalLocation.body.id) }, body: { status: 'ativo' }
        }, reactivate);
        assert.equal(reactivate.statusCode, 200);
        const visibleAvailability = response();
        await controllers.availability.getProfessionalAvailability({
            ...ownerRequest, params: { professionalId: String(ownerProfile.profissional_id) },
            query: { consultorio_local_id: String(historicalLocation.body.id) }
        }, visibleAvailability);
        assert.equal(visibleAvailability.statusCode, 200);
        assert.deepEqual(visibleAvailability.body.intervalos.map(({ tipo, inicio, fim }) => ({ tipo, inicio, fim })), [
            { tipo: 'atendimento', inicio: '19:00', fim: '20:00' },
            { tipo: 'descanso', inicio: '20:00', fim: '20:30' }
        ]);
        const deactivateAgain = response();
        await controllers.practice.updateLocationStatus({
            ...ownerRequest, params: { id: String(historicalLocation.body.id) }, body: { status: 'inativo' }
        }, deactivateAgain);
        assert.equal(deactivateAgain.statusCode, 200);
        const reactivateAgain = response();
        await controllers.practice.updateLocationStatus({
            ...ownerRequest, params: { id: String(historicalLocation.body.id) }, body: { status: 'ativo' }
        }, reactivateAgain);
        assert.equal(reactivateAgain.statusCode, 200);
        const [[auditCount]] = await setup.execute(`
            SELECT COUNT(*) AS total FROM auditoria
            WHERE clinica_id = ? AND entidade_id = ?
              AND acao IN ('local_atendimento_exclusao_convertida_em_desativacao', 'local_atendimento_status_alterado')
        `, [clinicA, historicalLocation.body.id]);
        assert.ok(Number(auditCount.total) >= 3, 'ciclos de status são auditados');
        const [[cycleAvailability]] = await setup.execute(`
            SELECT COUNT(*) AS total FROM disponibilidades_profissional
            WHERE clinica_id = ? AND profissional_id = ? AND consultorio_local_id = ?
              AND ((status = 'ativo' AND tipo IN ('atendimento', 'descanso'))
                OR (status = 'inativo' AND inicio_local = '20:30:00'))
        `, [clinicA, ownerProfile.profissional_id, historicalLocation.body.id]);
        assert.equal(Number(cycleAvailability.total), 3, 'ativação repetida não muda estados da grade');

        const conflictingScheduleLocation = response();
        await controllers.practice.createLocation({
            ...ownerRequest, body: {
                nome: 'Unidade Sintética Grade Conflitante', endereco_linha: 'Rua de Teste, 6',
                cidade: 'São Paulo', uf: 'SP'
            }
        }, conflictingScheduleLocation);
        assert.equal(conflictingScheduleLocation.statusCode, 201);
        await setup.execute(`
            INSERT INTO disponibilidades_profissional (
                clinica_id, profissional_id, consultorio_local_id,
                dia_semana, tipo, inicio_local, fim_local, status
            ) VALUES (?, ?, ?, 6, 'atendimento', '08:00', '09:00', 'ativo')
        `, [clinicA, ownerProfile.profissional_id, conflictingScheduleLocation.body.id]);
        const preserveConflictingSchedule = response();
        await controllers.practice.deleteLocation({
            ...ownerRequest, params: { id: String(conflictingScheduleLocation.body.id) }
        }, preserveConflictingSchedule);
        assert.equal(preserveConflictingSchedule.statusCode, 200);
        assert.equal(preserveConflictingSchedule.body.deleted, false);
        const conflictScheduleReactivation = response();
        await controllers.practice.updateLocationStatus({
            ...ownerRequest, params: { id: String(conflictingScheduleLocation.body.id) },
            body: { status: 'ativo' }
        }, conflictScheduleReactivation);
        assert.equal(conflictScheduleReactivation.statusCode, 409);
        const [[scheduleLocationStatus]] = await setup.execute(
            'SELECT status FROM consultorio_locais WHERE clinica_id = ? AND id = ?',
            [clinicA, conflictingScheduleLocation.body.id]
        );
        assert.equal(scheduleLocationStatus.status, 'inativo');
        const [[blockedScheduleAudit]] = await setup.execute(`
            SELECT COUNT(*) AS total FROM auditoria
            WHERE clinica_id = ? AND usuario_id = ? AND entidade_id = ?
              AND acao = 'local_atendimento_reativacao_bloqueada'
              AND JSON_UNQUOTE(JSON_EXTRACT(metadados, '$.motivo')) = 'grade'
        `, [clinicA, ownerA, conflictingScheduleLocation.body.id]);
        assert.equal(Number(blockedScheduleAudit.total), 1);

        const deactivateHistoricalAgain = response();
        await controllers.practice.updateLocationStatus({
            ...ownerRequest, params: { id: String(historicalLocation.body.id) }, body: { status: 'inativo' }
        }, deactivateHistoricalAgain);
        assert.equal(deactivateHistoricalAgain.statusCode, 200);
        const conflictingAppointmentLocation = response();
        await controllers.practice.createLocation({
            ...ownerRequest, body: {
                nome: 'Unidade Sintética Consulta Conflitante', endereco_linha: 'Rua de Teste, 7',
                cidade: 'São Paulo', uf: 'SP'
            }
        }, conflictingAppointmentLocation);
        assert.equal(conflictingAppointmentLocation.statusCode, 201);
        await setup.execute(`
            INSERT INTO disponibilidades_profissional (
                clinica_id, profissional_id, consultorio_local_id,
                dia_semana, tipo, inicio_local, fim_local, status
            ) VALUES (?, ?, ?, 6, 'atendimento', '19:00', '20:00', 'ativo')
        `, [clinicA, ownerProfile.profissional_id, conflictingAppointmentLocation.body.id]);
        const preserveAppointmentSchedule = response();
        await controllers.practice.deleteLocation({
            ...ownerRequest, params: { id: String(conflictingAppointmentLocation.body.id) }
        }, preserveAppointmentSchedule);
        assert.equal(preserveAppointmentSchedule.body.deleted, false);
        const [externalContextAppointment] = await setup.execute(`
            INSERT INTO consultas (
                clinica_id, paciente_id, profissional_id, consultorio_local_id,
                inicio_em, fim_em, status, criado_por_usuario_id
            ) VALUES (?, ?, ?, ?, '2099-01-03 22:15:00', '2099-01-03 22:45:00', 'agendada', ?)
        `, [clinicA, patient.body.id, ownerProfile.profissional_id, locationA.body.id, ownerA]);
        const conflictAppointmentReactivation = response();
        await controllers.practice.updateLocationStatus({
            ...ownerRequest, params: { id: String(conflictingAppointmentLocation.body.id) },
            body: { status: 'ativo' }
        }, conflictAppointmentReactivation);
        assert.equal(conflictAppointmentReactivation.statusCode, 409);
        assert.match(conflictAppointmentReactivation.body.error, /consulta futura conflitante/);
        const [[appointmentConflictPreserved]] = await setup.execute(`
            SELECT l.status AS local_status, c.status AS consulta_status
            FROM consultorio_locais l JOIN consultas c
              ON c.clinica_id = l.clinica_id AND c.consultorio_local_id = ?
            WHERE l.clinica_id = ? AND l.id = ? AND c.id = ?
        `, [locationA.body.id, clinicA, conflictingAppointmentLocation.body.id, externalContextAppointment.insertId]);
        assert.deepEqual(appointmentConflictPreserved, { local_status: 'inativo', consulta_status: 'agendada' });

        const raceLocation = response();
        await controllers.practice.createLocation({
            ...ownerRequest, body: {
                nome: 'Unidade Sintética Concorrente', endereco_linha: 'Rua de Teste, 8',
                cidade: 'São Paulo', uf: 'SP'
            }
        }, raceLocation);
        assert.equal(raceLocation.statusCode, 201);
        const raceGrade = response();
        await controllers.availability.replaceWeeklyAvailability({
            ...ownerRequest, params: { professionalId: String(ownerProfile.profissional_id) },
            body: { consultorio_local_id: raceLocation.body.id, intervalos: Array.from({ length: 7 }, (_, day) => ({
                dia_semana: day, tipo: 'atendimento', inicio: '19:00', fim: '20:00'
            })) }
        }, raceGrade);
        assert.equal(raceGrade.statusCode, 200);
        const raceStartDate = new Date(Date.now() + 15 * 86400000);
        const raceLocalDate = `${raceStartDate.getUTCFullYear()}-${String(raceStartDate.getUTCMonth() + 1).padStart(2, '0')}-${String(raceStartDate.getUTCDate()).padStart(2, '0')}`;
        const concurrentBooking = response();
        const concurrentDeactivation = response();
        await Promise.all([
            controllers.appointment.agendarConsulta({ ...ownerRequest, body: {
                paciente_id: patient.body.id, profissional_id: ownerProfile.profissional_id,
                especialidade_id: specialty.body.id, consultorio_local_id: raceLocation.body.id,
                inicio_local: `${raceLocalDate}T19:00`, duracao_minutos: 30
            } }, concurrentBooking),
            controllers.practice.updateLocationStatus({
                ...ownerRequest, params: { id: String(raceLocation.body.id) },
                body: { status: 'inativo' }
            }, concurrentDeactivation)
        ]);
        if (concurrentBooking.statusCode === 201) {
            assert.equal(concurrentDeactivation.statusCode, 409,
                'reserva serializada vence e impede desativação com consulta futura');
        } else {
            assert.ok([404, 409].includes(concurrentBooking.statusCode),
                'desativação ou rollback por conflito de transação impede reserva');
            assert.equal(concurrentDeactivation.statusCode, 200);
        }
        const [[raceState]] = await setup.execute(`
            SELECT l.status AS local_status,
                   (SELECT COUNT(*) FROM consultas c WHERE c.clinica_id = l.clinica_id
                     AND c.consultorio_local_id = l.id AND c.status IN ('agendada','confirmada')
                     AND c.fim_em > UTC_TIMESTAMP(6)) AS consultas_futuras
            FROM consultorio_locais l WHERE l.clinica_id = ? AND l.id = ?
        `, [clinicA, raceLocation.body.id]);
        if (concurrentBooking.statusCode === 201) {
            assert.deepEqual({ status: raceState.local_status, future: Number(raceState.consultas_futuras) },
                { status: 'ativo', future: 1 });
        } else {
            assert.deepEqual({ status: raceState.local_status, future: Number(raceState.consultas_futuras) },
                { status: 'inativo', future: 0 });
        }

        const futureLocation = response();
        await controllers.practice.createLocation({
            ...ownerRequest, body: {
                nome: 'Unidade Sintética Futura', endereco_linha: 'Rua de Teste, 5',
                cidade: 'São Paulo', uf: 'SP'
            }
        }, futureLocation);
        assert.equal(futureLocation.statusCode, 201);
        const futureStart = new Date(Date.now() + 3 * 86400000);
        const futureEnd = new Date(futureStart.getTime() + 30 * 60000);
        const [futureAppointment] = await setup.execute(`
            INSERT INTO consultas (
                clinica_id, paciente_id, profissional_id, consultorio_local_id,
                inicio_em, fim_em, status, criado_por_usuario_id
            ) VALUES (?, ?, ?, ?, ?, ?, 'agendada', ?)
        `, [clinicA, patient.body.id, ownerProfile.profissional_id, futureLocation.body.id,
            sqlTime(futureStart), sqlTime(futureEnd), ownerA]);
        const refuseFutureDelete = response();
        await controllers.practice.deleteLocation({
            ...ownerRequest, params: { id: String(futureLocation.body.id) }
        }, refuseFutureDelete);
        assert.equal(refuseFutureDelete.statusCode, 409);
        const [[futurePreserved]] = await setup.execute(`
            SELECT loc.status, c.status AS consulta_status
            FROM consultorio_locais loc
            JOIN consultas c ON c.clinica_id = loc.clinica_id
              AND c.consultorio_local_id = loc.id
            WHERE loc.clinica_id = ? AND loc.id = ? AND c.id = ?
        `, [clinicA, futureLocation.body.id, futureAppointment.insertId]);
        assert.deepEqual(futurePreserved, { status: 'ativo', consulta_status: 'agendada' });

        const [[preserved]] = await setup.execute(`
            SELECT status FROM consultorio_locais WHERE clinica_id = ? AND id = ?
        `, [clinicA, locationA.body.id]);
        assert.equal(preserved.status, 'ativo');
        const [[isolatedPatients]] = await setup.execute(`
            SELECT COUNT(*) AS total FROM pacientes WHERE clinica_id = ?
        `, [clinicB]);
        assert.equal(Number(isolatedPatients.total), 0);
        await verifyPatientRoutes({db:setup,auth:controllers.auth,practiceId:clinicA,ownerId:ownerA,
            professionalId:Number(ownerProfile.profissional_id),specialtyId:Number(specialty.body.id),
            locationId:Number(locationA.body.id),date:localDate,secretaryId:Number(activeSecretary.usuario_id),
            otherProfessionalId:ownerB});
        await verifyProfessionalIdentity({ setup, controllers, operatorId: operator.userId, response });
        await verifyWeeklyLocationRegression({
            setup, config, pool, controllers, clinicId: clinicB, ownerId: ownerB,
            response, patientIdentification
        });
    } finally {
        if (originalSendInvitation) {
            require('../services/invitation-mailer').sendInvitation = originalSendInvitation;
        }
        await pool?.end();
        await setup.end();
    }
});

test('proteção destrutiva recusa bancos de demonstração e valida SELECTs antes da limpeza', () => {
    assert.equal(
        assertPracticeDisposableDatabaseName('vitalis_consultorios_local_test'),
        'vitalis_consultorios_local_test'
    );
    for (const unsafe of ['vitalis_m3_validacao', 'vitalis_dev', 'vitalis_consultorios']) {
        assert.throws(() => assertPracticeDisposableDatabaseName(unsafe), /Operação recusada/);
    }
    const source = require('node:fs').readFileSync(__filename, 'utf8');
    assert.ok(source.indexOf('confirmPracticeTestEnvironment') < source.indexOf('DROP TABLE'));
    const safety = require('node:fs').readFileSync(
        path.join(__dirname, '..', 'support', 'mysql-test-safety.js'), 'utf8'
    );
    assert.match(safety, /SELECT DATABASE\(\)/);
    assert.match(safety, /SELECT VERSION\(\)/);
});
