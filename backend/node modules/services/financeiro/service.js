const V = require('./validation');
const recoveryCrypto = require('./recovery-crypto');

async function authorize(c, auth) {
    if (!auth || auth.tokenType !== 'clinic' || !Number.isSafeInteger(auth.userId)
        || !Number.isSafeInteger(auth.clinicId) || !Number.isSafeInteger(auth.membershipVersion)
        || !Number.isSafeInteger(auth.authVersion)) V.fail(401, 'SESSAO_INVALIDA');
    // Primeiro a identidade global, como nos escritores de sessão e suspensão.
    const [[user]] = await c.execute('SELECT status, auth_versao FROM usuarios WHERE id=? FOR UPDATE', [auth.userId]);
    if (!user || user.status !== 'ativo' || Number(user.auth_versao) !== auth.authVersion)
        V.fail(401, 'SESSAO_REVOGADA');
    // Estes registros também são bloqueados pelos UPDATEs de suspensão e revogação.
    const [rows] = await c.execute(
        "SELECT cu.id, cu.papel, cu.status AS vinculo, cu.sessao_versao, u.status AS usuario, u.auth_versao, " +
        "cl.status AS clinica, cl.timezone, cp.status AS consultorio, cp.titular_usuario_id, " +
        "ip.status_verificacao, p.status AS profissional " +
        "FROM clinica_usuarios cu JOIN usuarios u ON u.id=cu.usuario_id JOIN clinicas cl ON cl.id=cu.clinica_id " +
        "JOIN consultorios_profissionais cp ON cp.clinica_id=cu.clinica_id " +
        "JOIN identidades_profissionais ip ON ip.usuario_id=cp.titular_usuario_id " +
        "LEFT JOIN profissionais p ON p.clinica_id=cu.clinica_id AND p.usuario_id=cu.usuario_id " +
        "WHERE cu.clinica_id=? AND cu.usuario_id=? FOR UPDATE", [auth.clinicId, auth.userId]);
    const r = rows[0];
    if (!r || r.vinculo !== 'ativo' || r.usuario !== 'ativo' || r.clinica !== 'ativa'
        || Number(r.sessao_versao) !== auth.membershipVersion || Number(r.auth_versao) !== auth.authVersion)
        V.fail(401, 'SESSAO_REVOGADA');
    if (r.papel !== 'profissional' || String(r.titular_usuario_id) !== String(auth.userId)
        || r.consultorio !== 'ativo' || r.profissional !== 'ativo' || r.status_verificacao !== 'verificada')
        V.fail(403, 'TITULAR_VERIFICADO_OBRIGATORIO');
    return { clinic: String(auth.clinicId), actor: String(r.id), user: auth.userId, zone: r.timezone };
}

async function sequence(c, clinic, advance) {
    await c.execute('INSERT INTO financeiro_sequencias (clinica_id,ultimo) VALUES (?,0) ON DUPLICATE KEY UPDATE ultimo=ultimo', [clinic]);
    const [[row]] = await c.execute('SELECT CAST(ultimo AS CHAR) AS n FROM financeiro_sequencias WHERE clinica_id=? FOR UPDATE', [clinic]);
    if (!advance) return row.n;
    await c.execute('UPDATE financeiro_sequencias SET ultimo=ultimo+1 WHERE clinica_id=?', [clinic]);
    return String(BigInt(row.n) + 1n);
}

async function transaction(pool, auth, work) {
    const c = await pool.getConnection();
    try {
        await c.query("SET time_zone = '+00:00'");
        await c.beginTransaction();
        const ctx = await authorize(c, auth);
        const cut = await sequence(c, ctx.clinic, false);
        const result = await work(c, ctx, cut);
        await c.commit();
        return result;
    } catch (error) {
        await c.rollback().catch(() => {});
        if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) V.fail(409, 'CONCORRENCIA_REPETIR_MESMO_ID');
        throw error;
    } finally { c.release(); }
}

async function insert(c, sql, params) {
    await c.execute(sql, params);
    const [[row]] = await c.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
    return row.id;
}

