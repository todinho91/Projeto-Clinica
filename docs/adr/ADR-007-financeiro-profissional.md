# ADR-007 — Financeiro essencial do Vitalis Profissional

- Estado: proposta revisada em 56-FIN-A-R2, aguardando auditoria final.
- Base: `00f8e6ffa760267482cceb1a3f035a7446c8317a`.
- Escopo: [#22](https://github.com/todinho91/Projeto-Clinica/issues/22), [#23](https://github.com/todinho91/Projeto-Clinica/issues/23). A [#24](https://github.com/todinho91/Projeto-Clinica/issues/24) trata da assinatura SaaS.
- Detalhes: [modelo](../financeiro/modelo-dados.md), [contratos](../financeiro/contratos-api.md), [plano e aceite](../financeiro/plano-validacao.md).

## Contexto

`clinicas.id` é a raiz de isolamento. `consultorios_profissionais` identifica o espaço individual e seu titular; `consultorio_locais` contém endereços internos. A identidade global não autoriza acesso a todos os vínculos. Ver [ADR-001](ADR-001-consultorio-profissional-como-tenant.md) e migrations 012, 013 e 019 em `backend/database/migrations`.

`backend/node modules/middleware/tenant.js` revalida vínculo, sessão e titularidade. `workspaceManager.js` e `availabilityManager.js` tratam gestão e disponibilidade. Nenhum concede capacidade financeira. As rotas em `backend/node modules/routes/index.js` separam agenda, confirmação e prontuário. A migration 009 mantém histórico da consulta e a 019 adiciona local opcional. Não há livro ou rotas financeiras na base examinada.

## Decisões propostas

1. O escopo inicial é o consultório individual. O titular opera sozinho. Contextos institucionais ficam fora deste recorte até política própria aprovada. Não consolidar receitas entre tenants, mesmo para a mesma identidade.
2. Uma obrigação a receber ou pagar representa valor previsto. Baixas manuais parciais ou integrais geram movimentos imutáveis de caixa. Pendência é saldo aberto. BRL e centavos inteiros, limite inicial de R$ 100.000,00 por lançamento. Totais usam aritmética inteira exata.
3. O livro de caixa registra entrada ou saída e seus estornos. É um controle operacional, sem pretensão de contabilidade fiscal por partidas dobradas. A autorização do cartão não gera caixa. O recebimento entra no caixa na efetivação manual. Taxas de cartão são despesas manuais separadas. Registrar o recebimento bruto e a taxa uma única vez evita dupla contagem.
4. Correção administrativa de consulta não altera caixa. Retificação financeira de metadados, como local atribuído incorretamente, usa evento auditável na mesma obrigação, preservando baixas e atribuição anterior. Devolução efetiva exige dinheiro realmente devolvido e gera estorno ligado à baixa original, parcial ou integral. Retificação de baixa lançada por engano sem movimentação real exige evidência e evento próprio de invalidação, sem saída fictícia. Nunca editar ou apagar movimentos efetivados. Substituir obrigação com saldo líquido pago fica bloqueado no MVP. Não transferir pagamentos entre revisões. Sem saldo líquido pago, cancelar e substituir com motivo e origem única.
5. Uma consulta pode originar receita por ação explícita. A origem permanece única por tenant mesmo após cancelamento. Reagendamento, confirmação ou cancelamento clínico não criam nem estornam caixa. Exibir necessidade de revisão financeira quando aplicável.
6. Cada mutação usa identificador persistente de operação, além da chave temporária de idempotência. A identidade e o resultado mínimo da operação ficam ligados ao efeito na mesma transação. Repetição após expiração da chave não cria efeito novo. A identidade da operação precisa ser preservada nas tentativas. O modelo não identifica automaticamente intenções manuais repetidas com IDs diferentes.
7. Delegações financeiras são independentes de permissões clínicas e de agenda. Capacidades e locais são explícitos. Registros sem local são exclusivos do titular no recorte inicial. Revogação e escrita usam o mesmo protocolo de bloqueio e revalidação. Ver a matriz nos contratos.
8. Suspensão profissional, vínculo revogado ou consultório inativo bloqueiam acesso financeiro ordinário, inclusive leitura e exportação. Históricos e operações permanecem preservados. Um fluxo excepcional de custódia e recuperação exige política e autorização próprias. Suspensão comercial da assinatura é uma decisão distinta e não determina exclusão, acesso clínico ou custódia.
9. Competência, vencimento, efetivação e registro são dimensões distintas. Caixa segue efetivação e competência usa a data civil declarada. Criação, cancelamento, substituição e retificação mantêm eventos imutáveis. Relatórios históricos usam referência, fuso e corte de registro com sequência transacional por tenant. Retroatividade somente pelo titular com justificativa e auditoria. Lançamentos posteriores ao fechamento aparecem como ajustes identificáveis.
10. Conciliação é conferência manual, sem integração bancária. Exportação CSV temporária exige autorização específica e não contém conteúdo clínico. O financeiro do consultório e a assinatura SaaS têm domínios e livros independentes.

## Decisões pendentes e limites

Aprovar limites, política de fechamento e reabertura, retenção de identificadores e exportações, recuperação de acesso suspenso e classificação de taxas. Definir evidência exigida para invalidar baixa lançada por engano, tratamento de divergências e eventual transferência de pagamentos entre revisões antes de permitir essa operação. Validar guarda, privacidade e requisitos fiscais e profissionais com responsáveis competentes. Nenhuma conformidade jurídica ou contábil foi comprovada. A proposta não inclui cobrança automática, emissão fiscal, integração bancária ou cálculo tributário.

A etapa é documental. Implementação, migrations e ativação exigem autorização posterior e testes em ambientes sintéticos descartáveis.
