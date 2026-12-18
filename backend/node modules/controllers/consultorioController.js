const pool = require('../config/database');
const { professionalIdentity, professionalCapabilities, lockAndCheckRegistration } = require('../support/professional-identity');
const { validIdentitySession, revokeProfessionalSessions } = require('../support/session-version');
const { acquireProfessionalAgendaMutex } = require('../support/agenda-mutex');
const { utcToLocal } = require('../support/clinic-time');

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UF = /^[A-Z]{2}$/;

function text(value, min, max) {
    if (typeof value !== 'string') return null;
    const normalized = value.trim().replace(/\s+/g, ' ');
    return normalized.length >= min && normalized.length <= max ? normalized : null;
}

function positiveId(value) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function clockMinutes(value) {
    const match = String(value || '').match(/^(\d{2}):(\d{2})(?::\d{2})?$/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function intervalsOverlap(firstStart, firstEnd, secondStart, secondEnd) {
    return firstStart < secondEnd && firstEnd > secondStart;
}

function localAppointmentOverlapsSchedule(startUtc, endUtc, timezoneName, schedules) {
    const localStart = utcToLocal(startUtc, timezoneName);
    const localEnd = utcToLocal(endUtc, timezoneName);
    if (!localStart || !localEnd) return false;
    const wallStart = new Date(`${localStart}:00Z`);
    const wallEnd = new Date(`${localEnd}:00Z`);
    if (!Number.isFinite(wallStart.getTime()) || !Number.isFinite(wallEnd.getTime())
        || wallEnd <= wallStart) return false;
    let cursor = wallStart;
    while (cursor < wallEnd) {
        const nextDay = new Date(Date.UTC(
            cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate() + 1
        ));
        const segmentEnd = nextDay < wallEnd ? nextDay : wallEnd;
        const day = cursor.getUTCDay();
        const segmentStartMinute = cursor.getUTCHours() * 60 + cursor.getUTCMinutes();
        const segmentEndMinute = segmentEnd.getTime() === nextDay.getTime()
            ? 1440 : segmentEnd.getUTCHours() * 60 + segmentEnd.getUTCMinutes();
        if (schedules.some((schedule) => Number(schedule.dia_semana) === day
            && schedule.tipo === 'atendimento'
            && intervalsOverlap(
                clockMinutes(schedule.inicio_local), clockMinutes(schedule.fim_local),
                segmentStartMinute, segmentEndMinute
            ))) return true;
        cursor = segmentEnd;
    }
    return false;
}

async function locationReactivationConflict(connection, clinicId, locationId, owner) {
    const [schedules] = await connection.execute(`
        SELECT dia_semana, tipo, inicio_local, fim_local
        FROM disponibilidades_profissional
        WHERE clinica_id = ? AND profissional_id = ? AND consultorio_local_id = ?
          AND status = 'ativo' AND tipo = 'atendimento'
        ORDER BY dia_semana, inicio_local FOR UPDATE
    `, [clinicId, owner.profissional_id, locationId]);
    if (!schedules.length) return null;

    const [otherSchedules] = await connection.execute(`
        SELECT d.dia_semana, d.inicio_local, d.fim_local
        FROM disponibilidades_profissional d
        LEFT JOIN consultorio_locais l ON l.clinica_id = d.clinica_id
          AND l.id = d.consultorio_local_id
        WHERE d.clinica_id = ? AND d.profissional_id = ?
          AND (d.consultorio_local_id IS NULL
            OR (d.consultorio_local_id <> ? AND l.status = 'ativo'))
          AND d.status = 'ativo'
          AND d.tipo = 'atendimento'
        ORDER BY d.dia_semana, d.inicio_local FOR UPDATE
    `, [clinicId, owner.profissional_id, locationId]);
    const scheduleConflict = schedules.some((schedule) => otherSchedules.some((other) =>
        Number(schedule.dia_semana) === Number(other.dia_semana)
        && intervalsOverlap(
            clockMinutes(schedule.inicio_local), clockMinutes(schedule.fim_local),
            clockMinutes(other.inicio_local), clockMinutes(other.fim_local)
        )));
    if (scheduleConflict) return 'grade';

    // Identity is verified by ownerContext. Serialize against bookings in every linked context.
    const [appointments] = await connection.execute(`
        SELECT c.inicio_em, c.fim_em
        FROM consultas c
        JOIN profissionais p ON p.clinica_id = c.clinica_id AND p.id = c.profissional_id
        WHERE p.usuario_id = ? AND c.status IN ('agendada', 'confirmada')
          AND c.fim_em > UTC_TIMESTAMP(6)
        ORDER BY c.inicio_em FOR UPDATE
    `, [owner.usuario_id]);
    return appointments.some((appointment) => localAppointmentOverlapsSchedule(
        appointment.inicio_em, appointment.fim_em, owner.timezone, schedules
    )) ? 'consulta' : null;
}

function timezone(value) {
    const normalized = text(value, 1, 64);
    if (!normalized) return null;
    try {
        new Intl.DateTimeFormat('pt-BR', { timeZone: normalized }).format(new Date());
        return normalized;
    } catch { return null; }
}

async function platformOperator(executor, userId, lock = false) {
    const [rows] = await executor.execute(`
        SELECT op.id FROM operadores_plataforma op
        JOIN usuarios u ON u.id = op.usuario_id AND u.status = 'ativo'
        WHERE op.usuario_id = ? AND op.status = 'ativo'${lock ? ' FOR UPDATE' : ''}
    `, [userId]);
    return rows[0] ? Number(rows[0].id) : null;
}

async function ownerContext(executor, clinicId, userId, lock = false) {
    const [rows] = await executor.execute(`
        SELECT cp.clinica_id, cp.titular_usuario_id, cp.status,
               c.nome, c.slug, c.timezone, c.status AS clinica_status,
               cu.status AS vinculo_status, cu.papel, u.status AS usuario_status,
               p.id AS profissional_id, p.usuario_id, p.status AS profissional_status,
               ip.status_verificacao AS identidade_status
        FROM consultorios_profissionais cp
        JOIN clinicas c ON c.id = cp.clinica_id
        JOIN clinica_usuarios cu ON cu.clinica_id = cp.clinica_id
          AND cu.usuario_id = cp.titular_usuario_id
        JOIN usuarios u ON u.id = cp.titular_usuario_id
        JOIN identidades_profissionais ip ON ip.usuario_id = cp.titular_usuario_id
          AND ip.status_verificacao = 'verificada'
        JOIN profissionais p ON p.clinica_id = cp.clinica_id
          AND p.usuario_id = cp.titular_usuario_id
        WHERE cp.clinica_id = ? AND cp.titular_usuario_id = ?${lock ? ' FOR UPDATE' : ''}
    `, [clinicId, userId]);
    const row = rows[0];
    if (!row || row.status !== 'ativo' || row.clinica_status !== 'ativa'
        || row.vinculo_status !== 'ativo' || row.papel !== 'profissional'
        || row.usuario_status !== 'ativo' || row.profissional_status !== 'ativo') return null;
    return row;
}

function logFailure(operation, error) {
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code)
        ? error.code : 'UNEXPECTED';
    console.error('[consultorios] operation_failed', { operation, code });
}

exports.getIdentity = async (req, res) => {
    try {
        const [rows] = await pool.execute(`
            SELECT tipo_profissional, conselho_tipo, conselho_numero, conselho_uf, profissao_codigo,
                   conselho_regional, nome_exibicao, status_verificacao, verificado_em,
                   (profissao_codigo IS NULL) AS requer_regularizacao,
                   (profissao_codigo IS NOT NULL AND status_verificacao='verificada'
                    AND NOT EXISTS (SELECT 1 FROM consultorios_profissionais cp
                      WHERE cp.titular_usuario_id=identidades_profissionais.usuario_id)) AS pode_provisionar
            FROM identidades_profissionais WHERE usuario_id = ? LIMIT 1
        `, [req.userId]);
        return rows[0]
            ? res.status(200).json(rows[0])
            : res.status(404).json({
                error: 'Identidade profissional ainda não cadastrada.',
                code: 'PROFESSIONAL_IDENTITY_NOT_FOUND'
            });
    } catch (error) {
        logFailure('identity_get', error);
        return res.status(500).json({ error: 'Erro ao consultar identidade profissional.' });
    }
};

exports.getCapabilities = async (req, res) => {
    try {
        const [rows] = await pool.execute(`
            SELECT profissao_codigo, status_verificacao FROM identidades_profissionais
            WHERE usuario_id = ? LIMIT 1
        `, [req.userId]);
        const identity = rows[0];
        const capabilities = professionalCapabilities({
            professionCode: identity?.profissao_codigo,
            verification: identity?.status_verificacao,
            role: req.tenant?.role,
            owner: req.tenant?.isPracticeOwner === true,
            legacyExistingOwner: req.tenant?.isPracticeOwner === true,
            activeLink: Boolean(req.tenant)
        });
        return res.status(200).json({
            disponiveis: { gerenciar_consultorio: capabilities.managePractice },
            futuros: ['psychology_records', 'psychology_restricted_records',
                'psychology_documents', 'medical_records', 'medical_documents'],
            bloqueados: ['prontuario_comercial']
        });
    } catch (error) {
        logFailure('capabilities_get', error);
        return res.status(500).json({ error: 'Erro ao consultar capacidades profissionais.' });
    }
};

exports.createIdentity = async (req, res) => {
    const payload = professionalIdentity(req.body);
    if (!payload) return res.status(400).json({ error: 'Dados profissionais inválidos.' });
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        if (!await validIdentitySession(connection, req.userId, req.auth?.authVersion, true)) {
            await connection.rollback();
            return res.status(401).json({ error: 'Sessão revogada. Entre novamente.' });
        }
        if (!await lockAndCheckRegistration(connection, payload)) {
            await connection.rollback();
            return res.status(409).json({ error: 'Registro profissional já cadastrado.' });
        }
        await connection.execute(`
            INSERT INTO identidades_profissionais (
                usuario_id, tipo_profissional, conselho_tipo, conselho_numero, conselho_uf,
                profissao_codigo, conselho_regional, nome_exibicao,
                registro_jurisdicao, registro_chave, registro_original
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [req.userId, payload.professionalType, payload.councilType, payload.councilNumber,
            payload.councilState, payload.professionCode, payload.regional, payload.displayName,
            payload.jurisdiction, payload.registrationKey, payload.originalNumber]);
        await connection.commit();
        return res.status(201).json({ id: req.userId, status_verificacao: 'pendente',
            message: 'Identidade profissional enviada para verificação.' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        if (error.code === 'ER_DUP_ENTRY' || error.code === 'ER_LOCK_DEADLOCK')
            return res.status(409).json({ error: 'Identidade ou registro profissional já cadastrado. Tente novamente.' });
        logFailure('identity_create', error);
        return res.status(500).json({ error: 'Erro ao cadastrar identidade profissional.' });
    } finally { connection?.release(); }
};

exports.regularizeIdentity = async (req, res) => {
    const userId = positiveId(req.params.userId);
    const payload = professionalIdentity(req.body);
    const source = req.body?.fonte;
    const reason = typeof req.body?.justificativa === 'string' ? req.body.justificativa.trim() : '';
    const expected = payload?.councilType === 'CRP' ? 'CFP_CRP' : 'CFM_CRM';
    if (!userId || !payload?.displayName || source !== expected || reason.length < 5 || reason.length > 500)
        return res.status(400).json({ error: 'Informe identidade, fonte oficial e justificativa.' });
    if (Number(req.userId) === userId)
        return res.status(403).json({ error: 'A própria identidade não pode ser regularizada.' });
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        if (!await validIdentitySession(connection, req.userId, req.auth?.authVersion, true)) {
            await connection.rollback();
            return res.status(401).json({ error: 'Sessão revogada. Entre novamente.' });
        }
        const operatorId = await platformOperator(connection, req.userId, true);
        if (!operatorId) {
            await connection.rollback();
            return res.status(403).json({ error: 'Operação restrita à plataforma.' });
        }
        await connection.execute('SELECT id FROM usuarios WHERE id=? FOR UPDATE', [userId]);
        if (!await lockAndCheckRegistration(connection, payload, userId)) {
            await connection.rollback();
            return res.status(409).json({ error: 'Registro profissional já cadastrado.' });
        }
        const [rows] = await connection.execute(
            'SELECT * FROM identidades_profissionais WHERE usuario_id=? FOR UPDATE', [userId]);
        const previous = rows[0];
        if (!previous || previous.profissao_codigo !== null) {
            await connection.rollback();
            return res.status(409).json({ error: 'Identidade legada não disponível para regularização.' });
        }
        await connection.execute(`
            UPDATE identidades_profissionais SET tipo_profissional=?, conselho_tipo=?, conselho_numero=?,
              conselho_uf=?, profissao_codigo=?, conselho_regional=?, nome_exibicao=?,
              registro_jurisdicao=?, registro_chave=?, registro_original=?, regularizado_por_operador_id=?, status_verificacao='pendente',
              verificado_por_operador_id=NULL, verificado_em=NULL WHERE usuario_id=?
        `, [payload.professionalType, payload.councilType, payload.councilNumber, payload.councilState,
            payload.professionCode, payload.regional, payload.displayName, payload.jurisdiction,
            payload.registrationKey, payload.originalNumber, operatorId, userId]);
        // Atualiza somente o perfil operacional do titular no consultório existente.
        // IDs, vínculos, registros clínicos e snapshots históricos permanecem intactos.
        await connection.execute(`
            UPDATE profissionais p
            JOIN consultorios_profissionais cp ON cp.clinica_id=p.clinica_id AND cp.titular_usuario_id=p.usuario_id
            SET p.nome_exibicao=?, p.tipo_profissional=?, p.conselho_tipo=?, p.conselho_numero=?
            WHERE cp.titular_usuario_id=?
        `, [payload.displayName, payload.professionalType, payload.councilType, payload.councilNumber, userId]);
        await revokeProfessionalSessions(connection, userId);
        await connection.execute(`
            INSERT INTO auditoria_plataforma
              (operador_plataforma_id, acao, entidade_tipo, entidade_id, metadados)
            VALUES (?, 'identidade_profissional_regularizada', 'usuario', ?, ?)
        `, [operatorId, userId, JSON.stringify({ anterior: {
            tipo_profissional: previous.tipo_profissional, conselho_tipo: previous.conselho_tipo,
            conselho_numero: previous.conselho_numero, conselho_uf: previous.conselho_uf,
            status_verificacao: previous.status_verificacao
        }, profissao_codigo: payload.professionCode, conselho_tipo: payload.councilType,
        registro_original: payload.originalNumber, jurisdicao: payload.jurisdiction, fonte: source, justificativa: reason })]);
        await connection.commit();
        return res.status(200).json({ message: 'Identidade regularizada e pendente de verificação independente.' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        if (['ER_DUP_ENTRY','ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(error.code))
            return res.status(409).json({ error: 'Conflito de registro profissional. Tente novamente.' });
        logFailure('identity_regularize', error);
        return res.status(500).json({ error: 'Erro ao regularizar identidade.' });
    } finally { connection?.release(); }
};

exports.verifyIdentity = async (req, res) => {
    const userId = positiveId(req.params.userId);
    const nextStatus = req.body?.status_verificacao;
    if (!userId || !['verificada', 'suspensa'].includes(nextStatus)) {
        return res.status(400).json({ error: 'Usuário ou situação de verificação inválida.' });
    }
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        if (!await validIdentitySession(connection, req.userId, req.auth?.authVersion, true)) {
            await connection.rollback();
            return res.status(401).json({ error: 'Sessão revogada. Entre novamente.' });
        }
        const operatorId = await platformOperator(connection, req.userId, true);
        if (!operatorId) {
            await connection.rollback();
            return res.status(403).json({ error: 'Operação restrita à plataforma.' });
        }
        const [identities] = await connection.execute(`
            SELECT ip.usuario_id, ip.status_verificacao, ip.profissao_codigo, ip.conselho_tipo,
                   ip.conselho_numero, ip.conselho_uf, ip.conselho_regional, ip.regularizado_por_operador_id, u.status AS usuario_status
            FROM identidades_profissionais ip
            JOIN usuarios u ON u.id = ip.usuario_id
            WHERE ip.usuario_id = ? FOR UPDATE
        `, [userId]);
        if (!identities[0]) {
            await connection.rollback();
            return res.status(404).json({ error: 'Identidade profissional não encontrada.' });
        }
        if (identities[0].usuario_status !== 'ativo') {
            await connection.rollback();
            return res.status(409).json({ error: 'A conta profissional não está ativa.' });
        }
        if (identities[0].status_verificacao === nextStatus) {
            await connection.rollback();
            return res.status(409).json({ error: 'A identidade profissional já possui esta situação.' });
        }
        const identity = identities[0];
        if (nextStatus === 'verificada' && identity.regularizado_por_operador_id != null
            && Number(identity.regularizado_por_operador_id) === operatorId) {
            await connection.rollback();
            return res.status(403).json({ error: 'A verificação do legado exige outro operador.' });
        }
        const source = req.body?.fonte;
        const reason = typeof req.body?.justificativa === 'string' ? req.body.justificativa.trim() : '';
        const expectedSource = identity.profissao_codigo === 'PSICOLOGIA' ? 'CFP_CRP'
            : identity.profissao_codigo === 'MEDICINA' ? 'CFM_CRM' : null;
        if ((nextStatus === 'verificada' && (!expectedSource || source !== expectedSource))
            || (nextStatus === 'suspensa' && ![expectedSource, 'ADMINISTRATIVA'].filter(Boolean).includes(source))
            || reason.length < 5 || reason.length > 500) {
            await connection.rollback();
            return res.status(400).json({ error: 'Informe fonte e justificativa. Identidades legadas exigem revisão manual.' });
        }
        if (Number(req.userId) === userId) {
            await connection.rollback();
            return res.status(403).json({ error: 'A própria identidade não pode ser verificada.' });
        }
        await connection.execute(`
            UPDATE identidades_profissionais
            SET status_verificacao = ?, verificado_por_operador_id = ?,
                verificado_em = CASE WHEN ? = 'verificada' THEN UTC_TIMESTAMP(6) ELSE verificado_em END
            WHERE usuario_id = ?
        `, [nextStatus, operatorId, nextStatus, userId]);
        await connection.execute(`
            INSERT INTO verificacoes_identidade_profissional
                (usuario_id, operador_id, situacao, profissao_codigo, conselho_tipo, conselho_numero,
                 conselho_uf, conselho_regional, fonte, justificativa)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [userId, operatorId, nextStatus, identity.profissao_codigo, identity.conselho_tipo,
            identity.conselho_numero, identity.conselho_uf, identity.conselho_regional, source, reason]);
        if (nextStatus === 'suspensa' || identity.status_verificacao === 'suspensa') {
            await revokeProfessionalSessions(connection, userId);
        }
        await connection.execute(`
            INSERT INTO auditoria_plataforma (
                operador_plataforma_id, acao, entidade_tipo, entidade_id, metadados
            ) VALUES (?, 'identidade_profissional_status_alterado', 'usuario', ?, ?)
        `, [operatorId, userId, JSON.stringify({ status: nextStatus })]);
        await connection.commit();
        return res.status(200).json({ message: 'Verificação profissional atualizada.' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        if (['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(error.code))
            return res.status(409).json({ error: 'Identidade alterada em paralelo. Tente novamente.' });
        logFailure('identity_verify', error);
        return res.status(500).json({ error: 'Erro ao atualizar verificação profissional.' });
    } finally { connection?.release(); }
};

exports.listIdentityReviews = async (req, res) => {
    const requestedStatus = req.query?.status ?? 'pendente';
    if (!['pendente', 'verificada', 'suspensa'].includes(requestedStatus)) {
        return res.status(400).json({ error: 'Situação de verificação inválida.' });
    }
    try {
        if (!await platformOperator(pool, req.userId)) {
            return res.status(403).json({ error: 'Operação restrita à plataforma.' });
        }
        const [rows] = await pool.execute(`
            SELECT ip.usuario_id, u.nome, u.email, ip.tipo_profissional,
                   ip.conselho_tipo, ip.conselho_numero, ip.conselho_uf, ip.profissao_codigo,
                   ip.conselho_regional, ip.nome_exibicao, ip.status_verificacao, ip.criado_em, ip.verificado_em
            FROM identidades_profissionais ip
            JOIN usuarios u ON u.id = ip.usuario_id AND u.status = 'ativo'
            WHERE ip.status_verificacao = ?
            ORDER BY ip.criado_em, ip.usuario_id
            LIMIT 200
        `, [requestedStatus]);
        return res.status(200).json(rows.map((row) => ({
            ...row, usuario_id: Number(row.usuario_id)
        })));
    } catch (error) {
        logFailure('identity_reviews_list', error);
        return res.status(500).json({ error: 'Erro ao listar verificações profissionais.' });
    }
};

exports.provision = async (req, res) => {
    const name = text(req.body?.nome, 2, 160);
    const practiceSlug = text(req.body?.slug, 3, 100)?.toLowerCase();
    const practiceTimezone = timezone(req.body?.timezone);
    const displayName = text(req.body?.nome_exibicao, 2, 160);
    if (!name || !practiceSlug || !SLUG.test(practiceSlug) || !practiceTimezone || !displayName) {
        return res.status(400).json({ error: 'Nome, slug, fuso e nome de exibição devem ser válidos.' });
    }
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        if (!await validIdentitySession(connection, req.userId, req.auth?.authVersion, true)) {
            await connection.rollback();
            return res.status(401).json({ error: 'Sessão revogada. Entre novamente.' });
        }
        const [users] = await connection.execute(`
            SELECT u.id, u.status, ip.tipo_profissional, ip.conselho_tipo,
                   ip.conselho_numero, ip.profissao_codigo, ip.status_verificacao
            FROM usuarios u
            JOIN identidades_profissionais ip ON ip.usuario_id = u.id
            WHERE u.id = ? FOR UPDATE
        `, [req.userId]);
        const identity = users[0];
        if (!identity || !identity.profissao_codigo || identity.status !== 'ativo' || !professionalCapabilities({
            professionCode: identity.profissao_codigo, verification: identity.status_verificacao,
            role: 'profissional', owner: true, activeLink: true
        }).managePractice) {
            await connection.rollback();
            return res.status(403).json({
                error: 'É necessária uma identidade profissional ativa e verificada para criar um consultório.'
            });
        }
        const [existing] = await connection.execute(`
            SELECT cp.clinica_id FROM consultorios_profissionais cp
            WHERE cp.titular_usuario_id = ? FOR UPDATE
        `, [req.userId]);
        if (existing[0]) {
            await connection.rollback();
            return res.status(409).json({ error: 'Este profissional já possui um consultório.' });
        }
        const [slugRows] = await connection.execute(
            'SELECT id FROM clinicas WHERE slug = ? LIMIT 1 FOR UPDATE', [practiceSlug]
        );
        if (slugRows[0]) {
            await connection.rollback();
            return res.status(409).json({ error: 'Este endereço do consultório já está em uso.' });
        }
        const [clinicResult] = await connection.execute(`
            INSERT INTO clinicas (nome, slug, timezone, status) VALUES (?, ?, ?, 'ativa')
        `, [name, practiceSlug, practiceTimezone]);
        const clinicId = Number(clinicResult.insertId);
        await connection.execute(`
            INSERT INTO clinica_usuarios (clinica_id, usuario_id, papel, status)
            VALUES (?, ?, 'profissional', 'ativo')
        `, [clinicId, req.userId]);
        const [professionalResult] = await connection.execute(`
            INSERT INTO profissionais (
                clinica_id, usuario_id, nome_exibicao, tipo_profissional,
                conselho_tipo, conselho_numero, status
            ) VALUES (?, ?, ?, ?, ?, ?, 'ativo')
        `, [clinicId, req.userId, displayName, identity.tipo_profissional,
            identity.conselho_tipo, identity.conselho_numero]);
        await connection.execute(`
            INSERT INTO consultorios_profissionais (
                clinica_id, titular_usuario_id, status, catalogo_status
            ) VALUES (?, ?, 'ativo', 'privado')
        `, [clinicId, req.userId]);
        await connection.execute(`
            INSERT INTO auditoria (
                clinica_id, usuario_id, acao, entidade_tipo, entidade_id, metadados
            ) VALUES (?, ?, 'consultorio_provisionado', 'consultorio', ?, ?)
        `, [clinicId, req.userId, clinicId, JSON.stringify({
            profissional_id: Number(professionalResult.insertId), catalogo_status: 'privado'
        })]);
        await connection.commit();
        return res.status(201).json({
            id: clinicId,
            message: 'Consultório criado com segurança.',
            consultorio: { id: clinicId, nome: name, slug: practiceSlug, timezone: practiceTimezone }
        });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'O consultório, vínculo ou registro já existe.' });
        }
        logFailure('provision', error);
        return res.status(500).json({ error: 'Erro ao criar consultório.' });
    } finally { connection?.release(); }
};