// O cursor composto nunca divide o corte de uma transação. Cada consulta mantém
// no máximo uma página de linhas. A chave primária de eventos sustenta a ordenação.
const EVENT_BATCH = 500;
async function* eventPages(c, clinic, cut, { ids = null, after = ['0', 0], movementsOnly = false, period = null } = {}) {
    if (ids && !ids.length) return;
    let [seq, ordinal] = after;
    for (;;) {
        const filter = ids ? ' AND e.obrigacao_id IN (' + ids.map(() => '?').join(',') + ')' : '';
        const movementFilter = movementsOnly ? " AND e.tipo IN ('baixa','estorno')" : '';
        const periodFilter = period ? ' AND m.data_local BETWEEN ? AND ?' : '';
        const [events] = await c.execute(
            "SELECT e.tipo, CAST(e.obrigacao_id AS CHAR) AS oid, CAST(e.movimento_id AS CHAR) AS mid, " +
            "CAST(e.local_novo_id AS CHAR) AS novo_local, CAST(e.sequencia AS CHAR) AS seq, e.ordinal, " +
            "CAST(o.origem_id AS CHAR) AS origem, CAST(o.anterior_id AS CHAR) AS anterior, o.revisao, " +
            "CAST(o.local_id AS CHAR) AS local_id, o.natureza, CAST(o.valor_centavos AS CHAR) AS valor, " +
            "DATE_FORMAT(o.competencia,'%Y-%m-%d') AS competencia, DATE_FORMAT(o.vencimento,'%Y-%m-%d') AS vencimento, o.descricao, " +
            "m.tipo AS mtipo, m.direcao, CAST(m.valor_centavos AS CHAR) AS mvalor, m.meio, " +
            "DATE_FORMAT(m.efetivado_utc,'%Y-%m-%dT%H:%i:%s.%fZ') AS efetivado_utc, " +
            "DATE_FORMAT(m.data_local,'%Y-%m-%d') AS data_local, m.fuso, CAST(m.original_id AS CHAR) AS original, " +
            "CASE WHEN m.meio='cartao' THEN (SELECT JSON_UNQUOTE(JSON_EXTRACT(a.metadados,'$.modalidade_cartao')) " +
            "FROM auditoria a WHERE a.clinica_id=e.clinica_id AND a.request_id=CONCAT('fin:',COALESCE(orig.operacao_id,m.operacao_id)) LIMIT 1) END AS modalidade_cartao " +
            "FROM financeiro_eventos e LEFT JOIN financeiro_obrigacoes o ON o.clinica_id=e.clinica_id AND o.id=e.obrigacao_id " +
            "LEFT JOIN financeiro_movimentos m ON m.clinica_id=e.clinica_id AND m.id=e.movimento_id " +
            "LEFT JOIN financeiro_movimentos orig ON orig.clinica_id=m.clinica_id AND orig.id=m.original_id " +
            "WHERE e.clinica_id=? AND e.sequencia<=? AND (e.sequencia>? OR (e.sequencia=? AND e.ordinal>?))" +
            filter + movementFilter + periodFilter + " ORDER BY e.sequencia,e.ordinal LIMIT " + EVENT_BATCH,
            [clinic, cut, seq, seq, ordinal, ...(ids || []), ...(period || [])]);
        if (!events.length) return;
        for (const e of events) yield e;
        const last = events[events.length - 1];
        seq = last.seq; ordinal = last.ordinal;
        if (events.length < EVENT_BATCH) return;
    }
}
function movementView(e) {
    return { id: e.mid, obrigacao_id: e.oid, tipo: e.tipo, direcao: e.direcao,
        valor_centavos: e.mvalor, meio: e.meio, efetivado_utc: e.efetivado_utc,
        data_local: e.data_local, fuso: e.fuso, original_id: e.original, sequencia: e.seq,
        modalidade_cartao: e.modalidade_cartao || null };
}
// Apenas as obrigações solicitadas ficam em memória. Para estorno, guarda a baixa
// original e soma seus estornos sucessivos durante a leitura.
async function project(c, clinic, cut, ids, originalId = null) {
    const obligations = new Map();
    let original = null, refunded = 0n;
    for await (const e of eventPages(c, clinic, cut, { ids })) {
        if (e.tipo === 'criada') {
            if (!e.oid || obligations.has(e.oid)) V.fail(500, 'LIVRO_INCONSISTENTE');
            obligations.set(e.oid, { id: e.oid, origem_id: e.origem, anterior_id: e.anterior,
                revisao: e.revisao, local_id: e.local_id, natureza: e.natureza, valor_centavos: e.valor,
                competencia: e.competencia, vencimento: e.vencimento, descricao: e.descricao,
                estado: 'aberta', versao: 1, pago: 0n });
            continue;
        }
        const o = obligations.get(e.oid);
        if (!o) V.fail(500, 'LIVRO_INCONSISTENTE');
        o.versao++;
        if (e.tipo === 'cancelada' || e.tipo === 'substituida') o.estado = e.tipo;
        else if (e.tipo === 'retificada_local') o.local_id = e.novo_local;
        else if (e.tipo === 'baixa' || e.tipo === 'estorno') {
            if (!e.mid || e.mtipo !== e.tipo) V.fail(500, 'LIVRO_INCONSISTENTE');
            const amount = BigInt(e.mvalor);
            o.pago += e.tipo === 'baixa' ? amount : -amount;
            if (o.pago < 0n || o.pago > BigInt(o.valor_centavos)) V.fail(500, 'LIVRO_INCONSISTENTE');
            if (originalId && e.mid === originalId) original = movementView(e);
            if (originalId && e.original === originalId) refunded += amount;
        } else V.fail(500, 'EVENTO_NAO_SUPORTADO');
    }
    return { obligations, original, refunded };
}

