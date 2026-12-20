# Plano incremental e critérios de aceite

Referência [ADR-007](../adr/ADR-007-financeiro-profissional.md). Cada etapa exige autorização própria. Nenhum teste de banco ou migration foi executado nesta etapa documental.

## Sequência

1. Aprovar limites, escopos, retenção, retroatividade, fechamento e contratos.
2. Propor migration aditiva após a 020, com FKs compostas, índices, checksums e detecção de DDL parcial. Testar instalação e upgrade sintéticos em MySQL 8 descartável.
3. Implementar obrigações, revisões, operações persistentes, baixas, estornos e auditoria em transações. Validar concorrência e recuperação após timeout.
4. Implementar delegações por capacidade e local, revogação, conciliação manual, filtros, relatórios e exportação temporária.
5. Entregar interface responsiva web com estados vazio, pendente, parcial, quitado e estornado, valores BRL legíveis, filtros e confirmação acessível de correções. Mostrar datas, fuso e situação financeira separada da clínica. Titular opera sozinho.
6. Homologar com Playwright em 360, 390, 768, 1024 e 1366 px. Revisar privacidade, operação, backups e restauração antes de qualquer ativação.

## Matriz de testes planejados

| Cenário | Aceite |
| --- | --- |
| Baixa 3333 e 6667 sobre 10000 | Saldo zero exato, caixa +10000. Rejeitar acima de 10000000 centavos por lançamento. |
| Autorização de cartão e efetivação | Só a efetivação manual entra no caixa. Taxa como despesa separada sem dupla contagem. |
| Despesa parcial e estorno | Saída e entrada inversa corretas, saldo a pagar reabre. |
| Repetição após expiração da chave | Mesmo ID persistente não duplica despesa, baixa ou estorno. Hash diferente retorna 409. |
| Novo ID para despesa semelhante | Sinalizar possível duplicidade sem mesclar automaticamente. |
| Duas baixas ou estornos concorrentes | Locks limitam ao saldo. Verificar conexões independentes, movimentos e auditoria persistidos. |
| Correção de obrigação cancelada ou incorreta | Cadeia preservada, uma origem de consulta e uma revisão vigente, sem editar movimentos. Rollback de falha intermediária. |
| Correção de local de consulta paga | Retificação de metadados na mesma obrigação. Baixa e caixa preservados, sem devolução fictícia. Relatório anterior mantém local conhecido no corte. |
| Correção de obrigação com pagamento parcial | Substituição retorna 409, sem transferência de pagamento, estorno automático ou efeito parcial. Devolução real exige operação explícita. |
| Invalidação de baixa registrada por engano | Exigir titular, evidência e ausência de devolução. Evento corrige projeção sem saída fictícia e preserva histórico. |
| Cancelamento posterior ao corte do relatório | Corte anterior mantém obrigação aberta. Novo corte mostra cancelamento e ajuste quando aplicável. |
| Reprodução após substituição | Mesmo corte, referência, fuso e versão reproduzem estados, saldos e totais anteriores. Testar commit concorrente durante captura do corte. |
| Falha de auditoria, deadlock ou timeout | Rollback integral, sem efeito ou operação órfã. Repetição usa o mesmo ID. |
| Delegação por local e capacidade | Sem acesso a local não concedido, registros sem local ou totais externos. FKs rejeitam vínculo de outro tenant. |
| Revogação ou suspensão concorrente | Nenhuma escrita após revogação efetiva. Sessão antiga e download negados; reativação não restaura delegação. |
| Titular sem secretaria | Pode operar e consultar o próprio espaço. Paciente, operador e administrador institucional não recebem acesso. |
| Espaço inativo ou titular suspenso | Bloquear acesso ordinário, preservar histórico e não confundir suspensão comercial. |
| Consulta cancelada ou reagendada | Nenhum efeito automático no caixa; origem única e revisão explícita. |
| Competência, vencimento e efetivação | Bases distintas, referência e corte reproduzíveis. Retroatividade só pelo titular com justificativa. |
| Fuso alterado, meia-noite e offset | Preservar data civil e fuso históricos; identificar ajuste posterior ao fechamento. |
| Relatório e CSV | Totais reproduzíveis, recorte autorizado, fórmulas neutralizadas e exportação revogada negada. |
| Upgrade e restauração | Preservar pacientes, consultas, prontuários e referências, detectar DDL parcial e checksums. |
| Interface e assinatura SaaS | Foco e ações acessíveis nas cinco larguras. Nenhum lançamento altera cobrança ou direitos clínicos. |

Usar dados sintéticos e bancos novos descartáveis. Testar autorização por HTTP e concorrência com conexões independentes. Reexecutar regressões de pacientes, agenda, profissionais e prontuário. CI e homologação visual continuam necessários.

## Riscos e decisões abertas

- Aprovar retenção de identificadores mínimos, exportações e histórico, inclusive descarte e rejeição de replays antigos. Validar custo de serialização da sequência por tenant e estratégia de restauração dos cortes.
- Definir fechamento, reabertura, classificação de taxas e limites operacionais de retroatividade. Aprovar critérios de evidência para invalidação de baixa errada e eventual transferência de pagamentos entre revisões. Até lá, bloquear substituição com saldo líquido pago. Correções retroativas exigem revisão de relatórios afetados.
- Definir recuperação excepcional de acesso suspenso, guarda, backups e restauração. Validar requisitos fiscais, profissionais e de privacidade antes de dados reais.
- IDs diferentes para intenções manuais iguais podem gerar duplicidade sem confirmação humana. Não há garantia de conciliação bancária.
- Revisar a fronteira da #24. As issues permanecem abertas e não há conformidade jurídica ou contábil comprovada.
