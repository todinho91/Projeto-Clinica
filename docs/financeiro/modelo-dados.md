# Modelo de dados proposto

Referência [ADR-007](../adr/ADR-007-financeiro-profissional.md). Nomes e campos são propostas. Nenhum DDL é criado nesta etapa.

## Entidades e integridade

| Entidade proposta | Conteúdo e regras |
| --- | --- |
| financeiro_origens | Identidade estável da origem consulta, clinica_id e consulta_id únicos. Mantém a cadeia de revisões e aponta uma única obrigação vigente. Origem não é liberada ao cancelar. |
| financeiro_obrigacoes | ID, clinica_id, origem opcional, revisão e anterior opcional, natureza receber/pagar, valor_centavos, BRL, descrição mínima, local_id opcional, competência DATE, vencimento DATE opcional, estado aberto/cancelado, versão, autor e registro UTC. Revisões preservadas. |
| financeiro_movimentos | ID, clinica_id, obrigação, baixa/estorno, direção, valor positivo, meio manual, efetivação UTC, data local e fuso IANA capturados, registrado_em UTC do servidor, operação, autor, motivo e baixa original para estorno. Imutável após commit. |
| financeiro_operacoes | ID persistente da operação, clinica_id, tipo, hash canônico, ator, referência e resultado mínimo. Único por tenant e ID, independente da expiração do cache de resposta. |
| financeiro_idempotencia | Chave temporária, tenant, operação, ator, hash, resultado mínimo e expiração. Serve para repetição rápida. Expiração não remove a identidade persistente. |
| financeiro_delegacoes | Tenant, vínculo de secretaria, capacidade, escopo explícito todos_locais ou locais_selecionados, versão, concessor, datas e revogação. Histórico preservado. |
| financeiro_delegacao_locais | Tenant, delegação e local autorizado. FK composta para a delegação e o local. A lista deve ser não vazia em locais_selecionados. |
| financeiro_conciliacoes | Revisão manual do movimento, autor, data e resultado. Histórico append-only. Não equivale a confirmação bancária. |
| financeiro_fechamentos | Período, fuso, corte de registro, autor, versão e referência da revisão. Fechamento não apaga movimentos posteriores. Política de reabertura pendente. |
| auditoria | Reutilizar trilha existente com entidade financeira, ação, ator e IDs mínimos. Sem dados clínicos, bancários, tokens ou descrições livres. |

Toda relação de negócio usa FK composta com `clinica_id` e chave única do alvo. Local referencia `consultorio_locais(clinica_id,id)`, consulta referencia `consultas(clinica_id,id)`, autor e delegado referenciam vínculo do mesmo tenant. Estorno referencia baixa do mesmo tenant e obrigação. Usar RESTRICT no histórico. Validar tipo e vigência sob lock. Local desativado permanece nas referências históricas. Não atribuir local por inferência.

## Valores e correções

- `BIGINT` assinado em centavos positivos, máximo inicial de 10000000 centavos por lançamento. API usa strings decimais inteiras, como `"12550"`. Rejeitar frações, sinal, expoente e valores fora do limite. Usar BigInt e somas SQL exatas com limites verificados. Não converter dinheiro para Number.
- Saldo da obrigação = original menos baixas líquidas de estornos. Caixa = entradas efetivas menos saídas efetivas. Saldo inicial soma movimentos anteriores ao período sob o mesmo corte. Previsões não entram no caixa.
- Baixa de receita gera entrada, de despesa gera saída. Estorno inverte a baixa original e não pode exceder seu saldo reversível. Baixa não pode exceder saldo aberto. Estado parcial/quitado é derivado. Projeções materializadas devem ser atualizadas na transação e conferidas com as somas.
- Para corrigir valor, natureza ou local incorreto, bloquear a obrigação e suas baixas, estornar integralmente o saldo líquido com motivo, cancelar a revisão e criar a sucessora na mesma transação. Preservar cadeia e origem única. Para obrigação já cancelada, criar sucessora somente se for a última revisão sem sucessora e sem saldo líquido. Bloquear a origem e a cadeia para impedir duas sucessoras simultâneas. Sem baixas, cancelar e substituir. Correção manual sem origem usa a mesma cadeia. Nenhuma alteração silenciosa em movimento ou obrigação efetivada.

## Duplicidade e transações

O servidor emite um ID aleatório de operação em uma preparação sem efeito financeiro, vinculado ao tenant, ator, tipo e prazo de primeira execução por comprovante verificável. O cliente conserva esse ID por intenção antes de enviar a mutação e o reutiliza em toda tentativa. O servidor não reemite um ID antigo. A preparação perdida sem execução pode ser refeita. Após uma tentativa de mutação, consultar o estado autorizado do ID antes de criar outra intenção. O servidor persiste ID, hash canônico e referência do efeito junto ao lançamento. A unicidade por tenant e ID vale para criação manual de despesas, baixas, estornos, cancelamentos e demais mutações. Mesmo ID e mesmo hash retorna o resultado autorizado; hash ou tipo diferente retorna 409. A chave de cache pode expirar, mas a consulta à operação persistente ocorre antes de qualquer novo efeito. Reter identificadores mínimos e vínculo ao efeito enquanto o livro existir. A política de retenção e descarte deve ser aprovada antes de ativação. Após descarte autorizado, rejeitar comprovantes expirados de primeira execução e épocas encerradas por validade verificável. Um ID desconhecido com comprovante expirado nunca inicia efeito. A política de validade, assinatura e rotação do comprovante precisa ser aprovada. Repetições com resultado retido exigem autorização atual.

Um ID novo para a mesma despesa manual pode representar uma intenção distinta. Não há deduplicação confiável por valor e data. Oferecer consulta e confirmação de possíveis semelhantes, sem mesclar automaticamente. Origem de consulta tem unicidade própria e independe do ID da operação.

Na transação, revalidar sessão, vínculo, titularidade, estado do espaço e capacidade/local sob locks compartilhados com alterações de autorização. Reservar operação única, bloquear obrigação e baixa original em ordem estável de IDs, ler estado corrente, validar versão e saldo. Inserir efeito, auditoria e projeção atomicamente. Deadlock ou timeout exige rollback integral e 409 recuperável com o mesmo ID. O protocolo deve cobrir todos os escritores de suspensão e revogação.

## Datas e histórico

Competência é a data civil à qual a obrigação se refere. Vencimento é data civil opcional. Efetivação é o instante manual do caixa em UTC, com data local e IANA capturados. Registro é timestamp UTC do servidor, imutável. Alterar o fuso do espaço só afeta novas operações e a apresentação explicitamente escolhida. Não reinterpretar datas civis ou o fuso histórico.

Relatórios de caixa filtram efetivação, os de competência filtram competência e pendências consideram baixas e estornos até a referência. Um relatório reproduzível informa intervalo civil, fuso, corte de registro e data de referência. A consulta histórica considera apenas registros conhecidos no corte e efetivos até a referência. Retroatividade requer titular e justificativa. Após fechamento, novos registros retroativos são ajustes identificados pelo registro posterior ao corte. Preservar a versão fechada e mostrar a revisão, sem sobrescrever o relatório anterior.

## Evolução

Verificar numeração de migration na implementação. Planejar DDL aditivo, checksums, detecção de execução parcial, backup e restauração em schema sintético novo. Não alterar migrations 001–020. Definir retenção, criptografia em repouso e acesso a backups antes de produção.
