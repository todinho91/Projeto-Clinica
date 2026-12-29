const { createHash, createHmac, randomUUID, timingSafeEqual } = require('node:crypto');

class FinanceError extends Error {
    constructor(status, code) { super(code); this.status = status; this.code = code; }
}
function fail(status, code) { throw new FinanceError(status, code); }
function id(value) {
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)) fail(400, 'ID_INVALIDO');
    return value;
}
function money(value) {
    if (typeof value !== 'string' || !/^[1-9]\d{0,7}$/.test(value) || BigInt(value) > 10000000n)
        fail(400, 'VALOR_INVALIDO');
    return BigInt(value);
}
function date(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(400, 'DATA_INVALIDA');
    const d = new Date(value + 'T00:00:00Z');
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== value || value < '1000-01-01')
        fail(400, 'DATA_INVALIDA');
    return value;
}
function string(value, max) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\x00-\x1f]/.test(value))
        fail(400, 'TEXTO_INVALIDO');
    return value.trim();
}
function fields(body, allowed) {
    if (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).some(k => !allowed.includes(k))) fail(400, 'CAMPOS_INVALIDOS');
}
function version(value) {
    if (!Number.isSafeInteger(value) || value < 1) fail(400, 'VERSAO_INVALIDA');
    return value;
}
function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
        .map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
    return JSON.stringify(value);
}
function hash(value) { return createHash('sha256').update(canonical(value)).digest('hex'); }
function signingKey(key) {
    if (typeof key !== 'string' || Buffer.byteLength(key) < 32) fail(503, 'ASSINATURA_INDISPONIVEL');
    return key;
}
function mac(payload, key) { return createHmac('sha256', signingKey(key)).update(payload).digest(); }
function prepareProof(context, type, key, now = Date.now(), operation = randomUUID()) {
    if (typeof operation !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(operation))
        fail(400, 'ID_INVALIDO');
    const payload = Buffer.from(JSON.stringify({
        v: 1, id: operation, clinic: String(context.clinic), actor: String(context.actor),
        type, exp: now + 300000
    })).toString('base64url');
    return { id: operation, comprovante: payload + '.' + mac(payload, key).toString('base64url'),
        expira_em: new Date(now + 300000).toISOString() };
}
function verifyProof(proof, context, type, key) {
    if (typeof proof !== 'string' || proof.length > 1024) fail(400, 'COMPROVANTE_INVALIDO');
    const parts = proof.split('.');
    if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1]))
        fail(400, 'COMPROVANTE_INVALIDO');
    const expected = mac(parts[0], key), received = Buffer.from(parts[1], 'base64url');
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) fail(403, 'COMPROVANTE_INVALIDO');
    let p;
    try { p = JSON.parse(Buffer.from(parts[0], 'base64url').toString()); }
    catch { fail(400, 'COMPROVANTE_INVALIDO'); }
    if (p.v !== 1 || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(p.id)
        || p.clinic !== String(context.clinic) || p.actor !== String(context.actor)
        || p.type !== type || !Number.isSafeInteger(p.exp)) fail(403, 'COMPROVANTE_INVALIDO');
    return p;
}
function localDay(now, zone) {
    try {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric',
            month: '2-digit', day: '2-digit' }).formatToParts(now);
        const get = k => parts.find(p => p.type === k).value;
        return get('year') + '-' + get('month') + '-' + get('day');
    } catch { fail(422, 'FUSO_INVALIDO'); }
}
function effective(value, zone, now) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?(?:Z|[+-]\d\d:\d\d)$/.test(value))
        fail(400, 'EFETIVACAO_INVALIDA');
    const d = new Date(value);
    if (!Number.isFinite(d.getTime()) || d > now) fail(422, 'EFETIVACAO_INVALIDA');
    date(value.slice(0, 10));
    // A data civil declarada deve corresponder ao fuso do consultório.
    let actual;
    try {
        const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit',
            day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
        actual = fmt.format(d).replace(' ', 'T');
    } catch { fail(422, 'FUSO_INVALIDO'); }
    if (actual !== value.slice(0, 19) || localDay(d, zone) !== localDay(now, zone))
        fail(422, 'RETROATIVIDADE_BLOQUEADA');
    return { utc: d.toISOString().slice(0, 23).replace('T', ' '), day: localDay(d, zone) };
}
module.exports = { FinanceError, fail, id, money, date, string, fields, version, hash,
    prepareProof, verifyProof, localDay, effective };