exports.context = async (req, res) => {
    try {
        const owner = await ownerContext(pool, req.tenant.clinicId, req.userId);
        if (!owner) return res.status(403).json({ error: 'Acesso restrito ao titular do consultório.' });
        const [locations] = await pool.execute(`
            SELECT id, nome, endereco_linha, cidade, uf, cep, status
            FROM consultorio_locais WHERE clinica_id = ? ORDER BY nome, id
        `, [req.tenant.clinicId]);
        return res.status(200).json({
            consultorio: {
                id: Number(owner.clinica_id), nome: owner.nome, slug: owner.slug,
                timezone: owner.timezone, profissional_id: Number(owner.profissional_id)
            },
            locais: locations.map((location) => ({ ...location, id: Number(location.id) }))
        });
    } catch (error) {
        logFailure('context', error);
        return res.status(500).json({ error: 'Erro ao carregar consultório.' });
    }
};

function locationPayload(body = {}) {
    const name = text(body.nome, 2, 120);
    const address = text(body.endereco_linha, 3, 200);
    const city = text(body.cidade, 2, 120);
    const state = text(body.uf, 2, 2)?.toUpperCase();
    const postalCode = body.cep ? String(body.cep).replace(/\D/g, '') : null;
    return name && address && city && UF.test(state) && (!postalCode || postalCode.length === 8)
        ? { name, address, city, state, postalCode } : null;
}

