// Tokens anteriores à versão de sessão equivalem a 1 somente enquanto a conta permanecer na versão 1.
async function validIdentitySession(executor, userId, version, lock = false) {
    if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(version) || version <= 0) return false;
    const [rows] = await executor.execute(
        "SELECT auth_versao FROM usuarios WHERE id=? AND status='ativo'" + (lock ? ' FOR UPDATE' : ''), [userId]
    );
    return Boolean(rows[0]) && Number(rows[0].auth_versao) === version;
}
async function revokeProfessionalSessions(connection, userId) {
    await connection.execute('UPDATE usuarios SET auth_versao=auth_versao+1 WHERE id=?', [userId]);
    await connection.execute('UPDATE clinica_usuarios SET sessao_versao=sessao_versao+1 WHERE usuario_id=?', [userId]);
}
module.exports = { validIdentitySession, revokeProfessionalSessions };
