const pool = require('../config/database');
const { mysqlUtc, utcToLocal, zonedLocalToUtc } = require('../support/clinic-time');
const { acquireProfessionalAgendaMutex } = require('../support/agenda-mutex');

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const BLOCK_TYPES = new Set(['ferias', 'feriado', 'indisponibilidade']);
const SLOT_TYPES = new Set(['atendimento', 'descanso']);

function positiveId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function minuteOfDay(value) {
    if (typeof value !== 'string' || !TIME.test(value)) return null;
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
}

function weeklyPayload(body = {}) {
    if (!Array.isArray(body.intervalos) || body.intervalos.length > 70) return null;
    const intervals = body.intervalos.map((item) => {
        const day = Number(item?.dia_semana);
        const startMinute = minuteOfDay(item?.inicio);
        const endMinute = minuteOfDay(item?.fim);
        if (!Number.isInteger(day) || day < 0 || day > 6 || !SLOT_TYPES.has(item?.tipo)
            || startMinute === null || endMinute === null || endMinute <= startMinute) return null;
        return {
            day,
            type: item.tipo,
            start: item.inicio,
            end: item.fim,
            startMinute,
            endMinute
        };
    });
    if (intervals.some((item) => item === null)) return null;
    intervals.sort((a, b) => a.day - b.day || a.startMinute - b.startMinute || a.endMinute - b.endMinute);
    for (let index = 1; index < intervals.length; index += 1) {
        const previous = intervals[index - 1];
        const current = intervals[index];
        if (previous.day === current.day && current.startMinute < previous.endMinute) return null;
    }
    return intervals;
}

function blockPayload(body = {}, timeZone) {
    if (!BLOCK_TYPES.has(body.tipo)) return null;
    const start = zonedLocalToUtc(body.inicio_local, timeZone);
    const end = zonedLocalToUtc(body.fim_local, timeZone);
    if (!start || !end || end <= start || end.getTime() - start.getTime() > 366 * 86400000) return null;
    const reason = typeof body.motivo === 'string' ? body.motivo.trim().replace(/\s+/g, ' ') : '';
    if (reason.length > 240) return null;
    return { type: body.tipo, start, end, reason: reason || null };
}

function appointmentFitsWeekly(intervals, appointment, timeZone) {
    const start = utcToLocal(appointment.inicio_em, timeZone);
    const end = utcToLocal(appointment.fim_em, timeZone);
    if (!start || !end || start.slice(0, 10) !== end.slice(0, 10)) return false;
    const minutes = (value) => Number(value.slice(11, 13)) * 60 + Number(value.slice(14, 16));
    const day = new Date(`${start.slice(0, 10)}T00:00:00Z`).getUTCDay();
    const startMinute = minutes(start); const endMinute = minutes(end);
    return intervals.some((item) => item.day === day && item.type === 'atendimento'
        && startMinute >= item.startMinute && endMinute <= item.endMinute)
        && !intervals.some((item) => item.day === day && item.type === 'descanso'
            && startMinute < item.endMinute && endMinute > item.startMinute);
}

async function audit(connection, req, action, entityType, entityId, metadata = {}) {
    await connection.execute(`
        INSERT INTO auditoria (
            clinica_id, usuario_id, acao, entidade_tipo, entidade_id, metadados
        ) VALUES (?, ?, ?, ?, ?, ?)
    `, [
        req.tenant.clinicId, req.userId, action, entityType, entityId,
        JSON.stringify(metadata)
    ]);
}

async function clinicTimeZone(executor, clinicId) {
    const [rows] = await executor.execute(
        'SELECT timezone FROM clinicas WHERE id = ? AND status = \'ativa\' LIMIT 1',
        [clinicId]
    );
    return rows[0]?.timezone ?? null;
}