exports.createLocation = async (req, res) => {
    const payload = locationPayload(req.body);
    if (!payload) return res.status(400).json({ error: 'Dados do local de atendimento inválidos.' });
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        if (!await ownerContext(connection, req.tenant.clinicId, req.userId, true)) {
            await connection.rollback();
            return res.status(403).json({ error: 'Acesso restrito ao titular do consultório.' });
        }
        const [result] = await connection.execute(`
            INSERT INTO consultorio_locais (
                clinica_id, nome, endereco_linha, cidade, uf, cep, status
            ) VALUES (?, ?, ?, ?, ?, ?, 'ativo')
        `, [req.tenant.clinicId, payload.name, payload.address, payload.city,
            payload.state, payload.postalCode]);
        const locationId = Number(result.insertId);
        await connection.execute(`
            INSERT INTO auditoria (clinica_id, usuario_id, acao, entidade_tipo, entidade_id)
            VALUES (?, ?, 'local_atendimento_criado', 'consultorio_local', ?)
        `, [req.tenant.clinicId, req.userId, locationId]);
        await connection.commit();
        return res.status(201).json({ id: locationId, message: 'Local de atendimento cadastrado.' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'Já existe um local com este nome no consultório.' });
        }
        logFailure('location_create', error);
        return res.status(500).json({ error: 'Erro ao cadastrar local de atendimento.' });
    } finally { connection?.release(); }
};

