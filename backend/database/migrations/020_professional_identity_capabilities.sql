-- Identidades legadas permanecem intactas até revisão manual.
ALTER TABLE identidades_profissionais
    MODIFY conselho_uf CHAR(2) NULL,
    ADD COLUMN profissao_codigo ENUM('PSICOLOGIA','MEDICINA') NULL,
    ADD COLUMN conselho_regional CHAR(2) NULL,
    ADD COLUMN nome_exibicao VARCHAR(160) NULL,
    ADD UNIQUE KEY uk_identidade_crp_regional (conselho_tipo, conselho_regional, conselho_numero);

ALTER TABLE usuarios ADD COLUMN auth_versao BIGINT UNSIGNED NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS verificacoes_identidade_profissional (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    usuario_id BIGINT UNSIGNED NOT NULL,
    operador_id BIGINT UNSIGNED NOT NULL,
    situacao ENUM('verificada','suspensa') NOT NULL,
    profissao_codigo ENUM('PSICOLOGIA','MEDICINA') NULL,
    conselho_tipo VARCHAR(30) NOT NULL,
    conselho_numero VARCHAR(40) NOT NULL,
    conselho_uf CHAR(2) NULL,
    conselho_regional CHAR(2) NULL,
    fonte ENUM('CFP_CRP','CFM_CRM','ADMINISTRATIVA') NOT NULL,
    justificativa VARCHAR(500) NOT NULL,
    registrado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    FOREIGN KEY (usuario_id) REFERENCES identidades_profissionais(usuario_id) ON DELETE RESTRICT,
    FOREIGN KEY (operador_id) REFERENCES operadores_plataforma(id) ON DELETE RESTRICT,
    KEY ix_verificacao_identidade_usuario (usuario_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Chaves de comparação explícitas. Legados sem profissão/jurisdição confiável permanecem NULL.
ALTER TABLE identidades_profissionais
    ADD COLUMN registro_jurisdicao CHAR(2) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN registro_chave VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN registro_original VARCHAR(40) NULL,
    ADD COLUMN regularizado_por_operador_id BIGINT UNSIGNED NULL,
    ADD CONSTRAINT fk_identidade_regularizador FOREIGN KEY (regularizado_por_operador_id)
        REFERENCES operadores_plataforma(id) ON DELETE RESTRICT,
    ADD UNIQUE KEY uk_identidade_registro_canonico (conselho_tipo, registro_jurisdicao, registro_chave);

UPDATE identidades_profissionais
SET registro_jurisdicao = CASE WHEN profissao_codigo='PSICOLOGIA' THEN conselho_regional ELSE conselho_uf END,
    registro_chave = UPPER(TRIM(conselho_numero)), registro_original = conselho_numero
WHERE profissao_codigo IS NOT NULL;

CREATE TABLE identidade_registro_mutex (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY
) ENGINE=InnoDB;
INSERT INTO identidade_registro_mutex (id) VALUES (1);