async function accessibleProfessional(executor, req, professionalId, lock = false) {
    const [rows] = await executor.execute(`
        SELECT p.id, p.usuario_id, p.nome_exibicao, ip.status_verificacao AS identidade_status
        FROM profissionais p
        JOIN clinica_usuarios cu
          ON cu.clinica_id = p.clinica_id
         AND cu.usuario_id = p.usuario_id
         AND cu.papel = 'profissional'
         AND cu.status = 'ativo'
        JOIN usuarios u ON u.id = p.usuario_id AND u.status = 'ativo'
        LEFT JOIN identidades_profissionais ip ON ip.usuario_id = p.usuario_id
        WHERE p.clinica_id = ? AND p.id = ? AND p.status = 'ativo'
          AND (? <> 'profissional' OR p.usuario_id = ?)
          AND (? = 0 OR EXISTS (
                SELECT 1 FROM consultorios_profissionais cp
                JOIN identidades_profissionais ip ON ip.usuario_id = cp.titular_usuario_id
                  AND ip.status_verificacao = 'verificada'
                WHERE cp.clinica_id = p.clinica_id
                  AND cp.titular_usuario_id = p.usuario_id AND cp.status = 'ativo'
          ))
        ${lock ? 'FOR UPDATE' : ''}
    `, [req.tenant.clinicId, professionalId, req.tenant.role, req.userId,
        req.tenant.isPractice && req.tenant.role === 'profissional' ? 1 : 0]);
    return rows[0] ?? null;
}

async function authorizedAvailabilityOperator(connection, req) {
    const [rows] = await connection.execute(`
        SELECT cu.papel, cu.status AS vinculo_status,
               u.status AS usuario_status, c.status AS clinica_status,
               cp.clinica_id AS consultorio_id,
               CASE WHEN cp.titular_usuario_id = cu.usuario_id
                          AND cp.status = 'ativo'
                          AND ip.status_verificacao = 'verificada'
                    THEN 1 ELSE 0 END AS consultorio_titular,
               COALESCE(cd.gerenciar_disponibilidade, 0) AS gerenciar_disponibilidade
        FROM clinica_usuarios cu
        JOIN usuarios u ON u.id = cu.usuario_id
        JOIN clinicas c ON c.id = cu.clinica_id
        LEFT JOIN consultorios_profissionais cp ON cp.clinica_id = cu.clinica_id
        LEFT JOIN identidades_profissionais ip ON ip.usuario_id = cp.titular_usuario_id
        LEFT JOIN consultorio_delegacoes cd
          ON cd.clinica_id = cu.clinica_id AND cd.clinica_usuario_id = cu.id
        WHERE cu.clinica_id = ? AND cu.usuario_id = ? AND cu.papel = ?
          AND cu.sessao_versao = ?
        FOR UPDATE
    `, [
        req.tenant.clinicId,
        req.userId,
        req.tenant.role,
        req.auth?.membershipVersion
    ]);
    const actor = rows[0];
    if (!actor || actor.vinculo_status !== 'ativo' || actor.usuario_status !== 'ativo'
        || actor.clinica_status !== 'ativa' || actor.papel !== req.tenant.role) return false;
    if (actor.consultorio_id == null) {
        return ['administrador', 'secretaria', 'profissional'].includes(actor.papel);
    }
    if (actor.papel === 'profissional') return Boolean(actor.consultorio_titular);
    return actor.papel === 'secretaria' && Boolean(actor.gerenciar_disponibilidade);
}