exports.updateLocation = async (req, res) => {
    const locationId = positiveId(req.params.id);
    const payload = locationPayload(req.body);
    if (!locationId || !payload) return res.status(400).json({ error: 'Dados do local de atendimento inválidos.' });
    const clinicId = req.tenant.clinicId;
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        if (!await ownerContext(connection, clinicId, req.userId, true)) {
            await connection.rollback();
            return res.status(403).json({ error: 'Acesso restrito ao titular do consultório.' });
        }
        const [rows] = await connection.execute(`
            SELECT id, nome, endereco_linha, cidade, uf, cep, status
            FROM consultorio_locais WHERE clinica_id = ? AND id = ? FOR UPDATE
        `, [clinicId, locationId]);
        if (!rows.length) {
            await connection.rollback();
            return res.status(404).json({ error: 'Local não encontrado no consultório ativo.' });
        }
        await connection.execute(`
            UPDATE consultorio_locais SET nome = ?, endereco_linha = ?, cidade = ?, uf = ?, cep = ?
            WHERE clinica_id = ? AND id = ?
        `, [payload.name, payload.address, payload.city, payload.state, payload.postalCode,
            clinicId, locationId]);
        await connection.execute(`
            INSERT INTO auditoria (clinica_id, usuario_id, acao, entidade_tipo, entidade_id, metadados)
            VALUES (?, ?, 'local_atendimento_atualizado', 'consultorio_local', ?, ?)
        `, [clinicId, req.userId, locationId, JSON.stringify({
            nome_anterior: rows[0].nome, nome_atual: payload.name,
            endereco_alterado: rows[0].endereco_linha !== payload.address
                || rows[0].cidade !== payload.city || rows[0].uf !== payload.state
                || String(rows[0].cep || '') !== String(payload.postalCode || '')
        })]);
        await connection.commit();
        return res.status(200).json({ message: 'Local de atendimento atualizado.' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'Já existe um local com este nome no consultório.' });
        }
        logFailure('location_update', error);
        return res.status(500).json({ error: 'Erro ao atualizar local de atendimento.' });
    } finally { connection?.release(); }
};