function publicObligation(o) {
    const { pago, ...rest } = o;
    const open = BigInt(o.valor_centavos) - pago;
    const active = o.estado === 'aberta';
    return { ...rest, pago_centavos: String(pago), saldo_centavos: active ? String(open) : '0',
        estado: active ? (open === 0n ? 'quitada' : pago > 0n ? 'parcial' : 'aberta') : o.estado };
}
async function checkLocal(c, clinic, value) {
    if (value == null) return null;
    V.id(value);
    const [rows] = await c.execute("SELECT id FROM consultorio_locais WHERE clinica_id=? AND id=? AND status='ativo' FOR UPDATE", [clinic, value]);
    if (!rows[0]) V.fail(404, 'LOCAL_NAO_ENCONTRADO');
    return value;
}
function obligation(state, id, expected, allowCancelled = false) {
    const o = state.obligations.get(V.id(id));
    if (!o) V.fail(404, 'OBRIGACAO_NAO_ENCONTRADA');
    if (o.versao !== V.version(expected)) V.fail(409, 'VERSAO_DIVERGENTE');
    if (o.estado !== 'aberta' && !(allowCancelled && o.estado === 'cancelada')) V.fail(409, 'OBRIGACAO_INATIVA');
    return o;
}
function normalizeCreate(body) {
    V.fields(body, ['natureza','valor_centavos','competencia','vencimento','local_id','consulta_id','descricao']);
    if (!['receber','pagar'].includes(body.natureza)) V.fail(400, 'NATUREZA_INVALIDA');
    if (body.consulta_id != null && body.natureza !== 'receber') V.fail(422, 'CONSULTA_EXIGE_RECEITA');
    return { natureza: body.natureza, valor_centavos: String(V.money(body.valor_centavos)),
        competencia: V.date(body.competencia), vencimento: body.vencimento == null ? null : V.date(body.vencimento),
        local_id: body.local_id == null ? null : V.id(body.local_id),
        consulta_id: body.consulta_id == null ? null : V.id(body.consulta_id), descricao: V.string(body.descricao, 160) };
}
const TYPES = ['criar','baixar','estornar','cancelar','substituir','retificar'];
function normalize(type, body) {
    if (!TYPES.includes(type)) V.fail(400, 'OPERACAO_INVALIDA');
    if (type === 'criar') return normalizeCreate(body);
    const allowed = { baixar: ['id','versao','valor_centavos','meio','efetivado_em','modalidade_cartao'],
        estornar: ['id','versao','valor_centavos','efetivado_em','confirmacao','motivo'],
        cancelar: ['id','versao','motivo'], substituir: ['id','versao','motivo','substituta'],
        retificar: ['id','versao','motivo','local_id'] };
    V.fields(body, allowed[type]);
    const b = { ...body, id: V.id(body.id), versao: V.version(body.versao) };
    if (['cancelar','substituir','retificar','estornar'].includes(type)) b.motivo = V.string(body.motivo, 500);
    if (['baixar','estornar'].includes(type)) {
        b.valor_centavos = String(V.money(body.valor_centavos));
        if (typeof body.efetivado_em !== 'string') V.fail(400, 'EFETIVACAO_INVALIDA');
    }
    if (type === 'baixar' && !['pix','cartao','dinheiro','outro'].includes(body.meio)) V.fail(400, 'MEIO_INVALIDO');
    if (type === 'baixar' && ((body.meio === 'cartao' && !['credito','debito'].includes(body.modalidade_cartao))
        || (body.meio !== 'cartao' && Object.hasOwn(body, 'modalidade_cartao')))) V.fail(400, 'MODALIDADE_INVALIDA');
    if (type === 'estornar' && body.confirmacao !== true) V.fail(422, 'DEVOLUCAO_NAO_CONFIRMADA');
    if (type === 'retificar') {
        if (!Object.hasOwn(body, 'local_id')) V.fail(400, 'LOCAL_INVALIDO');
        b.local_id = body.local_id === null ? null : V.id(body.local_id);
    }
    if (type === 'substituir') {
        V.fields(body.substituta, ['natureza','valor_centavos','competencia','vencimento','local_id','descricao']);
        b.substituta = normalizeCreate(body.substituta);
    }
    return b;
}

