const { createHash } = require('node:crypto');
const { promises: fs } = require('node:fs');
const path = require('node:path');

const MIGRATION_PATTERN = /^\d{3}_[a-z0-9_]+\.sql$/;
const LOCK_NAME = 'vitalis_schema_migrations';

function checksum(sql) {
    return createHash('sha256').update(sql, 'utf8').digest('hex');
}

function splitSqlStatements(sql) {
    const statements = [];
    let start = 0;
    let delimiter = ';';
    let quote = null;
    let lineComment = false;
    let blockComment = false;
    for (let index = 0; index < sql.length; index += 1) {
        const char = sql[index]; const next = sql[index + 1];
        if (lineComment) {
            if (char === '\n') lineComment = false;
            continue;
        }
        if (blockComment) {
            if (char === '*' && next === '/') { blockComment = false; index += 1; }
            continue;
        }
        if (quote) {
            if (char === '\\') { index += 1; continue; }
            if (char === quote) {
                if (next === quote) { index += 1; continue; }
                quote = null;
            }
            continue;
        }
        // DELIMITER is a migration-file directive, never sent to MySQL.
        if ((index === 0 || sql[index - 1] === '\n') && /^DELIMITER[ \t]/i.test(sql.slice(index))) {
            const directive = /^DELIMITER[ \t]+(\S+)[ \t]*\r?(?:\n|$)/i.exec(sql.slice(index));
            if (!directive || sql.slice(start, index).trim()) {
                throw new Error('Diretiva DELIMITER inválida ou após SQL incompleto.');
            }
            delimiter = directive[1];
            index += directive[0].length - 1;
            start = index + 1;
            continue;
        }
        if (char === '-' && next === '-' && (index + 2 === sql.length || /\s/.test(sql[index + 2]))) {
            lineComment = true; index += 1; continue;
        }
        if (char === '#') { lineComment = true; continue; }
        if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
        if (char === "'" || char === '"' || char === '`') { quote = char; continue; }
        if (sql.startsWith(delimiter, index)) {
            const statement = sql.slice(start, index).trim();
            if (statement) statements.push(statement);
            index += delimiter.length - 1;
            start = index + 1;
        }
    }
    const last = sql.slice(start).trim();
    if (last) statements.push(last);
    if (quote || blockComment) throw new Error('SQL de migration contém literal ou comentário incompleto.');
    return statements;
}

async function loadMigrations(migrationsDir) {
    const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
    const files = entries
        .filter((entry) => entry.isFile() && MIGRATION_PATTERN.test(entry.name))
        .map((entry) => entry.name)
        .sort();

    if (files.length === 0) {
        throw new Error(`Nenhuma migration encontrada em ${migrationsDir}.`);
    }

    const migrations = [];
    for (const version of files) {
        const sql = await fs.readFile(path.join(migrationsDir, version), 'utf8');
        if (!sql.trim()) {
            throw new Error(`Migration vazia: ${version}.`);
        }
        migrations.push({ version, sql, checksum: checksum(sql) });
    }
    return migrations;
}

async function ensureMigrationTable(connection) {
    await connection.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version VARCHAR(255) NOT NULL,
            checksum CHAR(64) NOT NULL,
            aplicado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
            PRIMARY KEY (version)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);
}

async function acquireLock(connection) {
    const [rows] = await connection.execute(
        'SELECT GET_LOCK(?, 30) AS acquired',
        [LOCK_NAME]
    );
    if (!rows[0] || Number(rows[0].acquired) !== 1) {
        throw new Error('Não foi possível obter o lock das migrations.');
    }
}

async function releaseLock(connection) {
    await connection.execute('SELECT RELEASE_LOCK(?) AS released', [LOCK_NAME]);
}

// Refuse replay of a partially committed 017; never reconcile or delete automatically.
async function assertClean017(connection) {
    const [rows] = await connection.query(`
        SELECT
        (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()
         AND TABLE_NAME IN ('prontuario_chaves','prontuario_envelopes','prontuario_negativas')) AS tables_present,
        (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()
         AND CONSTRAINT_NAME IN ('chk_prontuario_sem_texto_puro','fk_prontuario_profissional_autor')) AS constraints_present,
        (SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
         AND TABLE_NAME='profissionais' AND INDEX_NAME='uk_profissionais_prontuario_autor') AS indexes_present,
        (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
         AND TABLE_NAME='prontuario_versoes' AND COLUMN_NAME IN ('conteudo','autor_snapshot') AND IS_NULLABLE='NO') AS original_columns
    `);
    const row=rows[0];
    if (!row || Number(row.tables_present)!==0 || Number(row.constraints_present)!==0 ||
        Number(row.indexes_present)!==0 || Number(row.original_columns)!==2) {
        throw new Error('MIGRATION_017_PARTIAL: restaure snapshot pré-017 em schema isolado e valide; não repita DDL.');
    }
    const [versions]=await connection.query('SELECT 1 FROM prontuario_versoes LIMIT 1');
    if (versions.length) throw new Error('MIGRATION_017_LEGACY: versões existentes exigem conversão autorizada.');
}

