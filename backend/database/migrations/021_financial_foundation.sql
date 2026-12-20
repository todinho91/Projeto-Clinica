-- Fundação estrutural. DDL aditivo; sem ativação operacional.

CREATE TABLE financeiro_sequencias (
    clinica_id BIGINT UNSIGNED NOT NULL,
    ultimo BIGINT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (clinica_id),
    CONSTRAINT fk_fin_seq_clinica FOREIGN KEY (clinica_id) REFERENCES clinicas (id) ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_operacoes (
    clinica_id BIGINT UNSIGNED NOT NULL,
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    tipo VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    hash_canonico CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    ator_vinculo_id BIGINT UNSIGNED NOT NULL,
    registrado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (clinica_id, id),
    CONSTRAINT fk_fin_oper_clinica FOREIGN KEY (clinica_id) REFERENCES clinicas (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_oper_ator FOREIGN KEY (clinica_id, ator_vinculo_id) REFERENCES clinica_usuarios (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_idempotencia (
    clinica_id BIGINT UNSIGNED NOT NULL,
    chave VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    operacao_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expira_em DATETIME(6) NOT NULL,
    PRIMARY KEY (clinica_id, chave),
    CONSTRAINT fk_fin_idem_oper FOREIGN KEY (clinica_id, operacao_id) REFERENCES financeiro_operacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_origens (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    clinica_id BIGINT UNSIGNED NOT NULL,
    consulta_id BIGINT UNSIGNED NULL,
    operacao_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    registrado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uk_fin_orig_oper_unica (clinica_id, operacao_id),
    UNIQUE KEY uk_fin_origem_id (clinica_id, id),
    UNIQUE KEY uk_fin_origem_consulta (clinica_id, consulta_id),
    CONSTRAINT fk_fin_orig_clinica FOREIGN KEY (clinica_id) REFERENCES clinicas (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_origem_consulta FOREIGN KEY (clinica_id, consulta_id) REFERENCES consultas (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_origem_oper FOREIGN KEY (clinica_id, operacao_id) REFERENCES financeiro_operacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_obrigacoes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    clinica_id BIGINT UNSIGNED NOT NULL,
    origem_id BIGINT UNSIGNED NOT NULL,
    revisao INT UNSIGNED NOT NULL,
    anterior_id BIGINT UNSIGNED NULL,
    local_id BIGINT UNSIGNED NULL,
    natureza ENUM('receber','pagar') NOT NULL,
    valor_centavos BIGINT NOT NULL,
    moeda CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'BRL',
    competencia DATE NOT NULL,
    vencimento DATE NULL,
    descricao VARCHAR(160) NOT NULL,
    operacao_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    registrado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uk_fin_obrig_oper_unica (clinica_id, operacao_id),
    UNIQUE KEY uk_fin_obrig_id (clinica_id, id),
    UNIQUE KEY uk_fin_obrig_origem_id (clinica_id, origem_id, id),
    UNIQUE KEY uk_fin_obrig_revisao (clinica_id, origem_id, revisao),
    UNIQUE KEY uk_fin_obrig_anterior (clinica_id, anterior_id),
    CONSTRAINT fk_fin_obrig_origem FOREIGN KEY (clinica_id, origem_id) REFERENCES financeiro_origens (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_obrig_anterior FOREIGN KEY (clinica_id, origem_id, anterior_id) REFERENCES financeiro_obrigacoes (clinica_id, origem_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_obrig_local FOREIGN KEY (clinica_id, local_id) REFERENCES consultorio_locais (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_obrig_oper FOREIGN KEY (clinica_id, operacao_id) REFERENCES financeiro_operacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT chk_fin_obrig_valor CHECK (valor_centavos BETWEEN 1 AND 10000000),
    CONSTRAINT chk_fin_obrig_moeda CHECK (moeda = 'BRL'),
    CONSTRAINT chk_fin_obrig_revisao CHECK ((revisao = 1 AND anterior_id IS NULL) OR (revisao > 1 AND anterior_id IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_movimentos (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    clinica_id BIGINT UNSIGNED NOT NULL,
    obrigacao_id BIGINT UNSIGNED NOT NULL,
    tipo ENUM('baixa','estorno') NOT NULL,
    direcao ENUM('entrada','saida') NOT NULL,
    valor_centavos BIGINT NOT NULL,
    meio ENUM('pix','cartao','dinheiro','outro') NOT NULL,
    efetivado_utc DATETIME(6) NOT NULL,
    data_local DATE NOT NULL,
    fuso VARCHAR(64) NOT NULL,
    original_id BIGINT UNSIGNED NULL,
    operacao_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    registrado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uk_fin_mov_oper_unica (clinica_id, operacao_id),
    UNIQUE KEY uk_fin_mov_id (clinica_id, id),
    UNIQUE KEY uk_fin_mov_obrig_id (clinica_id, obrigacao_id, id),
    CONSTRAINT fk_fin_mov_obrig FOREIGN KEY (clinica_id, obrigacao_id) REFERENCES financeiro_obrigacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_mov_original FOREIGN KEY (clinica_id, obrigacao_id, original_id) REFERENCES financeiro_movimentos (clinica_id, obrigacao_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_mov_oper FOREIGN KEY (clinica_id, operacao_id) REFERENCES financeiro_operacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT chk_fin_mov_valor CHECK (valor_centavos BETWEEN 1 AND 10000000),
    CONSTRAINT chk_fin_mov_original CHECK ((tipo = 'baixa' AND original_id IS NULL) OR (tipo = 'estorno' AND original_id IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_invalidacoes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    clinica_id BIGINT UNSIGNED NOT NULL,
    obrigacao_id BIGINT UNSIGNED NOT NULL,
    movimento_id BIGINT UNSIGNED NOT NULL,
    motivo VARCHAR(500) NOT NULL,
    evidencia VARCHAR(500) NOT NULL,
    operacao_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    registrado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uk_fin_inv_oper_unica (clinica_id, operacao_id),
    UNIQUE KEY uk_fin_inv_id (clinica_id, id),
    UNIQUE KEY uk_fin_inv_mov (clinica_id, movimento_id),
    CONSTRAINT fk_fin_inv_mov FOREIGN KEY (clinica_id, obrigacao_id, movimento_id) REFERENCES financeiro_movimentos (clinica_id, obrigacao_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_inv_oper FOREIGN KEY (clinica_id, operacao_id) REFERENCES financeiro_operacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_delegacoes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    clinica_id BIGINT UNSIGNED NOT NULL,
    vinculo_id BIGINT UNSIGNED NOT NULL,
    capacidade ENUM('ler','obrigacao','baixar','estornar','conciliar','relatorio','exportar') NOT NULL,
    escopo ENUM('todos_locais','locais_selecionados') NOT NULL,
    versao INT UNSIGNED NOT NULL,
    concedida_por_vinculo_id BIGINT UNSIGNED NOT NULL,
    consolidada_em TIMESTAMP(6) NULL,
    revogado_em TIMESTAMP(6) NULL,
    ativa TINYINT GENERATED ALWAYS AS (IF(consolidada_em IS NOT NULL AND revogado_em IS NULL, 1, NULL)) STORED,
    operacao_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    registrado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uk_fin_del_id (clinica_id, id),
    UNIQUE KEY uk_fin_del_ativa (clinica_id, vinculo_id, capacidade, ativa),
    UNIQUE KEY uk_fin_del_versao (clinica_id, vinculo_id, capacidade, versao),
    CONSTRAINT fk_fin_del_vinculo FOREIGN KEY (clinica_id, vinculo_id) REFERENCES clinica_usuarios (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_del_concessor FOREIGN KEY (clinica_id, concedida_por_vinculo_id) REFERENCES clinica_usuarios (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_del_oper FOREIGN KEY (clinica_id, operacao_id) REFERENCES financeiro_operacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT chk_fin_del_versao CHECK (versao > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_delegacao_locais (
    clinica_id BIGINT UNSIGNED NOT NULL,
    delegacao_id BIGINT UNSIGNED NOT NULL,
    local_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (clinica_id, delegacao_id, local_id),
    CONSTRAINT fk_fin_del_local_del FOREIGN KEY (clinica_id, delegacao_id) REFERENCES financeiro_delegacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_del_local FOREIGN KEY (clinica_id, local_id) REFERENCES consultorio_locais (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_conciliacoes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    clinica_id BIGINT UNSIGNED NOT NULL,
    obrigacao_id BIGINT UNSIGNED NOT NULL,
    movimento_id BIGINT UNSIGNED NOT NULL,
    resultado ENUM('conciliado','divergente') NOT NULL,
    motivo VARCHAR(500) NULL,
    operacao_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    registrado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uk_fin_conc_oper_unica (clinica_id, operacao_id),
    UNIQUE KEY uk_fin_conc_id (clinica_id, id),
    CONSTRAINT fk_fin_conc_mov FOREIGN KEY (clinica_id, obrigacao_id, movimento_id) REFERENCES financeiro_movimentos (clinica_id, obrigacao_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_conc_oper FOREIGN KEY (clinica_id, operacao_id) REFERENCES financeiro_operacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_fechamentos (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    clinica_id BIGINT UNSIGNED NOT NULL,
    inicio DATE NOT NULL,
    fim_exclusivo DATE NOT NULL,
    fuso VARCHAR(64) NOT NULL,
    sequencia_corte BIGINT UNSIGNED NOT NULL,
    versao INT UNSIGNED NOT NULL,
    operacao_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    registrado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uk_fin_fech_oper_unica (clinica_id, operacao_id),
    UNIQUE KEY uk_fin_fech_id (clinica_id, id),
    UNIQUE KEY uk_fin_fech_versao (clinica_id, inicio, fim_exclusivo, versao),
    CONSTRAINT fk_fin_fech_oper FOREIGN KEY (clinica_id, operacao_id) REFERENCES financeiro_operacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT chk_fin_fech_periodo CHECK (fim_exclusivo > inicio AND versao > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE financeiro_eventos (
    clinica_id BIGINT UNSIGNED NOT NULL,
    sequencia BIGINT UNSIGNED NOT NULL,
    ordinal INT UNSIGNED NOT NULL,
    tipo ENUM('criada','cancelada','substituida','retificada_local','baixa','estorno','invalidacao','conciliacao','delegacao_concedida','delegacao_revogada','fechamento') NOT NULL,
    obrigacao_id BIGINT UNSIGNED NULL,
    movimento_id BIGINT UNSIGNED NULL,
    delegacao_id BIGINT UNSIGNED NULL,
    invalidacao_id BIGINT UNSIGNED NULL,
    conciliacao_id BIGINT UNSIGNED NULL,
    fechamento_id BIGINT UNSIGNED NULL,
    local_anterior_id BIGINT UNSIGNED NULL,
    local_novo_id BIGINT UNSIGNED NULL,
    motivo VARCHAR(500) NULL,
    operacao_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    registrado_em TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (clinica_id, sequencia, ordinal),
    CONSTRAINT fk_fin_evt_obrig FOREIGN KEY (clinica_id, obrigacao_id) REFERENCES financeiro_obrigacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_evt_mov FOREIGN KEY (clinica_id, obrigacao_id, movimento_id) REFERENCES financeiro_movimentos (clinica_id, obrigacao_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_evt_del FOREIGN KEY (clinica_id, delegacao_id) REFERENCES financeiro_delegacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_evt_inv FOREIGN KEY (clinica_id, invalidacao_id) REFERENCES financeiro_invalidacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_evt_conc FOREIGN KEY (clinica_id, conciliacao_id) REFERENCES financeiro_conciliacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_evt_fech FOREIGN KEY (clinica_id, fechamento_id) REFERENCES financeiro_fechamentos (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_evt_local_ant FOREIGN KEY (clinica_id, local_anterior_id) REFERENCES consultorio_locais (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_evt_local_novo FOREIGN KEY (clinica_id, local_novo_id) REFERENCES consultorio_locais (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_fin_evt_oper FOREIGN KEY (clinica_id, operacao_id) REFERENCES financeiro_operacoes (clinica_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT chk_fin_evt_mov CHECK (movimento_id IS NULL OR obrigacao_id IS NOT NULL),
    CONSTRAINT chk_fin_evt_seq CHECK (sequencia > 0 AND ordinal > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Livro e eventos são append-only. Correções geram novos registros.
CREATE TRIGGER trg_fin_operacoes_update BEFORE UPDATE ON financeiro_operacoes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_operacoes_delete BEFORE DELETE ON financeiro_operacoes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_origens_update BEFORE UPDATE ON financeiro_origens
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_origens_delete BEFORE DELETE ON financeiro_origens
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_obrigacoes_update BEFORE UPDATE ON financeiro_obrigacoes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_obrigacoes_delete BEFORE DELETE ON financeiro_obrigacoes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_movimentos_update BEFORE UPDATE ON financeiro_movimentos
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_movimentos_delete BEFORE DELETE ON financeiro_movimentos
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_invalidacoes_update BEFORE UPDATE ON financeiro_invalidacoes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_invalidacoes_delete BEFORE DELETE ON financeiro_invalidacoes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_conciliacoes_update BEFORE UPDATE ON financeiro_conciliacoes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_conciliacoes_delete BEFORE DELETE ON financeiro_conciliacoes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_fechamentos_update BEFORE UPDATE ON financeiro_fechamentos
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_fechamentos_delete BEFORE DELETE ON financeiro_fechamentos
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_eventos_update BEFORE UPDATE ON financeiro_eventos
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';
CREATE TRIGGER trg_fin_eventos_delete BEFORE DELETE ON financeiro_eventos
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Registro financeiro imutavel';

DELIMITER $$
-- A concessão é montada e selada na mesma transação. Apenas o selo e a
-- revogação podem mudar. O lock no pai serializa inserção de local e selo.
CREATE TRIGGER trg_fin_del_insert BEFORE INSERT ON financeiro_delegacoes
FOR EACH ROW
BEGIN
    IF NEW.consolidada_em IS NOT NULL OR NEW.revogado_em IS NOT NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Concessao deve iniciar sem selo';
    END IF;
END$$
CREATE TRIGGER trg_fin_del_update BEFORE UPDATE ON financeiro_delegacoes
FOR EACH ROW
BEGIN
    DECLARE quantidade BIGINT DEFAULT 0;
    IF NOT (NEW.id <=> OLD.id) OR NOT (NEW.clinica_id <=> OLD.clinica_id)
       OR NOT (NEW.vinculo_id <=> OLD.vinculo_id) OR NOT (NEW.capacidade <=> OLD.capacidade)
       OR NOT (NEW.escopo <=> OLD.escopo) OR NOT (NEW.versao <=> OLD.versao)
       OR NOT (NEW.concedida_por_vinculo_id <=> OLD.concedida_por_vinculo_id)
       OR NOT (NEW.operacao_id <=> OLD.operacao_id) OR NOT (NEW.registrado_em <=> OLD.registrado_em) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Concessao imutavel';
    END IF;
    IF OLD.consolidada_em IS NULL AND NEW.consolidada_em IS NOT NULL AND NEW.revogado_em IS NULL THEN
        SELECT COUNT(*) INTO quantidade FROM financeiro_delegacao_locais
        WHERE clinica_id=OLD.clinica_id AND delegacao_id=OLD.id FOR UPDATE;
        IF (OLD.escopo='locais_selecionados' AND quantidade=0)
           OR (OLD.escopo='todos_locais' AND quantidade<>0) THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Escopo de concessao invalido';
        END IF;
        SET NEW.consolidada_em = CURRENT_TIMESTAMP(6);
    ELSEIF OLD.consolidada_em IS NOT NULL AND NEW.consolidada_em <=> OLD.consolidada_em
           AND OLD.revogado_em IS NULL AND NEW.revogado_em IS NOT NULL THEN
        SET NEW.revogado_em = CURRENT_TIMESTAMP(6);
    ELSE
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Transicao de concessao invalida';
    END IF;
END$$
CREATE TRIGGER trg_fin_del_delete BEFORE DELETE ON financeiro_delegacoes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Concessao imutavel'$$
CREATE TRIGGER trg_fin_del_local_insert BEFORE INSERT ON financeiro_delegacao_locais
FOR EACH ROW
BEGIN
    DECLARE selo TIMESTAMP(6);
    DECLARE escopo_atual VARCHAR(30);
    SELECT consolidada_em, escopo INTO selo, escopo_atual FROM financeiro_delegacoes
    WHERE clinica_id=NEW.clinica_id AND id=NEW.delegacao_id FOR UPDATE;
    IF selo IS NOT NULL OR escopo_atual IS NULL OR escopo_atual <> 'locais_selecionados' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Locais de concessao imutaveis';
    END IF;
END$$
CREATE TRIGGER trg_fin_del_local_update BEFORE UPDATE ON financeiro_delegacao_locais
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Locais de concessao imutaveis'$$
CREATE TRIGGER trg_fin_del_local_delete BEFORE DELETE ON financeiro_delegacao_locais
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Locais de concessao imutaveis'$$
DELIMITER ;
