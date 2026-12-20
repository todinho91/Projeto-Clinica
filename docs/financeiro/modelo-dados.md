# Modelo de dados proposto

Referência [ADR-007](../adr/ADR-007-financeiro-profissional.md). A [fundação 021](fundacao-021.md) cria as estruturas iniciais. As regras operacionais continuam propostas.

## Entidades e integridade

| Entidade proposta | Conteúdo e regras |
| --- | --- |
| financeiro_origens | Identidade estável da origem consulta, clinica_id e consulta_id únicos. Mantém a cadeia de revisões e aponta uma única obrigação vigente. Origem não é liberada ao cancelar. |
| financeiro_obrigacoes | ID, clinica_id, origem opcional, revisão e anterior opcional, natureza receber/pagar, valor_centavos, BRL, descrição mínima, local_id opcional, competência DATE, vencimento DATE opcional, estado aberto/cancelado, versão, autor e registro UTC. Revisões preservadas. |
| financeiro_eventos_obrigacao | Eventos imutáveis de criação, cancelamento, substituição e retificação de metadados. Tenant, obrigação, revisão anterior/sucessora quando aplicável, valores anteriores e novos mínimos, motivo, ator, registrado_em UTC, sequência e ordinal. |
| financeiro_movimentos | ID, clinica_id, obrigação, baixa/estorno, direção, valor positivo, meio manual, efetivação UTC, data local e fuso IANA capturados, registrado_em UTC do servidor, operação, autor, motivo e baixa original para estorno. Imutável após commit. |
| financeiro_eventos_movimento | Invalidação auditável de baixa registrada por engano, sem dinheiro movimentado, ligada à baixa e à evidência mínima. Não representa saída de caixa. Exige titular e não pode invalidar baixa com devolução vinculada. |
| financeiro_sequencia | Contador transacional por tenant para ordenar eventos e movimentos confirmados. Escritores e captura do corte de relatório usam o mesmo bloqueio. |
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
- Correção administrativa de local na agenda não altera a obrigação. Para corrigir o local financeiro atribuído, o titular registra retificação de metadados na mesma obrigação, com motivo, local anterior e novo local do tenant. O evento muda a atribuição a partir do corte de registro, preserva a baixa e não gera movimento de caixa. Relatórios anteriores mantêm a atribuição conhecida no corte.
- Retificação de registro financeiro equivocado exige evidência de que a baixa não representou dinheiro movimentado. O evento de invalidação referencia a baixa original, não cria saída e exclui seu efeito da projeção corrigida após o corte. Exigir titular, motivo e auditoria, bloquear se houver devolução vinculada. A política de evidências e suporte a invalidação parcial permanecem pendentes. O MVP proposto admite invalidação integral de baixa comprovadamente errada.
- Devolução efetiva de dinheiro exige confirmação manual de movimentação real. O estorno gera movimento inverso ligado à baixa, limitado ao saldo reversível, e reabre a obrigação. Uma devolução não é criada para corrigir local ou valor cadastrado.
- Bloquear cancelamento ou substituição de obrigação com saldo líquido pago. Para corrigir valor ou natureza, só cancelar e criar sucessora quando o saldo líquido for zero por eventos legítimos. A transferência de pagamentos entre revisões fica fora do MVP. Bloquear origem e cadeia, exigir última revisão sem sucessora e preservar unicidade da origem de consulta. Nenhum movimento efetivado é editado ou apagado.

## Duplicidade e transações

O servidor emite um ID aleatório de operação em uma preparação sem efeito financeiro, vinculado ao tenant, ator, tipo e prazo de primeira execução por comprovante verificável. O cliente conserva esse ID por intenção antes de enviar a mutação e o reutiliza em toda tentativa. O servidor não reemite um ID antigo. A preparação perdida sem execução pode ser refeita. Após uma tentativa de mutação, consultar o estado autorizado do ID antes de criar outra intenção. O servidor persiste ID, hash canônico e referência do efeito junto ao lançamento. A unicidade por tenant e ID vale para criação manual de despesas, baixas, estornos, cancelamentos e demais mutações. Mesmo ID e mesmo hash retorna o resultado autorizado; hash ou tipo diferente retorna 409. A chave de cache pode expirar, mas a consulta à operação persistente ocorre antes de qualquer novo efeito. Reter identificadores mínimos e vínculo ao efeito enquanto o livro existir. A política de retenção e descarte deve ser aprovada antes de ativação. Após descarte autorizado, rejeitar comprovantes expirados de primeira execução e épocas encerradas por validade verificável. Um ID desconhecido com comprovante expirado nunca inicia efeito. A política de validade, assinatura e rotação do comprovante precisa ser aprovada. Repetições com resultado retido exigem autorização atual.

Um ID novo para a mesma despesa manual pode representar uma intenção distinta. Não há deduplicação confiável por valor e data. Oferecer consulta e confirmação de possíveis semelhantes, sem mesclar automaticamente. Origem de consulta tem unicidade própria e independe do ID da operação.

Na transação, revalidar sessão, vínculo, titularidade, estado do espaço e capacidade/local sob locks compartilhados com alterações de autorização. Reservar operação única, bloquear obrigação e baixa original em ordem estável de IDs, ler estado corrente, validar versão e saldo. Inserir efeito, auditoria e projeção atomicamente. Deadlock ou timeout exige rollback integral e 409 recuperável com o mesmo ID. O protocolo deve cobrir todos os escritores de suspensão e revogação.

## Datas e histórico

Competência é a data civil à qual a obrigação se refere. Vencimento é data civil opcional. Efetivação é o instante manual do caixa em UTC, com data local e IANA capturados. Registro é timestamp UTC do servidor, imutável. Alterar o fuso do espaço só afeta novas operações e a apresentação explicitamente escolhida. Não reinterpretar datas civis ou o fuso histórico.

Criação, cancelamento, substituição e retificação produzem eventos imutáveis na mesma transação da projeção. Cada transação bloqueia o contador do tenant, obtém sequência crescente e atribui ordinal aos eventos. Manter o bloqueio até commit ou rollback. Ordenar por sequência e ordinal, com timestamp de registro para apresentação. Capturar o corte sob o mesmo bloqueio para incluir apenas transações confirmadas. Timestamp isolado não define o corte diante de commits concorrentes.

Relatórios de caixa filtram efetivação, os de competência filtram competência e pendências consideram baixas, invalidações e devoluções conhecidas no corte e efetivas até a referência. Reconstruir a obrigação e seus metadados pelos eventos até a sequência do corte, inclusive cancelamentos e substituições. Um cancelamento posterior não altera o relatório anterior. Guardar intervalo, fuso, referência, sequência de corte, versão da regra e filtros autorizados para reproduzir o relatório. Retroatividade requer titular e justificativa. Ajustes posteriores ao fechamento são identificados pelo registro após o corte. Preservar a versão fechada e apresentar a revisão separadamente.

## Evolução

Verificar numeração de migration na implementação. Planejar DDL aditivo, checksums, detecção de execução parcial, backup e restauração em schema sintético novo. Não alterar migrations 001–020. Definir retenção, criptografia em repouso e acesso a backups antes de produção.
