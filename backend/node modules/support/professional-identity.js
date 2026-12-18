const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const REGIONALS = new Set(Array.from({ length: 24 }, (_, i) => String(i + 1).padStart(2, '0')));
const PROFESSIONS = Object.freeze({ PSICOLOGIA: 'CRP', MEDICINA: 'CRM' });
function clean(value, max = 80) {
    return typeof value === 'string' && value.trim().length <= max
        ? value.trim().replace(/\s+/g, ' ').toUpperCase() : null;
}

// Remove somente o prefixo identificador do conselho quando coincide com a jurisdição.
function registrationNumber(value, council, jurisdiction) {
    const raw = typeof value === 'string' ? value.trim() : null;
    if (!raw || raw.length > 40) return null;
    let key = raw.toUpperCase();
    const prefix = council === 'CRP' ? 'CRP-' + jurisdiction + '/' : 'CRM-' + jurisdiction + ' ';
    if (key.startsWith(prefix)) key = key.slice(prefix.length);
    const valid = council === 'CRP' ? /^\d{1,12}(?:[-/]\d{1,6})?$/
        : /^(?:\d{1,12}P?|EME\d{1,12})$/;
    return valid.test(key) ? { original: raw, key } : null;
}
function professionalIdentity(body = {}) {
    const raw = clean(body.tipo_profissional);
    const code = ({ PSICOLOGIA: 'PSICOLOGIA', 'PSICÓLOGO': 'PSICOLOGIA',
        'PSICÓLOGA': 'PSICOLOGIA', MEDICINA: 'MEDICINA', 'MÉDICO': 'MEDICINA',
        'MÉDICA': 'MEDICINA' })[raw];
    const councilType = clean(body.conselho_tipo, 30);
    const councilState = clean(body.conselho_uf, 2);
    const regional = clean(body.conselho_regional, 2);
    const displayName = typeof body.nome_exibicao === 'string' ? body.nome_exibicao.trim() : null;
    if (!code || PROFESSIONS[code] !== councilType
        || (code === 'PSICOLOGIA' ? !REGIONALS.has(regional) || Boolean(councilState)
            : !UFS.has(councilState) || Boolean(regional))
        || (displayName !== null && (displayName.length < 2 || displayName.length > 160))) return null;
    const jurisdiction = regional || councilState;
    const number = registrationNumber(body.conselho_numero, councilType, jurisdiction);
    if (!number) return null;
    return { professionalType: code === 'PSICOLOGIA' ? 'Psicologia' : 'Medicina',
        professionCode: code, councilType, councilNumber: number.key, councilState: councilState || null,
        regional: regional || null, displayName, jurisdiction, registrationKey: number.key,
        originalNumber: number.original };
}
// A trava única também serializa a comparação com registros legados sem jurisdição confiável.
async function lockAndCheckRegistration(connection, identity, excludeUserId = 0) {
    const [mutex] = await connection.execute('SELECT id FROM identidade_registro_mutex WHERE id=1 FOR UPDATE');
    if (!mutex[0]) throw new Error('REGISTRATION_MUTEX_MISSING');
    const [rows] = await connection.execute(`
        SELECT usuario_id, conselho_numero, conselho_uf, conselho_regional, registro_jurisdicao, registro_chave
        FROM identidades_profissionais WHERE conselho_tipo=? AND usuario_id<>? FOR UPDATE
    `, [identity.councilType, excludeUserId]);
    return !rows.some(row => {
        if (row.registro_chave && row.registro_jurisdicao)
            return row.registro_chave === identity.registrationKey && row.registro_jurisdicao === identity.jurisdiction;
        const jurisdiction = row.conselho_regional || (identity.councilType === 'CRM' ? row.conselho_uf : null);
        const raw = clean(row.conselho_numero, 40);
        if (!raw) return false;
        if (identity.councilType === 'CRP' && !jurisdiction) {
            // Um legado sem regional pode conter o prefixo explícito ou somente o número.
            // O formato 08/000123 também pode ser uma inscrição com separador.
            const prefixed = raw.match(/^(?:CRP-)?(\d{2})\/(\d{1,12}(?:[-/]\d{1,6})?)$/);
            if (prefixed && REGIONALS.has(prefixed[1]) && prefixed[2] === identity.registrationKey) {
                return prefixed[1] === identity.jurisdiction;
            }
            return raw === identity.registrationKey;
        }
        if (identity.councilType === 'CRM' && !jurisdiction) {
            const prefixed = raw.match(/^CRM-([A-Z]{2}) (.+)$/);
            if (prefixed && UFS.has(prefixed[1]) && prefixed[2] === identity.registrationKey)
                return prefixed[1] === identity.jurisdiction;
        }
        const number = registrationNumber(raw, identity.councilType, jurisdiction);
        return (number?.key || raw) === identity.registrationKey
            && (!jurisdiction || jurisdiction === identity.jurisdiction);
    });
}
function professionalCapabilities({ professionCode, verification, role, owner, activeLink, legacyExistingOwner = false } = {}) {
    const verified = verification === 'verificada' && (Boolean(PROFESSIONS[professionCode]) || legacyExistingOwner === true);
    return { managePractice: verified && role === 'profissional' && owner === true && activeLink === true,
        psychologyRecords: false, psychologyRestrictedRecords: false, psychologyDocuments: false,
        medicalRecords: false, medicalDocuments: false };
}
module.exports = { professionalIdentity, professionalCapabilities, registrationNumber,
    lockAndCheckRegistration, PROFESSIONS, REGIONALS, UFS };