async function execute(pool, auth, type, body, proof, key, signingKey, recovery = null) {
    const b = normalize(type, body);
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(key)) V.fail(400, 'CHAVE_INVALIDA');
    return transaction(pool, auth, async (c, ctx, cut) => {
        const token = V.verifyProof(proof, ctx, type, signingKey);
        if (recovery) {
            const prep = await recoveryRow(c, ctx, auth, token.id, signingKey);
            if (!prep || prep.closed) V.fail(409, 'OPERACAO_ENCERRADA');
            if(prep.payload.type!==type || V.hash(normalize(type,prep.payload.body))!==V.hash(b))
                V.fail(409,'IDEMPOTENCIA_DIVERGENTE');
            if (prep.otherSession && !recovery.reauthorize) V.fail(409, 'REAUTORIZACAO_NECESSARIA');
        }
        const digest = V.hash({ type, body: b });
        const [[existing]] = await c.execute('SELECT tipo,hash_canonico,ator_vinculo_id FROM financeiro_operacoes WHERE clinica_id=? AND id=?', [ctx.clinic, token.id]);
        if (existing) {
            if (existing.tipo !== type || existing.hash_canonico !== digest || String(existing.ator_vinculo_id) !== ctx.actor)
                V.fail(409, 'IDEMPOTENCIA_DIVERGENTE');
            return operationResult(c, ctx.clinic, token.id, true);
        }
        if (Date.now() >= token.exp) V.fail(409, 'COMPROVANTE_EXPIRADO');
        // O bloqueio do titular/consultório já está adquirido nesta transação.
        await ensureRecoveryClear(c,ctx,signingKey,recovery ? token.id : null);
        const [[oldKey]] = await c.execute('SELECT operacao_id, expira_em>UTC_TIMESTAMP(6) AS vigente FROM financeiro_idempotencia WHERE clinica_id=? AND chave=?', [ctx.clinic, key]);
        if (oldKey && Number(oldKey.vigente)) V.fail(409, 'CHAVE_EM_USO');
        const now = new Date(), today = V.localDay(now, ctx.zone);
        let state = null;
        if (type !== 'criar') {
            let oid = b.id;
            if (type === 'estornar') {
                const [[movement]] = await c.execute(
                    "SELECT CAST(obrigacao_id AS CHAR) AS oid FROM financeiro_movimentos WHERE clinica_id=? AND id=? AND tipo='baixa'",
                    [ctx.clinic, b.id]);
                if (!movement) V.fail(404, 'BAIXA_NAO_ENCONTRADA');
                oid = movement.oid;
            }
            state = await project(c, ctx.clinic, cut, [oid], type === 'estornar' ? b.id : null);
        }
        const seq = await sequence(c, ctx.clinic, true);
        await c.execute('INSERT INTO financeiro_operacoes (clinica_id,id,tipo,hash_canonico,ator_vinculo_id) VALUES (?,?,?,?,?)',
            [ctx.clinic, token.id, type, digest, ctx.actor]);
        await c.execute('INSERT INTO financeiro_idempotencia (clinica_id,chave,operacao_id,expira_em) VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 5 MINUTE)) ON DUPLICATE KEY UPDATE operacao_id=VALUES(operacao_id),expira_em=VALUES(expira_em)',
            [ctx.clinic, key, token.id]);
        let ordinal = 0;
        async function event(kind, oid, mid = null, previous = null, next = null, reason = null) {
            await c.execute('INSERT INTO financeiro_eventos (clinica_id,sequencia,ordinal,tipo,obrigacao_id,movimento_id,local_anterior_id,local_novo_id,motivo,operacao_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
                [ctx.clinic, seq, ++ordinal, kind, oid, mid, previous, next, reason, token.id]);
        }
        async function create(data, origin = null, previous = null, revision = 1) {
            if (data.competencia < today) V.fail(422, 'RETROATIVIDADE_BLOQUEADA');
            await checkLocal(c, ctx.clinic, data.local_id);
            if (!origin) {
                if (data.consulta_id) {
                    const [q] = await c.execute('SELECT id FROM consultas WHERE clinica_id=? AND id=? FOR UPDATE', [ctx.clinic, data.consulta_id]);
                    if (!q[0]) V.fail(404, 'CONSULTA_NAO_ENCONTRADA');
                    const [used] = await c.execute('SELECT id FROM financeiro_origens WHERE clinica_id=? AND consulta_id=?', [ctx.clinic, data.consulta_id]);
                    if (used[0]) V.fail(409, 'CONSULTA_JA_VINCULADA');
                }
                origin = await insert(c, 'INSERT INTO financeiro_origens (clinica_id,consulta_id,operacao_id) VALUES (?,?,?)', [ctx.clinic, data.consulta_id, token.id]);
            }
            const oid = await insert(c, 'INSERT INTO financeiro_obrigacoes (clinica_id,origem_id,revisao,anterior_id,local_id,natureza,valor_centavos,competencia,vencimento,descricao,operacao_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                [ctx.clinic, origin, revision, previous, data.local_id, data.natureza, data.valor_centavos, data.competencia, data.vencimento, data.descricao, token.id]);
            await event('criada', oid);
            return oid;
        }
        if (type === 'criar') await create(b);
        else if (type === 'baixar' || type === 'estornar') {
            let o, original = null, medium, direction;
            if (type === 'baixar') {
                o = obligation(state, b.id, b.versao);
                if (BigInt(b.valor_centavos) > BigInt(o.valor_centavos) - o.pago) V.fail(409, 'SALDO_INSUFICIENTE');
                medium = b.meio;
                direction = o.natureza === 'receber' ? 'entrada' : 'saida';
            } else {
                const m = state.original;
                if (!m || m.tipo !== 'baixa') V.fail(404, 'BAIXA_NAO_ENCONTRADA');
                o = obligation(state, m.obrigacao_id, b.versao);
                if (BigInt(b.valor_centavos) > BigInt(m.valor_centavos) - state.refunded) V.fail(409, 'ESTORNO_EXCEDE_BAIXA');
                original = m.id; medium = m.meio; direction = m.direcao === 'entrada' ? 'saida' : 'entrada';
            }
            const eff = V.effective(b.efetivado_em, ctx.zone, now);
            const mid = await insert(c, 'INSERT INTO financeiro_movimentos (clinica_id,obrigacao_id,tipo,direcao,valor_centavos,meio,efetivado_utc,data_local,fuso,original_id,operacao_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                [ctx.clinic, o.id, type === 'baixar' ? 'baixa' : 'estorno', direction, b.valor_centavos, medium, eff.utc, eff.day, ctx.zone, original, token.id]);
            await event(type === 'baixar' ? 'baixa' : 'estorno', o.id, mid, null, null, b.motivo ?? null);
        } else {
            const o = obligation(state, b.id, b.versao, type === 'substituir');
            if (type === 'retificar') {
                await checkLocal(c, ctx.clinic, b.local_id);
                if (o.local_id === b.local_id) V.fail(409, 'LOCAL_INALTERADO');
                await event('retificada_local', o.id, null, o.local_id, b.local_id, b.motivo);
            } else {
                if (o.pago !== 0n) V.fail(409, 'SALDO_LIQUIDO_NAO_ZERO');
                if (type === 'cancelar') await event('cancelada', o.id, null, null, null, b.motivo);
                else {
                    if (b.substituta.natureza !== o.natureza) V.fail(422, 'NATUREZA_IMUTAVEL');
                    await event('substituida', o.id, null, null, null, b.motivo);
                    await create(b.substituta, o.origem_id, o.id, o.revisao + 1);
                }
            }
        }
        await c.execute("INSERT INTO auditoria (clinica_id,usuario_id,acao,entidade_tipo,request_id,metadados) VALUES (?,?,'financeiro_operacao','financeiro',?,?)",
            [ctx.clinic, ctx.user, 'fin:' + token.id, JSON.stringify({ operacao_id: token.id, tipo: type, sequencia: seq, ...(type === 'baixar' && b.modalidade_cartao ? { modalidade_cartao: b.modalidade_cartao } : {}) })]);
        return operationResult(c, ctx.clinic, token.id, false);
    });
}
async function operationResult(c, clinic, operation, replay) {
    const [rows] = await c.execute('SELECT CAST(sequencia AS CHAR) AS sequencia,tipo,CAST(obrigacao_id AS CHAR) AS obrigacao_id,CAST(movimento_id AS CHAR) AS movimento_id FROM financeiro_eventos WHERE clinica_id=? AND operacao_id=? ORDER BY ordinal', [clinic, operation]);
    return { id: operation, repetida: replay, eventos: rows };
}

async function prepare(pool, auth, type, key) {
    if (!TYPES.includes(type)) V.fail(400, 'OPERACAO_INVALIDA');
    return transaction(pool, auth, (c, ctx) => V.prepareProof(ctx, type, key));
}
function resolveCut(requested, current) {
    const cut = requested ?? current;
    if (typeof cut !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(cut) || BigInt(cut) > BigInt(current))
        V.fail(400, 'CORTE_INVALIDO');
    return cut;
}
async function read(pool, auth, options = {}) {
    return transaction(pool, auth, async (c, ctx, current) => {
        const cut = resolveCut(options.cut, current);
        const id = V.id(options.id);
        const state = await project(c, ctx.clinic, cut, [id]);
        const o = state.obligations.get(id);
        if (!o) V.fail(404, 'OBRIGACAO_NAO_ENCONTRADA');
        return { corte: cut, obrigacao: publicObligation(o) };
    });
}
// A paginação usa IDs imutáveis. O corte retornado deve acompanhar as páginas.
async function listObligations(pool, auth, options) {
    return transaction(pool, auth, async (c, ctx, current) => {
        const cut = resolveCut(options.cut, current);
        const limit = options.limit;
        let after = options.after || '0';
        const result = [];
        for (;;) {
            const [rows] = await c.execute(
                "SELECT CAST(o.id AS CHAR) AS id FROM financeiro_obrigacoes o WHERE o.clinica_id=? AND o.id>? " +
                "AND EXISTS (SELECT 1 FROM financeiro_eventos e WHERE e.clinica_id=o.clinica_id " +
                "AND e.obrigacao_id=o.id AND e.tipo='criada' AND e.sequencia<=?) ORDER BY o.id LIMIT 200",
                [ctx.clinic, after, cut]);
            if (!rows.length) break;
            const state = await project(c, ctx.clinic, cut, rows.map(r => r.id));
            for (const row of rows) {
                const o = state.obligations.get(row.id);
                if (!o) V.fail(500, 'LIVRO_INCONSISTENTE');
                const view = publicObligation(o);
                if ((!options.natureza || view.natureza === options.natureza)
                    && (!options.estado || view.estado === options.estado)) result.push(view);
                if (result.length > limit) return { corte: cut, fuso: ctx.zone,
                    obrigacoes: result.slice(0, limit), proximo_apos: result[limit - 1].id };
            }
            after = rows[rows.length - 1].id;
            if (rows.length < 200) break;
        }
        return { corte: cut, fuso: ctx.zone, obrigacoes: result, proximo_apos: null };
    });
}
async function ledger(pool, auth, options = {}) {
    return transaction(pool, auth, async (c, ctx, current) => {
        const cut = resolveCut(options.cut, current);
        let entries = 0n, exits = 0n;
        const movements = [];
        const after = options.after || ['0', 0];
        for await (const e of eventPages(c, ctx.clinic, cut, { after, movementsOnly: true, period: options.period || null })) {
            if (!e.mid || e.mtipo !== e.tipo || !e.mvalor) V.fail(500, 'LIVRO_INCONSISTENTE');
            if (options.cash) {
                if (e.direcao === 'entrada') entries += BigInt(e.mvalor);
                else if (e.direcao === 'saida') exits += BigInt(e.mvalor);
                else V.fail(500, 'LIVRO_INCONSISTENTE');
            } else {
                if (movements.length === options.limit) {
                    const last = movements[movements.length - 1];
                    return { corte: cut, movimentos: movements.map(x => x.view), proximo_apos: last.cursor };
                }
                movements.push({ view: movementView(e), cursor: e.seq + ':' + e.ordinal });
            }
        }
        if (options.cash) return { corte: cut, fuso: ctx.zone, caixa: {
            entradas_centavos: String(entries), saidas_centavos: String(exits), saldo_centavos: String(entries - exits) } };
        return { corte: cut, movimentos: movements.map(x => x.view), proximo_apos: null };
    });
}

async function operation(pool, auth, operationId) {
    return transaction(pool, auth, async (c, ctx) => {
        if (typeof operationId !== 'string' || !/^[0-9a-f-]{36}$/.test(operationId)) V.fail(400, 'ID_INVALIDO');
        const [rows] = await c.execute('SELECT id FROM financeiro_operacoes WHERE clinica_id=? AND id=? AND ator_vinculo_id=?', [ctx.clinic, operationId, ctx.actor]);
        if (!rows[0]) V.fail(404, 'OPERACAO_NAO_ENCONTRADA');
        return operationResult(c, ctx.clinic, operationId, true);
    });
}
// Consultas auxiliares mínimas, sempre limitadas ao titular e ao consultório.
async function workspace(pool, auth, options = {}) {
    return transaction(pool, auth, async (c, ctx, cut) => {
        if (options.kind === 'capacidade') return { autorizado: true, fuso: ctx.zone, ambiente: 'sintetico', corte: cut };
        if (options.kind === 'locais') {
            const [rows] = await c.execute("SELECT CAST(id AS CHAR) id,nome FROM consultorio_locais WHERE clinica_id=? AND status='ativo' ORDER BY id", [ctx.clinic]);
            return { locais: rows };
        }
        if (options.kind === 'consultas') {
            const after = options.after || '0';
            const [rows] = await c.execute(
                "SELECT CAST(c.id AS CHAR) id,DATE_FORMAT(c.inicio_em,'%Y-%m-%d %H:%i') inicio_utc " +
                "FROM consultas c JOIN profissionais p ON p.clinica_id=c.clinica_id AND p.id=c.profissional_id " +
                "WHERE c.clinica_id=? AND p.usuario_id=? AND c.id>? ORDER BY c.id LIMIT 101",
                [ctx.clinic,ctx.user,after]);
            return { consultas: rows.slice(0,100), proximo_apos: rows.length > 100 ? rows[99].id : null };
        }
        V.fail(400, 'CONSULTA_INVALIDA');
    });
}
async function summary(pool, auth, { inicio, fim, cut }) {
    V.date(inicio); V.date(fim);
    if (fim < inicio) V.fail(400, 'PERIODO_INVALIDO');
    return transaction(pool, auth, async (c, ctx, current) => {
        const corte = resolveCut(cut, current), today = V.localDay(new Date(), ctx.zone);
        const totals = { receitas_previstas: 0n, despesas_previstas: 0n, a_receber: 0n, a_pagar: 0n, vencidas: 0n,
            receitas_recebidas: 0n, despesas_pagas: 0n, entradas: 0n, saidas: 0n };
        let after = '0';
        for (;;) {
            const [rows] = await c.execute(
                "SELECT CAST(id AS CHAR) id FROM financeiro_obrigacoes o WHERE o.clinica_id=? AND o.id>? AND o.competencia BETWEEN ? AND ? ORDER BY o.id LIMIT 200",
                [ctx.clinic,after,inicio,fim]);
            if (!rows.length) break;
            const state = await project(c, ctx.clinic, corte, rows.map(r => r.id));
            for (const r of rows) {
                const o = state.obligations.get(r.id);
                if (!o || o.estado !== 'aberta') continue;
                const amount = BigInt(o.valor_centavos), open = amount - o.pago;
                totals[o.natureza === 'receber' ? 'receitas_previstas' : 'despesas_previstas'] += amount;
                totals[o.natureza === 'receber' ? 'a_receber' : 'a_pagar'] += open;
                if (o.vencimento && o.vencimento < today) totals.vencidas += open;
            }
            after = rows[rows.length-1].id;
            if (rows.length < 200) break;
        }
        const meios = {};
        let cash = 0n;
        for await (const e of eventPages(c, ctx.clinic, corte, { movementsOnly: true })) {
            const amount = BigInt(e.mvalor);
            cash += e.direcao === 'entrada' ? amount : -amount;
            if (e.data_local < inicio || e.data_local > fim) continue;
            if (e.direcao === 'entrada') totals.entradas += amount;
            else totals.saidas += amount;
            if (e.natureza === 'receber') totals.receitas_recebidas += e.tipo === 'baixa' ? amount : -amount;
            else totals.despesas_pagas += e.tipo === 'baixa' ? amount : -amount;
            const method = e.modalidade_cartao ? 'cartao_' + e.modalidade_cartao : e.meio;
            if (e.natureza === 'receber') meios[method] = (meios[method] || 0n) + (e.tipo === 'baixa' ? amount : -amount);
        }
        const strings = obj => Object.fromEntries(Object.entries(obj).map(([k,v]) => [k,String(v)]));
        return { corte, fuso: ctx.zone, competencia_e_caixa: strings(totals),
            saldo_periodo: String(totals.entradas - totals.saidas), saldo_caixa: String(cash), receitas_por_meio: strings(meios) };
    });
}
async function history(pool, auth, { id, cut, after = ['0',0], limit = 100 }) {
    return transaction(pool, auth, async (c, ctx, current) => {
        const corte = resolveCut(cut, current), oid = V.id(id);
        const rows = [];
        for await (const e of eventPages(c, ctx.clinic, corte, { ids: [oid], after })) {
            if (rows.length === limit) return { corte, eventos: rows, proximo_apos: rows.at(-1).cursor };
            rows.push({ tipo: e.tipo, sequencia: e.seq, ordinal: e.ordinal, cursor: e.seq + ':' + e.ordinal,
                movimento: e.mid ? movementView(e) : null });
        }
        if (!rows.length && !(await project(c, ctx.clinic, corte, [oid])).obligations.has(oid)) V.fail(404, 'OBRIGACAO_NAO_ENCONTRADA');
        return { corte, eventos: rows, proximo_apos: null };
    });
}
// A intenção cifrada permanece na auditoria do consultório. O navegador recebe somente o ID.
function recoveryScope(ctx, id) { return [ctx.clinic, ctx.actor, id]; }
function requireRecoverySession(auth) {
    if (typeof auth?.sessionId !== 'string' || !/^[a-f0-9]{64}$/.test(auth.sessionId))
        V.fail(401, 'NOVA_SESSAO_NECESSARIA');
}
async function recoveryRow(c, ctx, auth, id, secret) {
    requireRecoverySession(auth);
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))
        V.fail(400, 'ID_INVALIDO');
    const [[row]] = await c.execute(
        "SELECT metadados FROM auditoria WHERE clinica_id=? AND usuario_id=? AND request_id=? AND acao='financeiro_preparada'",
        [ctx.clinic,ctx.user,'fin-prep:'+id]);
    if (!row) return null;
    const meta = typeof row.metadados === 'string' ? JSON.parse(row.metadados) : row.metadados;
    const payload = recoveryCrypto.open(meta.cifrado, secret, recoveryScope(ctx,id));
    const [[closed]] = await c.execute("SELECT id FROM auditoria WHERE clinica_id=? AND request_id=?", [ctx.clinic,'fin-close:'+id]);
    const [[done]] = await c.execute('SELECT id FROM financeiro_operacoes WHERE clinica_id=? AND id=? AND ator_vinculo_id=?', [ctx.clinic,id,ctx.actor]);
    return { payload, closed: Boolean(closed), done: Boolean(done), otherSession: payload.session !== auth.sessionId };
}
async function markClosed(c,ctx,id,reason) {
    await c.execute(
        "INSERT INTO auditoria (clinica_id,usuario_id,acao,entidade_tipo,request_id,metadados) VALUES (?,?,'financeiro_encerrada','financeiro',?,JSON_OBJECT('id',?,'motivo',?))",
        [ctx.clinic,ctx.user,'fin-close:'+id,id,reason]);
}
async function ensureRecoveryClear(c,ctx,secret,except=null) {
    let after='0';
    for (;;) {
        const [rows]=await c.execute(
            "SELECT CAST(a.id AS CHAR) id,a.request_id FROM auditoria a WHERE a.clinica_id=? AND a.usuario_id=? " +
            "AND a.acao='financeiro_preparada' AND a.id>? " +
            "AND NOT EXISTS (SELECT 1 FROM auditoria k WHERE k.clinica_id=a.clinica_id AND k.request_id=CONCAT('fin-ack:',SUBSTRING(a.request_id,10))) " +
            "AND NOT EXISTS (SELECT 1 FROM auditoria x WHERE x.clinica_id=a.clinica_id AND x.request_id=CONCAT('fin-close:',SUBSTRING(a.request_id,10))) ORDER BY a.id LIMIT 100",
            [ctx.clinic,ctx.user,after]);
        for(const entry of rows) {
            const id=entry.request_id.slice(9);
            if(id===except)continue;
            const row=await recoveryRow(c,ctx,{sessionId:'0'.repeat(64)},id,secret);
            if(!row || row.closed)continue;
            if(!row.done && Date.now()>=Date.parse(row.payload.proof.expira_em)) {
                await markClosed(c,ctx,id,'expirada');
                continue;
            }
            V.fail(409,'RECUPERACAO_PENDENTE');
        }
        if(rows.length<100)return;
        after=rows[rows.length-1].id;
    }
}
async function prepareDurable(pool, auth, type, body, secret, id, suppliedProof=null) {
    requireRecoverySession(auth);
    normalize(type, body);
    return transaction(pool, auth, async (c, ctx) => {
        const supplied=suppliedProof?V.verifyProof(suppliedProof,ctx,type,secret):null;
        if(supplied && supplied.id!==id)V.fail(403,'COMPROVANTE_INVALIDO');
        const existing = await recoveryRow(c,ctx,auth,id,secret);
        if (existing) {
            if (existing.otherSession || existing.payload.type !== type || V.hash(existing.payload.body) !== V.hash(body))
                V.fail(409,'IDEMPOTENCIA_DIVERGENTE');
            return { id, tipo:type, expira_em:existing.payload.proof.expira_em, estado:existing.done?'confirmada':existing.closed?'encerrada':'pendente' };
        }
        await ensureRecoveryClear(c,ctx,secret);
        if(supplied && Date.now()>=supplied.exp)V.fail(409,'COMPROVANTE_EXPIRADO');
        const proof = supplied ? {id,comprovante:suppliedProof,expira_em:new Date(supplied.exp).toISOString()} :
            V.prepareProof(ctx,type,secret,Date.now(),id);
        const cifrado = recoveryCrypto.seal({ type, body, proof, session: auth.sessionId },secret,recoveryScope(ctx,proof.id));
        await c.execute("INSERT INTO auditoria (clinica_id,usuario_id,acao,entidade_tipo,request_id,metadados) VALUES (?,?,'financeiro_preparada','financeiro',?,?)",
            [ctx.clinic,ctx.user,'fin-prep:'+proof.id,JSON.stringify({ cifrado, tipo:type, expira_em:proof.expira_em })]);
        return { id:proof.id, tipo:type, expira_em:proof.expira_em, estado:'pendente' };
    });
}
// Os contratos anteriores também registram a tentativa antes de movimentar.
// A resposta inclui o id para reconhecimento explícito pelo cliente.
async function executeWithRecovery(pool,auth,type,body,proof,key,secret) {
    const token=await transaction(pool,auth,(c,ctx)=>V.verifyProof(proof,ctx,type,secret));
    if(typeof key!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(key))V.fail(400,'CHAVE_INVALIDA');
    await prepareDurable(pool,auth,type,body,secret,token.id,proof);
    try {
        return await execute(pool,auth,type,body,proof,key,secret,{reauthorize:false});
    } catch(error) {
        if(error instanceof V.FinanceError && [400,404,409,422].includes(error.status)
            && !['RECUPERACAO_PENDENTE','CONCORRENCIA_REPETIR_MESMO_ID'].includes(error.code)) {
            // Uma rejeição definitiva pode ser encerrada. Um commit concorrente é preservado.
            await closeRecovery(pool,auth,token.id,secret);
        }
        throw error;
    }
}
async function recoveryStatus(pool, auth, id, secret) {
    return transaction(pool, auth, async (c, ctx) => {
        const row = await recoveryRow(c,ctx,auth,id,secret);
        if (!row) V.fail(404, 'OPERACAO_NAO_ENCONTRADA');
        const resumo = normalize(row.payload.type,row.payload.body);
        const resultado=row.done?await operationResult(c,ctx.clinic,id,true):null;
        const [[ack]]=await c.execute("SELECT id FROM auditoria WHERE clinica_id=? AND request_id=?",[ctx.clinic,'fin-ack:'+id]);
        return { id, tipo:row.payload.type, expira_em:row.payload.proof.expira_em, outra_sessao:row.otherSession, resumo,
            resultado, reconhecida:Boolean(ack), estado:row.done?'confirmada':row.closed?'encerrada':Date.now()>=Date.parse(row.payload.proof.expira_em)?'expirada':'pendente' };
    });
}
async function recoveryList(pool, auth, secret, after = '0') {
    requireRecoverySession(auth);
    return transaction(pool, auth, async (c, ctx) => {
        const [rows] = await c.execute(
            "SELECT CAST(a.id AS CHAR) id,a.request_id FROM auditoria a WHERE a.clinica_id=? AND a.usuario_id=? " +
            "AND a.acao='financeiro_preparada' AND a.id>? " +
            "AND NOT EXISTS (SELECT 1 FROM auditoria k WHERE k.clinica_id=a.clinica_id AND k.request_id=CONCAT('fin-ack:',SUBSTRING(a.request_id,10))) " +
            "AND NOT EXISTS (SELECT 1 FROM auditoria x WHERE x.clinica_id=a.clinica_id AND x.request_id=CONCAT('fin-close:',SUBSTRING(a.request_id,10))) ORDER BY a.id LIMIT 101",
            [ctx.clinic,ctx.user,after]);
        const items = [];
        for (const r of rows.slice(0,100)) {
            const id = r.request_id.slice(9), row = await recoveryRow(c,ctx,auth,id,secret);
            if (row && !row.done && Date.now()>=Date.parse(row.payload.proof.expira_em)) {
                await markClosed(c,ctx,id,'expirada');
                continue;
            }
            if (row) items.push({ id, tipo:row.payload.type, expira_em:row.payload.proof.expira_em,
                outra_sessao:row.otherSession, estado:row.done?'confirmada':'pendente' });
        }
        return { operacoes:items, proximo_apos:rows.length>100?rows[99].id:null };
    });
}
async function resume(pool, auth, id, secret, reauthorize = false) {
    const row = await transaction(pool, auth, (c,ctx)=>recoveryRow(c,ctx,auth,id,secret));
    if (!row) V.fail(404, 'OPERACAO_NAO_ENCONTRADA');
    if (row.otherSession && !reauthorize) V.fail(409, 'REAUTORIZACAO_NECESSARIA');
    return execute(pool,auth,row.payload.type,row.payload.body,row.payload.proof.comprovante,id,secret,{ reauthorize });
}
async function closeRecovery(pool, auth, id, secret) {
    return transaction(pool, auth, async (c,ctx)=>{
        const row = await recoveryRow(c,ctx,auth,id,secret);
        if (!row) V.fail(404,'OPERACAO_NAO_ENCONTRADA');
        if (row.done) return { estado:'confirmada', id };
        if (!row.closed) await markClosed(c,ctx,id,'solicitada');
        return { estado:'encerrada', id };
    });
}
async function acknowledge(pool, auth, id, secret) {
    return transaction(pool, auth, async (c,ctx)=>{
        const row=await recoveryRow(c,ctx,auth,id,secret);
        if(!row) V.fail(404,'OPERACAO_NAO_ENCONTRADA');
        if(!row.done) V.fail(409,'OPERACAO_NAO_CONFIRMADA');
        const [[ack]]=await c.execute("SELECT id FROM auditoria WHERE clinica_id=? AND request_id=?",[ctx.clinic,'fin-ack:'+id]);
        if(!ack) await c.execute("INSERT INTO auditoria (clinica_id,usuario_id,acao,entidade_tipo,request_id,metadados) VALUES (?,?,'financeiro_reconhecida','financeiro',?,JSON_OBJECT('id',?))",[ctx.clinic,ctx.user,'fin-ack:'+id,id]);
        return {estado:'confirmada',id};
    });
}
module.exports = { executeWithRecovery, acknowledge, prepare, execute, read, listObligations, ledger, operation, workspace, summary, history,
    prepareDurable, recoveryStatus, recoveryList, resume, closeRecovery, TYPES, eventPages };
