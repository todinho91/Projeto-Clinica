# Plano incremental e critérios de aceite

Referência [ADR-007](../adr/ADR-007-financeiro-profissional.md). Todas as etapas abaixo exigem autorização própria. Nenhum teste de banco ou migration foi executado na etapa documental.

## Sequência

1. Revisar política de escopo, limites monetários, datas retroativas, retenção, papéis e contratos. Aprovar a ADR e as decisões pendentes.
2. Propor migration aditiva após a 020, com FKs compostas, índices, checksums e detecção de DDL parcial. Testar instalação nova e upgrade sintético 020 → próxima versão em MySQL 8 descartável. Não aplicar em bancos existentes.
3. Implementar obrigações, baixas, estornos, idempotência e auditoria em transações. Incluir autorização por rota e revalidação sob lock. Validar concorrência antes de disponibilizar escrita.
4. Implementar delegações e conciliação manual, filtros, paginação e relatórios. Testar revogação concorrente e isolamento de locais.
5. Entregar interface responsiva web com estados vazio, pendente, parcial, quitado e estornado, valores BRL legíveis, filtros e confirmação acessível de estorno. Usar identidade visual do calendário, navegação por teclado e mensagens recuperáveis. Mostrar data/fuso e nunca confundir situação clínica com financeira. Titular opera sem secretária.
6. Exportação segura e homologação sintética com Playwright em 360, 390, 768, 1024 e 1366 px. Revisar privacidade, operação, backups e restauração. A liberação comercial depende de gates próprios.

## Matriz de testes planejados

| Cenário | Aceite |
| --- | --- |
| Valores 10000, baixa 3333 e 6667 | Saldo zero exato; caixa +10000, sem arredondamento. |
| Despesa parcial e estorno parcial | Saída e entrada inversa corretas; saldo a pagar reabre. |
| Estorno duplicado ou superior à baixa | Uma única reversão válida; rejeitar excesso sem efeito parcial. |
| Duas baixas concorrentes | Locks permitem somente o total devido. Verificar movimentos e auditoria persistidos. |
| Mesma chave e corpo, resposta perdida | Repetição não duplica; corpo diferente retorna 409. |
| Falha de auditoria, deadlock ou timeout | Rollback integral, conflito recuperável, sem saldo ou chave órfãos. |
| IDs de outro tenant ou local | 404 ou 403 sem dados; nenhuma escrita cruzada. |
| Titular sem secretaria | Pode operar, consultar e exportar o próprio espaço. |
| Secretaria sem delegação ou revogada durante escrita | Acesso negado e nenhum efeito após revogação efetiva. |
| Secretaria com baixa e sem estorno/exportação | Apenas capacidades concedidas; nenhuma leitura clínica ou de terceiros. |
| Paciente, operador e administrador institucional | Sem acesso ao financeiro individual. Testar rotas reais. |
| Consulta cancelada ou reagendada | Nenhuma alteração automática do caixa; origem única e revisão explícita. |
| Fuso, meia-noite e mudança de offset | Intervalos civis corretos em UTC, sem dupla contagem; vencimentos preservados. |
| Relatório e exportação | Totais reproduzíveis, recorte autorizado, fórmulas CSV neutralizadas, download revogado negado. |
| Upgrade e restauração | Preservar consultas, locais, pacientes, prontuários, referências e checksums; detectar DDL parcial. |
| Navegação responsiva | Foco, teclado, contraste, ausência de corte e ações acessíveis nas cinco larguras. |
| Assinatura SaaS | Nenhum lançamento de consultório altera cobrança ou direitos clínicos. |

Usar somente dados sintéticos e bancos novos descartáveis. Os testes de autorização devem exercer HTTP e os de concorrência devem usar conexões independentes e conferir o estado persistido. Reexecutar regressões de pacientes, agenda, profissionais, prontuário e segurança. O CI verde auxilia a revisão e a homologação visual e operacional continua necessária.

## Riscos e decisões abertas

- Regras de competência, retroatividade, fechamento de períodos, taxas de cartão e despesas parceladas precisam de aprovação. O primeiro recorte usa caixa manual e obrigações simples.
- Definir duração de idempotência e exportações, limites de filtros, retenção, recuperação e políticas de acesso a backups.
- Validar política de guarda, direitos de acesso e exigências profissionais, fiscais e de privacidade antes de dados reais. Não há conformidade jurídica ou contábil comprovada.
- Revisar dependências de #22 e #23 e a fronteira com #24 antes de implementar. As issues permanecem abertas.
