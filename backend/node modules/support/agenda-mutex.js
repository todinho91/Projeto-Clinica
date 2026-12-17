async function acquireProfessionalAgendaMutex(executor, clinicId, professionalId, professional) {
    const userId = Number(professional?.usuario_id);
    const validUser = Number.isSafeInteger(userId) && userId > 0;
    const [identityRows] = validUser ? await executor.execute(`
        SELECT status_verificacao FROM identidades_profissionais
        WHERE usuario_id = ? LIMIT 1 FOR UPDATE
    `, [userId]) : [[]];
    const global = identityRows[0]?.status_verificacao === 'verificada' && validUser;
    const key = global ? `u:${userId}` : `c:${clinicId}:p:${professionalId}`;
    await executor.execute('INSERT IGNORE INTO agenda_profissional_mutex (chave) VALUES (?)', [key]);
    await executor.execute('SELECT chave FROM agenda_profissional_mutex WHERE chave = ? FOR UPDATE', [key]);
    return global ? userId : null;
}

module.exports = { acquireProfessionalAgendaMutex };