async function inspect019(connection) {
    const [rows] = await connection.query(`
        SELECT
        (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
         AND (((TABLE_NAME='consultas' AND COLUMN_NAME='consultorio_local_id')
                OR (TABLE_NAME='disponibilidades_profissional' AND COLUMN_NAME='consultorio_local_id')
                OR (TABLE_NAME='consultas_historico' AND COLUMN_NAME IN ('local_anterior_id','local_novo_id')))
               AND IS_NULLABLE='YES'
           OR (TABLE_NAME='disponibilidades_profissional' AND COLUMN_NAME='consultorio_local_key'
               AND EXTRA LIKE '%GENERATED%'))) AS columns_present,
        (SELECT COUNT(DISTINCT CONCAT(TABLE_NAME, ':', INDEX_NAME)) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
         AND ((TABLE_NAME='consultas' AND INDEX_NAME='idx_consultas_local_periodo')
           OR (TABLE_NAME='disponibilidades_profissional' AND INDEX_NAME IN ('uk_disponibilidade_local_intervalo','idx_disponibilidade_local_grade'))
           OR (TABLE_NAME='consultas_historico' AND INDEX_NAME IN ('idx_consultas_historico_local_ant','idx_consultas_historico_local_novo')))) AS indexes_present,
        (SELECT COUNT(DISTINCT CONSTRAINT_NAME) FROM information_schema.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME='consultorio_locais'
         AND CONSTRAINT_NAME IN ('fk_consultas_local','fk_disponibilidade_local',
           'fk_consultas_historico_local_ant','fk_consultas_historico_local_novo')) AS constraints_present,
        (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()
         AND TABLE_NAME IN ('agenda_profissional_mutex','bloqueios_pessoais_profissional','auditoria_agenda_pessoal')) AS tables_present
    `);
    const state = rows[0];
    const counts = [Number(state.columns_present), Number(state.indexes_present),
        Number(state.constraints_present), Number(state.tables_present)];
    if (counts.every((count) => count === 0)) return 'clean';
    if (counts[0] === 5 && counts[1] === 5 && counts[2] === 4 && counts[3] === 3) return 'complete';
    return 'partial';
}

async function runMigrations({ connection, migrationsDir, logger = console }) {
    await ensureMigrationTable(connection);
    await acquireLock(connection);

    const appliedNow = [];
    const skipped = [];
    try {
        const migrations = await loadMigrations(migrationsDir);
        const [rows] = await connection.query(
            'SELECT version, checksum FROM schema_migrations ORDER BY version'
        );
        const applied = new Map(rows.map((row) => [row.version, row.checksum]));

        for (const migration of migrations) {
            const existingChecksum = applied.get(migration.version);
            if (existingChecksum) {
                if (existingChecksum !== migration.checksum) {
                    throw new Error(
                        `Checksum divergente para migration já aplicada: ${migration.version}.`
                    );
                }
                skipped.push(migration.version);
                continue;
            }

            if (migration.version === '020_professional_identity_capabilities.sql') {
                const [[state]] = await connection.query(`
                    SELECT
                      (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
                        AND ((TABLE_NAME='identidades_profissionais' AND COLUMN_NAME IN
                          ('profissao_codigo','conselho_regional','nome_exibicao','registro_jurisdicao','registro_chave','registro_original','regularizado_por_operador_id'))
                          OR (TABLE_NAME='usuarios' AND COLUMN_NAME='auth_versao'))) AS colunas,
                      (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()
                        AND TABLE_NAME IN ('verificacoes_identidade_profissional','identidade_registro_mutex')) AS tabelas
                `);
                if (Number(state.colunas) || Number(state.tabelas)) {
                    throw new Error('MIGRATION_020_PARTIAL: examine o schema e o backup antes de retomar.');
                }
            }
            if (migration.version === '021_financial_foundation.sql') {
                // MySQL DDL commits implicitly. Never replay an incomplete foundation.
                const [[state]] = await connection.query(`
                    SELECT COUNT(*) AS tabelas FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN
                    ('financeiro_sequencias','financeiro_operacoes','financeiro_idempotencia',
                     'financeiro_origens','financeiro_obrigacoes','financeiro_movimentos',
                     'financeiro_invalidacoes','financeiro_delegacoes','financeiro_delegacao_locais',
                     'financeiro_conciliacoes','financeiro_fechamentos','financeiro_eventos')
                `);
                if (Number(state.tabelas)) {
                    throw new Error('MIGRATION_021_PARTIAL: examine o schema e o backup antes de retomar.');
                }
            }
            if (migration.version === '017_clinical_record_encryption.sql') await assertClean017(connection);
            if (migration.version === '019_multilocation_agenda.sql') {
                const state = await inspect019(connection);
                if (state === 'partial') {
                    throw new Error('MIGRATION_019_PARTIAL: DDL incompleto; restaure o snapshot validado do schema anterior e investigue antes de continuar.');
                }
                if (state === 'complete') {
                    await connection.execute(
                        'INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)',
                        [migration.version, migration.checksum]
                    );
                    appliedNow.push(migration.version);
                    logger.info(`Ledger da migration recuperado: ${migration.version}`);
                    continue;
                }
            }
            for (const statement of splitSqlStatements(migration.sql)) {
                await connection.query(statement);
            }
            await connection.execute(
                'INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)',
                [migration.version, migration.checksum]
            );
            appliedNow.push(migration.version);
            logger.info(`Migration aplicada: ${migration.version}`);
        }
    } finally {
        await releaseLock(connection);
    }

    return { applied: appliedNow, skipped };
}

module.exports = {
    LOCK_NAME,
    checksum,
    splitSqlStatements,
    loadMigrations,
    runMigrations
};
