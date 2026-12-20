# Fundação financeira 021

A [ADR-007](../adr/ADR-007-financeiro-profissional.md) e o [modelo](modelo-dados.md) definem o comportamento proposto. A migration `021_financial_foundation.sql` cria somente estruturas. Não habilita API, interface ou uso financeiro operacional.

## Integridade

- `financeiro_operacoes` mantém a identidade persistente por consultório, ator e hash. A chave temporária em `financeiro_idempotencia` não substitui essa identidade. Os efeitos individuais possuem unicidade por operação.
- Origens referenciam consultas do mesmo tenant e mantêm a unicidade da consulta. Obrigações preservam origem, revisão e antecessora. Valores positivos são inteiros em centavos, limitados a 10.000.000, com moeda BRL.
- Movimentos referenciam obrigação e, no estorno, o movimento original no mesmo tenant e obrigação. Invalidações integrais são registros separados e não representam saída de caixa.
- Eventos ordenados por sequência e ordinal sustentam reconstrução histórica. Conciliações e fechamentos preservam seus registros. Triggers rejeitam UPDATE e DELETE no livro, origens, obrigações, operações e eventos.
- Delegações pertencem ao vínculo do tenant, por capacidade e versão, com escopo explícito e locais referenciados por chaves compostas. A unicidade permite uma concessão consolidada não revogada por capacidade e vínculo. A concessão inicia sem selo, recebe os locais e é consolidada na mesma transação. Triggers impedem alterações dos campos, inclusão de locais após o selo, alteração ou exclusão de locais e exclusão da concessão. Somente o selo inicial e a revogação são permitidos. Uma nova concessão exige outra versão. Registros sem selo não autorizam acesso. A aplicação futura deve validar titular, papel, locais não vazios quando selecionados, e revogação.
- Não há exclusão em cascata. Restrições de tipo do movimento original, soma de saldos, cadeia de revisões consecutivas, evidência de invalidação, estado do vínculo e consistência entre tipo de evento e referências exigem validação transacional futura. A aplicação deve rejeitar comandos fora dessas regras.

## Protocolo proposto

1. Abrir transação e bloquear os registros de autorização, sessão e vínculo em ordem estável. Integrar os mesmos locks aos escritores de suspensão e revogação antes de habilitar operações.
2. Obter a linha de sequência do tenant com `FOR UPDATE`, criando-a de forma concorrente segura quando necessário. Revalidar capacidade e escopo atuais.
3. Reservar ou consultar o ID persistente da operação e comparar tipo e hash. Verificar autorização atual antes de devolver resultados anteriores.
4. Bloquear origem, obrigações e movimentos por ID crescente. Validar versão, saldo, tipo, local e demais regras da ADR.
5. Gravar efeitos, eventos com sequência crescente e ordinal, e auditoria na mesma transação. Confirmar juntos. Deadlock ou timeout exige rollback integral; repetir com o mesmo ID.
6. Capturar cortes de relatório sob o mesmo lock da sequência. Timestamps são informativos e não substituem o corte.

Ainda não existe executor desse protocolo. A sequência e o esquema não concedem autorização por si mesmos. O banco garante referências por tenant, unicidade, limites monetários, imutabilidade do livro e das concessões consolidadas e transições de selo e revogação. A aplicação deve controlar versões crescentes, rejeitar concessões sem selo, verificar capacidades e escopos atuais, gravar operação, efeito, sequência e eventos na mesma transação e capturar cortes sob o lock. O esquema sozinho não exige eventos para cada operação nem impede inserção de eventos fora da sequência corrente. Esses invariantes dependem do protocolo transacional e de privilégios restritos. O fuso histórico e a data local acompanham a efetivação UTC; a conexão operacional futura deve usar UTC. A transferência de pagamentos entre revisões fica bloqueada.

## Migration e recuperação

SHA-256 da migration 021: `b5cc93c95691858f94b782664a9d979a723651b4eefcbebdd2475937f6a5fd5a`.

A instalação é aditiva. O migrador verifica a presença de qualquer tabela 021 antes de iniciar uma execução sem ledger e interrompe com `MIGRATION_021_PARTIAL`. DDL MySQL confirma implicitamente. Em falha, preservar evidências e investigar o schema e o backup. Não repetir nem remover estruturas automaticamente. A inspeção não substitui validação manual de triggers e constraints após falha.

O executor reconhece diretivas DELIMITER para triggers compostas e envia cada trigger como uma única instrução. O CI usa serviços MySQL 8 novos para instalação, upgrade a partir de 020 e simulação de DDL parcial. Os testes conferem o nome exato do schema, versão, porta e ausência de tabelas antes de migrar. Nunca apontar esses testes a bancos existentes.

## Pendências

Aprovar retenção de identificadores e evidências, política de fechamento e reabertura, assinatura dos comprovantes de operação, gestão de backup e criptografia em repouso. Implementar e testar autorização transacional integrada aos fluxos de revogação antes de liberar qualquer endpoint. Regras de exportação, conciliação e datas retroativas seguem os contratos aprovados e exigem testes na implementação operacional.
