# Modelo de dados proposto

Vinculado à [ADR-007](../adr/ADR-007-financeiro-profissional.md). Nomes e campos são propostas. Nenhum DDL está incluído nesta etapa.

## Entidades

| Entidade proposta | Conteúdo e integridade |
| --- | --- |
| financeiro_obrigacoes | ID, clinica_id, natureza receber/pagar, valor_centavos, moeda BRL, descrição administrativa mínima, vencimento DATE opcional, local_id opcional, consulta_id opcional, estado aberto/cancelado, versão, autor e timestamps UTC. Chave única (clinica_id,id). Origem consulta única por tenant quando informada. |
| financeiro_movimentos | ID, clinica_id, obrigacao_id, tipo baixa/estorno, direção entrada/saída, valor_centavos positivo, meio manual, ocorrido_em UTC, fuso IANA e data local registrados, movimento_original_id opcional, autor, motivo de estorno. Imutável após commit. |
| financeiro_conciliacoes | Revisão manual do movimento, autor, data, resultado e justificativa mínima. Histórico append-only; não equivale a confirmação bancária. |
| financeiro_delegacoes | clinica_id, vínculo de usuário, capacidade, concedido_por, concedido_em, revogado_em, versão. Uma capacidade ativa por vínculo. Histórico de concessão e revogação auditado. |
| financeiro_idempotencia | clinica_id, ator, operação, chave aleatória, hash canônico do pedido, resultado mínimo e referência do recurso, criação e expiração. Unicidade no escopo completo; gravado na transação do efeito. |
| auditoria | Reutilizar trilha existente com tipo de entidade financeiro, ação, ator e IDs mínimos. Não gravar conteúdo clínico, dados bancários, tokens ou descrições livres no JSON de auditoria. |

## Chaves e valores

- Toda relação de negócio inclui `clinica_id` na FK e referencia chave única composta do alvo. Local referencia `consultorio_locais(clinica_id,id)`, consulta referencia `consultas(clinica_id,id)`, autor e delegado referenciam o vínculo do mesmo tenant. Estorno referencia movimento original do mesmo tenant e obrigação. Usar RESTRICT para histórico.
- Local é opcional e não representa tenant. Validar local ativo em novas operações com seleção explícita. Preservar referência histórica após desativação. Não atribuir local a registros legados sem evidência.
- `BIGINT` assinado para centavos positivos, com limite de aplicação proposto de 999999999999 centavos por lançamento. API transporta strings decimais inteiras, por exemplo `"12550"`. Rejeitar frações, sinal, notação exponencial e valores fora do limite. Usar BigInt no servidor e somas SQL exatas com limite verificado. Não converter dinheiro para Number. Formatar BRL apenas na apresentação.
- Saldo da obrigação = valor original menos baixas líquidas de estornos. Saldo de caixa = entradas efetivas menos saídas efetivas no recorte. Saldo inicial = soma anterior ao início, com a mesma regra. Não somar obrigações previstas ao caixa.
- Baixa de receita gera entrada; baixa de despesa gera saída. Estorno inverte a direção da baixa original. A soma de estornos não pode superar a baixa. Uma baixa não pode exceder o saldo aberto. Cancelamento sem saldo líquido é evento auditado, nunca remoção.
- Projeções de estado pendente/parcial/quitado são derivadas de movimentos e vencimento. Se houver saldo materializado, atualizar atomicamente e reconciliar com a soma. Não usar estado clínico como estado financeiro.

## Concorrência e histórico

Na transação, revalidar sessão, vínculo e capacidade sob locks compatíveis com revogação. Reservar a chave de idempotência; bloquear obrigação e baixa original em ordem estável de IDs. Ler estado corrente, validar saldo e versão, inserir movimento e auditoria, atualizar projeção e confirmar. Requisição repetida com mesmo hash retorna o resultado autorizado; hash diferente retorna 409. Chave em processamento aguarda ou retorna conflito recuperável. Deadlock e timeout exigem rollback integral e resposta 409 com possibilidade de nova tentativa limitada usando a mesma chave.

Manter política de expiração de idempotência documentada antes da ativação. Após expiração, exigir consulta ao recurso antes de repetir e preservar unicidade da origem da consulta. Nunca executar novamente uma operação financeira por falha de transporte presumida. Reversão e conciliação também usam idempotência.

## Evolução

A numeração de migration deve ser verificada na implementação. Planejar DDL aditivo, checksums e detecção de execução parcial, backup e restauração testada em schema sintético novo. Não alterar migrations 001–020 nem executar DDL nesta etapa. Definir retenção, acesso a backups e criptografia em repouso com operação antes de produção.
