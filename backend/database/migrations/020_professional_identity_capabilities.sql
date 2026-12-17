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