exports.deleteLocation = async (req, res) => {
    const locationId = positiveId(req.params.id);
    if (!locationId) return res.status(400).json({ error: 'Identificador do local inválido.' });
    const clinicId = req.tenant.clinicId;
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const owner = await ownerContext(connection, clinicId, req.userId, true);
        if (!owner) {
            await connection.rollback();
            return res.status(403).json({ error: 'Acesso restrito ao titular do consultório.' });
        }

        // Serialize with reservations across every context of this verified professional.
        await acquireProfessionalAgendaMutex(connection, clinicId, Number(owner.profissional_id), owner);
        const [locations] = await connection.execute(`
            SELECT id, nome, status FROM consultorio_locais
            WHERE clinica_id = ? AND id = ? LIMIT 1 FOR UPDATE
        `, [clinicId, locationId]);
        if (!locations[0]) {
            await connection.rollback();
            return res.status(404).json({ error: 'Local não encontrado no consultório ativo.' });
        }

        const dependencies = [];
        for (const [sql, params] of [
            ['SELECT id FROM consultas WHERE clinica_id = ? AND consultorio_local_id = ? LIMIT 1 FOR UPDATE', [clinicId, locationId]],
            ['SELECT id FROM disponibilidades_profissional WHERE clinica_id = ? AND consultorio_local_id = ? LIMIT 1 FOR UPDATE', [clinicId, locationId]],
            ['SELECT id FROM consultas_historico WHERE clinica_id = ? AND local_anterior_id = ? LIMIT 1 FOR UPDATE', [clinicId, locationId]],
            ['SELECT id FROM consultas_historico WHERE clinica_id = ? AND local_novo_id = ? LIMIT 1 FOR UPDATE', [clinicId, locationId]]
        ]) {
            const [rows] = await connection.execute(sql, params);
            if (rows.length) dependencies.push(true);
        }

        if (dependencies.length) {
            const [future] = await connection.execute(`
                SELECT id FROM consultas
                WHERE clinica_id = ? AND consultorio_local_id = ?
                  AND status IN ('agendada', 'confirmada') AND fim_em > UTC_TIMESTAMP(6)
                LIMIT 1 FOR UPDATE
            `, [clinicId, locationId]);
            if (future.length) {
                await connection.rollback();
                return res.status(409).json({
                    error: 'Este local possui consultas futuras. Reagende ou cancele-as antes de desativar.'
                });
            }

            await connection.execute(`
                UPDATE consultorio_locais SET status = 'inativo'
                WHERE clinica_id = ? AND id = ? AND status <> 'inativo'
            `, [clinicId, locationId]);
            await connection.execute(`
                INSERT INTO auditoria (clinica_id, usuario_id, acao, entidade_tipo, entidade_id, metadados)
                VALUES (?, ?, 'local_atendimento_exclusao_convertida_em_desativacao', 'consultorio_local', ?, ?)
            `, [clinicId, req.userId, locationId, JSON.stringify({
                nome: locations[0].nome,
                motivo: 'dependencias_historicas',
                grade_preservada: true
            })]);
            await connection.commit();
            return res.status(200).json({
                deleted: false, status: 'inativo',
                message: 'O local foi preservado e desativado para manter consultas e histórico.'
            });
        }

        await connection.execute(`
            INSERT INTO auditoria (clinica_id, usuario_id, acao, entidade_tipo, entidade_id, metadados)
            VALUES (?, ?, 'local_atendimento_excluido', 'consultorio_local', ?, ?)
        `, [clinicId, req.userId, locationId, JSON.stringify({ nome: locations[0].nome })]);
        await connection.execute(
            'DELETE FROM consultorio_locais WHERE clinica_id = ? AND id = ?',
            [clinicId, locationId]
        );
        await connection.commit();
        return res.status(200).json({ deleted: true, message: 'Local de atendimento excluído.' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
            return res.status(409).json({
                error: 'O local recebeu novos vínculos durante a operação e foi preservado. Atualize a lista e tente novamente.'
            });
        }
        logFailure('location_delete', error);
        return res.status(500).json({ error: 'Erro ao excluir local de atendimento.' });
    } finally { connection?.release(); }
};

