const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const REGIONALS = new Set(Array.from({ length: 24 }, (_, i) => String(i + 1).padStart(2, '0')));
const PROFESSIONS = Object.freeze({ PSICOLOGIA: 'CRP', MEDICINA: 'CRM' });
function clean(value, max = 80) {
    return typeof value === 'string' && value.trim().length <= max
        ? value.trim().replace(/\s+/g, ' ').toUpperCase() : null;
}
function professionalIdentity(body = {}) {
    const raw = clean(body.tipo_profissional);
    // Aceita o nome médico do cadastro anterior como entrada compatível.
    const code = ({ 'PSICOLOGIA': 'PSICOLOGIA', 'PSICÓLOGO': 'PSICOLOGIA',
        'PSICÓLOGA': 'PSICOLOGIA', 'MEDICINA': 'MEDICINA', 'MÉDICO': 'MEDICINA',
        'MÉDICA': 'MEDICINA' })[raw];
    const councilType = clean(body.conselho_tipo, 30);
    const councilNumber = clean(body.conselho_numero, 40);
    const councilState = clean(body.conselho_uf, 2);
    const regional = clean(body.conselho_regional, 2);
    const displayName = typeof body.nome_exibicao === 'string' ? body.nome_exibicao.trim() : null;
    if (!code || PROFESSIONS[code] !== councilType || !councilNumber
        || !/^\d{1,12}(?:[-/]\d{1,6})?$/.test(councilNumber)
        || (code === 'PSICOLOGIA' ? !REGIONALS.has(regional) || Boolean(councilState)
            : !UFS.has(councilState) || Boolean(regional))
        || (displayName !== null && (displayName.length < 2 || displayName.length > 160))) return null;
    return { professionalType: code === 'PSICOLOGIA' ? 'Psicologia' : 'Medicina',
        professionCode: code, councilType, councilNumber, councilState: councilState || null,
        regional: regional || null, displayName };
}

// Capabilities describe implemented operations only. Clinical modules remain separately gated.
function professionalCapabilities({ professionCode, verification, role, owner, activeLink } = {}) {
    const verified = Boolean(PROFESSIONS[professionCode] && verification === 'verificada');
    const administrative = verified && role === 'profissional' && owner === true && activeLink === true;
    return { managePractice: administrative, psychologyRecords: false, psychologyRestrictedRecords: false,
        psychologyDocuments: false, medicalRecords: false, medicalDocuments: false };
}
module.exports = { professionalIdentity, professionalCapabilities, PROFESSIONS, REGIONALS, UFS };
