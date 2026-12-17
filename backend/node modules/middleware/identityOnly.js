const pool = require('../config/database');
module.exports = async function identityOnly(req, res, next) {
    if (req.auth?.tokenType !== 'identity') {
        return res.status(403).json({ error: 'Use um token de identidade para gerenciar ou selecionar clínicas.' });
    }
    try {
        const [rows] = await pool.execute(
            "SELECT auth_versao FROM usuarios WHERE id=? AND status='ativo'", [req.userId]
        );
        if (!rows[0] || Number(rows[0].auth_versao) !== req.auth.authVersion) {
            return res.status(401).json({ error: 'Sessão revogada. Entre novamente.' });
        }
        return next();
    } catch {
        return res.status(500).json({ error: 'Não foi possível validar a sessão.' });
    }
};