exports.updateLocationStatus = async (req, res) => {
    const locationId = positiveId(req.params.id);
    const status = req.body?.status;
    if (!locationId || !['ativo', 'inativo'].includes(status)) {
        return res.status(400).json({ error: 'Local ou situação inválida.' });
    }
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const owner = await ownerContext(connection, req.tenant.clinicId, req.userId, true);
        if (!owner) {
            await connection.rollback();
            return res.status(403).json({ error: 'Acesso restrito ao titular do consultório.' });
        }
        await acquireProfessionalAgendaMutex(connection, req.tenant.clinicId,
            Number(owner.profissional_id), owner);
        const [locations] = await connection.execute(`
            SELECT id, status FROM consultorio_locais
            WHERE clinica_id = ? AND id = ? LIMIT 1 FOR UPDATE
        `, [req.tenant.clinicId, locationId]);
        if (!locations[0]) {
            await connection.rollback();
            return res.status(404).json({ error: 'Local não encontrado no consultório ativo.' });
        }
        if (status === 'inativo' && locations[0].status !== 'inativo') {
            const [futureAppointments] = await connection.execute(`
                SELECT id FROM consultas
                WHERE clinica_id = ? AND consultorio_local_id = ?
                  AND status IN ('agendada', 'confirmada') AND fim_em > UTC_TIMESTAMP(6)
                LIMIT 1 FOR UPDATE
            `, [req.tenant.clinicId, locationId]);
            if (futureAppointments.length) {
                await connection.rollback();
                return res.status(409).json({
                    error: 'Este local possui consultas futuras. Reagende ou cancele-as antes de desativar.'
                });
            }
        }
        if (status === 'ativo' && locations[0].status === 'inativo') {
            const conflict = await locationReactivationConflict(
                connection, req.tenant.clinicId, locationId, owner
            );
            if (conflict) {
                await connection.execute(`
                    INSERT INTO auditoria (clinica_id, usuario_id, acao, entidade_tipo, entidade_id, metadados)
                    VALUES (?, ?, 'local_atendimento_reativacao_bloqueada', 'consultorio_local', ?, ?)
                `, [req.tenant.clinicId, req.userId, locationId, JSON.stringify({ motivo: conflict })]);
                await connection.commit();
                return res.status(409).json({
                    error: conflict === 'grade'
                        ? 'A grade deste local conflita com outra unidade ativa. Ajuste os horários antes de reativar.'
                        : 'Há uma consulta futura conflitante em outro contexto. Reagende-a antes de reativar.'
                });
            }
        }
        await connection.execute(`
            UPDATE consultorio_locais SET status = ? WHERE clinica_id = ? AND id = ?
        `, [status, req.tenant.clinicId, locationId]);
        await connection.execute(`
            INSERT INTO auditoria (clinica_id, usuario_id, acao, entidade_tipo, entidade_id, metadados)
            VALUES (?, ?, 'local_atendimento_status_alterado', 'consultorio_local', ?, ?)
        `, [req.tenant.clinicId, req.userId, locationId, JSON.stringify({
            status, grade_preservada: true
        })]);
        await connection.commit();
        return res.status(200).json({ message: 'Situação do local atualizada.' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        if (error.code === 'ER_LOCK_DEADLOCK' || error.code === 'ER_LOCK_WAIT_TIMEOUT') {
            return res.status(409).json({ error: 'A agenda foi alterada em paralelo. Atualize os dados e tente novamente.' });
        }
        logFailure('location_status', error);
        return res.status(500).json({ error: 'Erro ao atualizar local de atendimento.' });
    } finally { connection?.release(); }
};

exports.ownerContext = ownerContext;
exports.professionalIdentity = professionalIdentity;
exports.locationPayload = locationPayload;
