const pool = require('../config/database');
const { validIdentitySession } = require('../support/session-version');
module.exports = async function identityOnly(req, res, next) {
    if (req.auth?.tokenType !== 'identity') {
        return res.status(403).json({ error: 'Use um token de identidade para gerenciar ou selecionar clínicas.' });
    }
    try {
        if (!await validIdentitySession(pool, req.userId, req.auth.authVersion)) {
            return res.status(401).json({ error: 'Sessão revogada. Entre novamente.' });
        }
        return next();
    } catch {
        return res.status(500).json({ error: 'Não foi possível validar a sessão.' });
    }
};
