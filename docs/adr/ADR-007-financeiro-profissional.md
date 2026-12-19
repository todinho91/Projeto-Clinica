# ADR-007 — Financeiro essencial do Vitalis Profissional

- Estado: proposta para auditoria independente, etapa 56-FIN-A.
- Base auditada: `00f8e6ffa760267482cceb1a3f035a7446c8317a`.
- Escopo: issues [#22](https://github.com/todinho91/Projeto-Clinica/issues/22), [#23](https://github.com/todinho91/Projeto-Clinica/issues/23). A [#24](https://github.com/todinho91/Projeto-Clinica/issues/24) trata da assinatura SaaS e permanece separada.
- Entregáveis propostos: [modelo](../financeiro/modelo-dados.md), [contratos](../financeiro/contratos-api.md) e [plano e aceite](../financeiro/plano-validacao.md).

## Contexto e evidências

A raiz de isolamento é `clinicas.id`. O marcador `consultorios_profissionais` identifica o consultório individual e seu titular. Endereços em `consultorio_locais` pertencem ao mesmo tenant. A identidade global não autoriza acesso a dados de todos os vínculos. Ver [ADR-001](ADR-001-consultorio-profissional-como-tenant.md) e migrations 012, 013 e 019 em `backend/database/migrations`.

O middleware `backend/node modules/middleware/tenant.js` revalida vínculo, versão de sessão e titularidade. `workspaceManager.js` e `availabilityManager.js` separam capacidades administrativas e delegação de disponibilidade. A delegação existente não concede poderes financeiros. As rotas em `backend/node modules/routes/index.js` incluem agenda, confirmação e prontuário com controles próprios. A migration 009 mantém versões e histórico de consultas; a 019 acrescenta local anulável e referências compostas. Consultas legadas podem não ter local.

Não há livro financeiro de consultório nem rotas financeiras implementadas na base examinada. Confirmação, realização e cancelamento clínico/administrativo não comprovam pagamento. O prontuário experimental e sua criptografia não devem ser usados como armazenamento financeiro.

## Decisão proposta

1. O primeiro escopo é o espaço individual ativo. O titular opera sozinho. Contextos institucionais continuam funcionando e ficam fora do financeiro inicial até política própria aprovada. Não consolidar receitas entre tenants, mesmo para a mesma identidade profissional.
2. Uma obrigação a receber representa uma receita prevista. Baixas manuais parciais ou integrais geram movimentos de caixa. Uma despesa pode ser registrada como obrigação a pagar e baixada, inclusive parcialmente. Pendências são saldos abertos, com vencimento opcional. Receita e despesa previstas não alteram caixa.
3. O livro de caixa é um subledger de movimentos imutáveis, com entrada ou saída e moeda BRL. Não pretende substituir contabilidade fiscal de partidas dobradas. Valores positivos em centavos, direção explícita e agregação inteira exata. Contratos detalham limites e representação.
4. Estorno referencia uma baixa original, gera movimento inverso e reabre o saldo da obrigação pelo valor estornado. Permitir estorno parcial até o saldo reversível. Não editar ou apagar movimentos efetivados. Cancelar obrigação exige ausência de baixas líquidas; correções posteriores usam reversão e novo registro com justificativa.
5. Uma consulta pode originar uma receita por ação explícita autorizada. A referência usa tenant e ID da consulta e chave única para impedir duplicação da origem. Não criar receita automaticamente ao agendar, confirmar ou finalizar. Cancelamento ou reagendamento não estorna valores. Mostrar pendência de revisão financeira quando necessário, sem alterar a situação clínica.
6. A baixa, o movimento, a atualização da projeção e a auditoria são atômicos. Idempotência e bloqueios de linha impedem baixa duplicada, saldo negativo indevido e estorno acima do original. Uma falha de auditoria exige rollback.
7. Delegações financeiras específicas são independentes de papéis clínicos e da delegação de agenda. O titular ativo tem acesso integral ao próprio espaço. Secretaria recebe somente capacidades explícitas e revogáveis. Administrador institucional, operador e paciente não recebem acesso financeiro por padrão. Consultar a [matriz de contratos](../financeiro/contratos-api.md).
8. Conciliação inicial é conferência manual de lançamentos e totais, com marcação auditável de revisão de movimento. Não há conexão bancária, importação de extrato, cobrança, emissão fiscal, cálculo tributário ou assinatura de documentos.
9. Relatórios distinguem caixa efetivo, valores previstos e pendências. Períodos usam fuso IANA do espaço, limites locais convertidos para UTC, e datas de vencimento civis. Local ausente continua desconhecido. Exportação exige permissão específica e usa o mesmo recorte autorizado do relatório.
10. O financeiro do espaço e a assinatura Vitalis possuem domínios, permissões e livros independentes. Suspensão comercial não apaga registros, não altera autorização clínica e não determina custódia. A #24 terá decisão própria sobre direitos comerciais.

## Alternativas e consequências

Reutilizar o status da consulta como pagamento perderia parcelas e estornos. Usar valores decimais de ponto flutuante no JavaScript introduziria erros de arredondamento. Um único saldo editável impediria reconstrução e auditoria. O subledger exige mais registros, testes de concorrência e política de retenção, porém permite reproduzir saldos e explicar correções.

## Limites e decisões pendentes

Aprovar limites monetários, política de data retroativa, revisão de períodos fechados e retenção dos registros e exportações. Confirmar política de conciliação manual e se a primeira versão admite múltiplas receitas por consulta. A proposta inicial admite uma origem de receita por consulta. Definir tratamento de taxas de cartão e classificação de despesas antes de ampliar o modelo. Validar privacidade, acesso, guarda e requisitos fiscais/profissionais com responsáveis competentes antes de uso real. Nenhuma certificação ou conformidade jurídica é presumida.

Esta ADR não cria tabelas, rotas, permissões ou migrations. Implementação e ativação exigem autorização posterior e validação em ambientes sintéticos descartáveis.