exports.context = async (req, res) => {
    const { clinicId, role } = req.tenant;
    try {
        const [[clinic], [professionals], [locations]] = await Promise.all([
            pool.execute('SELECT timezone FROM clinicas WHERE id = ? AND status = \'ativa\' LIMIT 1', [clinicId]),
            pool.execute(`
                SELECT p.id, p.nome_exibicao
                FROM profissionais p
                JOIN clinica_usuarios cu
                  ON cu.clinica_id = p.clinica_id
                 AND cu.usuario_id = p.usuario_id
                 AND cu.papel = 'profissional'
                 AND cu.status = 'ativo'
                JOIN usuarios u ON u.id = p.usuario_id AND u.status = 'ativo'
                WHERE p.clinica_id = ? AND p.status = 'ativo'
                  AND (? <> 'profissional' OR p.usuario_id = ?)
                ORDER BY p.nome_exibicao, p.id
            `, [clinicId, role, req.userId]),
            req.tenant.isPractice ? pool.execute(`
                SELECT id, nome, cidade, uf FROM consultorio_locais
                WHERE clinica_id = ? AND status = 'ativo' ORDER BY nome, id
            `, [clinicId]) : Promise.resolve([[]])
        ]);
        if (!clinic[0]) return res.status(409).json({ error: 'Clínica ativa não disponível.' });
        return res.status(200).json({
            timezone: clinic[0].timezone,
            profissionais: professionals.map((item) => ({
                id: Number(item.id), nome_exibicao: item.nome_exibicao
            })),
            locais: locations.map((item) => ({
                id: Number(item.id), nome: item.nome, cidade: item.cidade, uf: item.uf
            }))
        });
    } catch (error) {
        console.error('Erro ao preparar disponibilidade:', error);
        return res.status(500).json({ error: 'Erro ao carregar profissionais e fuso da clínica.' });
    }
};

exports.getProfessionalAvailability = async (req, res) => {
    const professionalId = positiveId(req.params.professionalId);
    const locationId = req.query?.consultorio_local_id ? positiveId(req.query.consultorio_local_id) : null;
    if (!professionalId) return res.status(400).json({ error: 'Profissional inválido.' });
    if ((req.tenant.isPractice && !locationId)
        || (req.query?.consultorio_local_id && !locationId)
        || (!req.tenant.isPractice && locationId)) {
        return res.status(400).json({ error: 'Selecione um local de atendimento válido.' });
    }
    const { clinicId } = req.tenant;
    try {
        const professional = await accessibleProfessional(pool, req, professionalId);
        if (!professional) {
            return res.status(404).json({ error: 'Profissional não encontrado na clínica ativa.' });
        }
        let location = null;
        if (req.tenant.isPractice) {
            const [locationRows] = await pool.execute(`
                SELECT id, nome FROM consultorio_locais
                WHERE clinica_id = ? AND id = ? AND status = 'ativo' LIMIT 1
            `, [clinicId, locationId]);
            location = locationRows[0] ?? null;
            if (!location) return res.status(404).json({ error: 'Local ativo não encontrado no consultório.' });
        }
        const [[intervals], [blocks], timeZone] = await Promise.all([
            pool.execute(`
                SELECT id, dia_semana, tipo,
                       TIME_FORMAT(inicio_local, '%H:%i') AS inicio,
                       TIME_FORMAT(fim_local, '%H:%i') AS fim
                FROM disponibilidades_profissional
                WHERE clinica_id = ? AND profissional_id = ? AND status = 'ativo'
                  AND consultorio_local_id <=> ?
                ORDER BY dia_semana, inicio_local, fim_local
            `, [clinicId, professionalId, locationId]),
            pool.execute(`
                SELECT id, tipo, inicio_em, fim_em, motivo, status
                FROM bloqueios_profissional
                WHERE clinica_id = ? AND profissional_id = ?
                ORDER BY inicio_em DESC, id DESC
            `, [clinicId, professionalId]),
            clinicTimeZone(pool, clinicId)
        ]);
        if (!timeZone) return res.status(409).json({ error: 'Fuso horário da clínica não disponível.' });
        return res.status(200).json({
            timezone: timeZone,
            local: location ? { id: Number(location.id), nome: location.nome } : null,
            intervalos: intervals.map((item) => ({ ...item, id: Number(item.id) })),
            bloqueios: blocks.map((item) => ({
                ...item,
                id: Number(item.id),
                inicio_local: utcToLocal(item.inicio_em, timeZone),
                fim_local: utcToLocal(item.fim_em, timeZone)
            }))
        });
    } catch (error) {
        console.error('Erro ao consultar disponibilidade:', error);
        return res.status(500).json({ error: 'Erro ao consultar disponibilidade.' });
    }
};

