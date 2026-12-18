const jwt = require('jsonwebtoken');
const { jwtSecret } = require('../config/environment');
const pool = require('../config/database');
const { validIdentitySession } = require('../support/session-version');
module.exports = async (req, res, next) => {
    const header = req.headers.authorization;
    if (!header) return next();
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match) return res.status(401).json({ error: 'Token mal formatado.' });
    let decoded;
    try { decoded = jwt.verify(match[1], jwtSecret, { algorithms: ['HS256'] }); }
    catch { return res.status(401).json({ error: 'Token inválido.' }); }
    const userId = Number(decoded.sub);
    const authVersion = decoded.auth_version === undefined ? 1 : Number(decoded.auth_version);
    if (decoded.token_type !== 'identity') return res.status(401).json({ error: 'Use uma sessão de identidade.' });
    try {
        if (!await validIdentitySession(pool, userId, authVersion))
            return res.status(401).json({ error: 'Sessão revogada. Entre novamente.' });
        req.userId = userId;
        req.auth = { tokenType: 'identity', authVersion };
        return next();
    } catch { return res.status(500).json({ error: 'Não foi possível validar a sessão.' }); }
};
