-- New appointments and weekly availability may reference a practice location.
-- Existing rows remain NULL: no location is inferred for legacy records.
ALTER TABLE consultas
    ADD COLUMN consultorio_local_id BIGINT UNSIGNED NULL AFTER especialidade_id,
    ADD KEY idx_consultas_local_periodo (clinica_id, consultorio_local_id, inicio_em, fim_em, status),
    ADD CONSTRAINT fk_consultas_local
        FOREIGN KEY (clinica_id, consultorio_local_id)
        REFERENCES consultorio_locais (clinica_id, id)
        ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE disponibilidades_profissional
    DROP INDEX uk_disponibilidade_intervalo,
    ADD COLUMN consultorio_local_id BIGINT UNSIGNED NULL AFTER profissional_id,
    ADD COLUMN consultorio_local_key BIGINT UNSIGNED
        GENERATED ALWAYS AS (COALESCE(consultorio_local_id, 0)) STORED AFTER consultorio_local_id,
    ADD UNIQUE KEY uk_disponibilidade_local_intervalo (
        clinica_id, profissional_id, consultorio_local_key, dia_semana, tipo, inicio_local, fim_local
    ),
    ADD KEY idx_disponibilidade_local_grade (
        clinica_id, consultorio_local_id, profissional_id, status, dia_semana, inicio_local, fim_local
    ),
    ADD CONSTRAINT fk_disponibilidade_local
        FOREIGN KEY (clinica_id, consultorio_local_id)
        REFERENCES consultorio_locais (clinica_id, id)
        ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE consultas_historico
    ADD COLUMN local_anterior_id BIGINT UNSIGNED NULL AFTER fim_anterior,
    ADD COLUMN local_novo_id BIGINT UNSIGNED NULL AFTER fim_novo,
    ADD KEY idx_consultas_historico_local_ant (clinica_id, local_anterior_id),
    ADD KEY idx_consultas_historico_local_novo (clinica_id, local_novo_id),
    ADD CONSTRAINT fk_consultas_historico_local_ant
        FOREIGN KEY (clinica_id, local_anterior_id)
        REFERENCES consultorio_locais (clinica_id, id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    ADD CONSTRAINT fk_consultas_historico_local_novo
        FOREIGN KEY (clinica_id, local_novo_id)
        REFERENCES consultorio_locais (clinica_id, id)
        ON UPDATE RESTRICT ON DELETE RESTRICT;

-- Serialized reservation key: global only for an explicitly verified user identity;
-- otherwise the caller uses a tenant-scoped key. No identity matching by personal data.
CREATE TABLE IF NOT EXISTS agenda_profissional_mutex (
    chave VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    criado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (chave)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Private external busy intervals. Only the verified physician may read or change these.
CREATE TABLE IF NOT EXISTS bloqueios_pessoais_profissional (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    usuario_id BIGINT UNSIGNED NOT NULL,
    tipo ENUM('deslocamento', 'compromisso_externo') NOT NULL,
    inicio_em DATETIME(6) NOT NULL,
    fim_em DATETIME(6) NOT NULL,
    status ENUM('ativo', 'cancelado') NOT NULL DEFAULT 'ativo',
    criado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    cancelado_em TIMESTAMP(6) NULL,
    PRIMARY KEY (id),
    KEY idx_bloqueios_pessoais_periodo (usuario_id, status, inicio_em, fim_em),
    CONSTRAINT chk_bloqueio_pessoal_periodo CHECK (fim_em > inicio_em),
    CONSTRAINT fk_bloqueio_pessoal_usuario
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS auditoria_agenda_pessoal (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    usuario_id BIGINT UNSIGNED NOT NULL,
    acao ENUM('bloqueio_criado', 'bloqueio_cancelado') NOT NULL,
    bloqueio_id BIGINT UNSIGNED NOT NULL,
    criado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    KEY idx_auditoria_agenda_pessoal_usuario (usuario_id, criado_em),
    CONSTRAINT fk_auditoria_agenda_pessoal_usuario
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
