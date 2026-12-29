const { randomBytes, createCipheriv, createDecipheriv, hkdfSync } = require('node:crypto');
const V = require('./validation');

function keyFor(secret) {
    if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) V.fail(503, 'ASSINATURA_INDISPONIVEL');
    return Buffer.from(hkdfSync('sha256', Buffer.from(secret), Buffer.alloc(0), Buffer.from('vitalis/financeiro/recuperacao/v1'), 32));
}
function seal(value, secret, scope) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', keyFor(secret), iv);
    cipher.setAAD(Buffer.from(JSON.stringify(scope)));
    const bytes = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), bytes].map(b => b.toString('base64url')).join('.');
}
function open(value, secret, scope) {
    try {
        const [iv, tag, bytes] = value.split('.').map(s => Buffer.from(s, 'base64url'));
        const decipher = createDecipheriv('aes-256-gcm', keyFor(secret), iv);
        decipher.setAAD(Buffer.from(JSON.stringify(scope)));
        decipher.setAuthTag(tag);
        return JSON.parse(Buffer.concat([decipher.update(bytes), decipher.final()]).toString('utf8'));
    } catch { V.fail(503, 'RECUPERACAO_INDISPONIVEL'); }
}
module.exports = { seal, open };