exports.replaceWeeklyAvailability = async (req, res) => {
    const professionalId = positiveId(req.params.professionalId);
    const locationId = req.body?.consultorio_local_id ? positiveId(req.body.consultorio_local_id) : null;
    if (!professionalId) return res.status(400).json({ error: 'Profissional inválido.' });
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const professional = await accessibleProfessional(connection, req, professionalId, true);
        if (!professional) {
            await connection.rollback();
            return res.status(404).json({ error: 'Profissional não encontrado na clínica ativa.' });
        }
        if (!(await authorizedAvailabilityOperator(connection, req))) {
            await connection.rollback();
            return res.status(403).json({
                error: 'A permissão para alterar a disponibilidade não está mais ativa.'
            });
        }
        const intervals = weeklyPayload(req.body);
        if (!intervals) {
            await connection.rollback();
            return res.status(400).json({ error: 'Grade semanal inválida ou com horários sobrepostos.' });
        }
        if ((req.tenant.isPractice && !locationId)
            || (req.body?.consultorio_local_id && !locationId)
            || (!req.tenant.isPractice && locationId)) {
            await connection.rollback();
            return res.status(400).json({ error: 'Selecione um local de atendimento válido.' });
        }
        await acquireProfessionalAgendaMutex(connection, req.tenant.clinicId, professionalId, professional);
        let location = null;
        if (req.tenant.isPractice) {
            const [locations] = await connection.execute(`
                SELECT id, nome FROM consultorio_locais
                WHERE clinica_id = ? AND id = ? AND status = 'ativo' LIMIT 1 FOR UPDATE
            `, [req.tenant.clinicId, locationId]);
            location = locations[0] ?? null;
            if (!location) {
                await connection.rollback();
                return res.status(404).json({ error: 'Local ativo não encontrado no consultório.' });
            }
        }
        // Validar sobreposicao entre locais ativos.
        if (req.tenant.isPractice && locationId
            && intervals.some(item => item.type === 'atendimento')) {
            const [otherIntervals] = await connection.execute(`
                SELECT d.dia_semana,
                       TIME_FORMAT(d.inicio_local, '%H:%i') AS inicio,
                       TIME_FORMAT(d.fim_local, '%H:%i') AS fim
                FROM disponibilidades_profissional d
                LEFT JOIN consultorio_locais l
                  ON l.clinica_id = d.clinica_id
                 AND l.id = d.consultorio_local_id
                WHERE d.clinica_id = ?
                  AND d.profissional_id = ?
                  AND d.status = 'ativo'
                  AND d.tipo = 'atendimento'
                  AND (d.consultorio_local_id IS NULL
                    OR (d.consultorio_local_id <> ? AND l.status = 'ativo'))
                FOR UPDATE
            `, [req.tenant.clinicId, professionalId, locationId]);
            const conflict = intervals.some(interval =>
                interval.type === 'atendimento'
                && otherIntervals.some(other =>
                    interval.day === Number(other.dia_semana)
                    && interval.startMinute < minuteOfDay(other.fim)
                    && interval.endMinute > minuteOfDay(other.inicio)
                )
            );
            if (conflict) {
                await connection.rollback();
                return res.status(409).json({
                    error: 'O horário de atendimento conflita com outra unidade ativa.'
                });
            }
        }

        const timeZone = await clinicTimeZone(connection, req.tenant.clinicId);
        const [appointments] = await connection.execute(`
            SELECT id, inicio_em, fim_em FROM consultas
            WHERE clinica_id = ? AND profissional_id = ?
              AND consultorio_local_id <=> ?
              AND status IN ('agendada', 'confirmada') AND fim_em > UTC_TIMESTAMP(6)
            FOR UPDATE
        `, [req.tenant.clinicId, professionalId, locationId]);
        if (!timeZone || appointments.some((item) => !appointmentFitsWeekly(intervals, item, timeZone))) {
            await connection.rollback();
            return res.status(409).json({
                error: 'A nova grade é incompatível com consultas futuras. Reagende-as antes de alterar.'
            });
        }
        await connection.execute(`
            UPDATE disponibilidades_profissional SET status = 'inativo'
            WHERE clinica_id = ? AND profissional_id = ? AND consultorio_local_id <=> ? AND status = 'ativo'
        `, [req.tenant.clinicId, professionalId, locationId]);
        for (const interval of intervals) {
            await connection.execute(`
                INSERT INTO disponibilidades_profissional (
                    clinica_id, profissional_id, consultorio_local_id, dia_semana, tipo,
                    inicio_local, fim_local, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ativo')
                ON DUPLICATE KEY UPDATE status = 'ativo', atualizado_em = CURRENT_TIMESTAMP(6)
            `, [
                req.tenant.clinicId, professionalId, locationId, interval.day, interval.type,
                interval.start, interval.end
            ]);
        }
        await audit(connection, req, 'disponibilidade_semanal_atualizada', 'profissional', professionalId, {
            total_intervalos: intervals.length, consultorio_local_id: locationId
        });
        await connection.commit();
        return res.status(200).json({ message: 'Disponibilidade semanal atualizada com sucesso.' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        if (error.code === 'ER_LOCK_DEADLOCK' || error.code === 'ER_LOCK_WAIT_TIMEOUT') {
            return res.status(409).json({ error: 'A agenda foi alterada em paralelo. Atualize os dados e tente novamente.' });
        }
        console.error('Erro ao atualizar disponibilidade semanal:', error);
        return res.status(500).json({ error: 'Erro ao atualizar disponibilidade semanal.' });
    } finally {
        connection?.release();
    }
};

exports.createBlock = async (req, res) => {
    const professionalId = positiveId(req.params.professionalId);
    if (!professionalId) return res.status(400).json({ error: 'Profissional inválido.' });
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const professional = await accessibleProfessional(connection, req, professionalId, true);
        if (!professional) {
            await connection.rollback();
            return res.status(404).json({ error: 'Profissional não encontrado na clínica ativa.' });
        }
        if (!(await authorizedAvailabilityOperator(connection, req))) {
            await connection.rollback();
            return res.status(403).json({
                error: 'A permissão para alterar a disponibilidade não está mais ativa.'
            });
        }
        const timeZone = await clinicTimeZone(connection, req.tenant.clinicId);
        const block = blockPayload(req.body, timeZone);
        if (!block) {
            await connection.rollback();
            return res.status(400).json({ error: 'Período, tipo ou horário local inválido para o fuso da clínica.' });
        }
        await acquireProfessionalAgendaMutex(connection, req.tenant.clinicId, professionalId, professional);
        const globalUserId = professional.identidade_status === 'verificada'
            ? Number(professional.usuario_id) : null;
        const overlapSql = globalUserId ? `
            SELECT b.id FROM bloqueios_profissional b
            JOIN profissionais p ON p.clinica_id = b.clinica_id AND p.id = b.profissional_id
            WHERE p.usuario_id = ? AND b.status = 'ativo'
              AND b.inicio_em < ? AND b.fim_em > ? LIMIT 1 FOR UPDATE
        ` : `
            SELECT id FROM bloqueios_profissional
            WHERE clinica_id = ? AND profissional_id = ? AND status = 'ativo'
              AND inicio_em < ? AND fim_em > ?
            LIMIT 1 FOR UPDATE
        `;
        const overlapParams = globalUserId
            ? [globalUserId, mysqlUtc(block.end), mysqlUtc(block.start)]
            : [req.tenant.clinicId, professionalId, mysqlUtc(block.end), mysqlUtc(block.start)];
        const [overlaps] = await connection.execute(overlapSql, overlapParams);
        if (overlaps.length) {
            await connection.rollback();
            return res.status(409).json({ error: 'Já existe um bloqueio sobreposto para este profissional.' });
        }
        const appointmentSql = globalUserId ? `
            SELECT c.id FROM consultas c
            JOIN profissionais p ON p.clinica_id = c.clinica_id AND p.id = c.profissional_id
            WHERE p.usuario_id = ? AND c.status IN ('agendada', 'confirmada')
              AND c.inicio_em < ? AND c.fim_em > ? LIMIT 1 FOR UPDATE
        ` : `
            SELECT id FROM consultas
            WHERE clinica_id = ? AND profissional_id = ?
              AND status IN ('agendada', 'confirmada')
              AND inicio_em < ? AND fim_em > ? LIMIT 1 FOR UPDATE
        `;
        const appointmentParams = globalUserId
            ? [globalUserId, mysqlUtc(block.end), mysqlUtc(block.start)]
            : [req.tenant.clinicId, professionalId, mysqlUtc(block.end), mysqlUtc(block.start)];
        const [appointments] = await connection.execute(appointmentSql, appointmentParams);
        if (appointments.length) {
            await connection.rollback();
            return res.status(409).json({
                error: 'O bloqueio conflita com uma consulta ativa. Reagende-a antes de bloquear.'
            });
        }
        const [result] = await connection.execute(`
            INSERT INTO bloqueios_profissional (
                clinica_id, profissional_id, tipo, inicio_em, fim_em,
                motivo, status, criado_por_usuario_id
            ) VALUES (?, ?, ?, ?, ?, ?, 'ativo', ?)
        `, [
            req.tenant.clinicId, professionalId, block.type,
            mysqlUtc(block.start), mysqlUtc(block.end), block.reason, req.userId
        ]);
        const blockId = Number(result.insertId);
        await audit(connection, req, 'bloqueio_profissional_criado', 'bloqueio_profissional', blockId, {
            profissional_id: professionalId, tipo: block.type
        });
        await connection.commit();
        return res.status(201).json({ id: blockId, message: 'Bloqueio cadastrado com sucesso.' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Erro ao cadastrar bloqueio:', error);
        return res.status(500).json({ error: 'Erro ao cadastrar bloqueio.' });
    } finally {
        connection?.release();
    }
};

exports.cancelBlock = async (req, res) => {
    const professionalId = positiveId(req.params.professionalId);
    const blockId = positiveId(req.params.blockId);
    if (!professionalId || !blockId) return res.status(400).json({ error: 'Profissional ou bloqueio inválido.' });
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const professional = await accessibleProfessional(connection, req, professionalId, true);
        if (!professional) {
            await connection.rollback();
            return res.status(404).json({ error: 'Profissional não encontrado na clínica ativa.' });
        }
        if (!(await authorizedAvailabilityOperator(connection, req))) {
            await connection.rollback();
            return res.status(403).json({
                error: 'A permissão para alterar a disponibilidade não está mais ativa.'
            });
        }
        const [result] = await connection.execute(`
            UPDATE bloqueios_profissional
            SET status = 'cancelado', cancelado_por_usuario_id = ?, cancelado_em = UTC_TIMESTAMP(6)
            WHERE clinica_id = ? AND profissional_id = ? AND id = ? AND status = 'ativo'
        `, [req.userId, req.tenant.clinicId, professionalId, blockId]);
        if (!result.affectedRows) {
            await connection.rollback();
            return res.status(404).json({ error: 'Bloqueio ativo não encontrado na clínica ativa.' });
        }
        await audit(connection, req, 'bloqueio_profissional_cancelado', 'bloqueio_profissional', blockId, {
            profissional_id: professionalId
        });
        await connection.commit();
        return res.status(200).json({ message: 'Bloqueio cancelado com sucesso.' });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Erro ao cancelar bloqueio:', error);
        return res.status(500).json({ error: 'Erro ao cancelar bloqueio.' });
    } finally {
        connection?.release();
    }
};

exports.blockPayload = blockPayload;
exports.weeklyPayload = weeklyPayload;
exports.appointmentFitsWeekly = appointmentFitsWeekly;
exports.authorizedAvailabilityOperator = authorizedAvailabilityOperator;
