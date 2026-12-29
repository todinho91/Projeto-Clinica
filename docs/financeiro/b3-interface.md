# 56-FIN-B3 — Interface sintética

A interface do titular usa a API existente sob /api/financeiro/v1. O link aparece somente após autorização do servidor. A API continua desabilitada por padrão e exige NODE_ENV=test, FINANCE_SYNTHETIC_API=1, banco local descartável autorizado e chave exclusiva. Nenhum pagamento externo é executado.

## Contratos

A visão geral e os relatórios usam /resumo com início e fim inclusivos. Previsões e saldos de obrigações usam competência e excluem revisões canceladas ou substituídas. Baixas e estornos usam data civil efetiva. O caixa do período não inclui saldo anterior. O corte é transacional. A consulta de histórico por obrigação usa sequência e ordinal com paginação. /locais e /consultas retornam apenas informações mínimas do titular no consultório.

A modalidade opcional credito ou debito acompanha meio cartao. É registrada na auditoria da baixa, no mesmo commit, e herdada na leitura do estorno. Movimentos anteriores com cartao sem modalidade permanecem sem classificação específica. A migration 021 não foi modificada. A confirmação manual não processa pagamento eletrônico.

A simulação é volátil no navegador. Não contém QR bancário, URL de cobrança real, credenciais ou dados de cartão. Não gera baixa. Eventos duplicados e regressivos são ignorados e valores divergentes são rejeitados.

## Limitações

O resumo percorre obrigações e movimentos em lotes sob a transação do consultório. Em históricos extensos pode reter locks por tempo elevado. Antes de produção, medir carga representativa e aprovar eventual projeção de leitura. A classificação de cartão depende dos metadados de auditoria. Solicitações sem resposta devem ser repetidas com a mesma prova na tela aberta. Recarregar a página perde o contexto local e exige consultar o identificador da operação antes de reenviar. Ainda faltam conciliação, política de recuperação e operação de pagamentos reais.

## Evidências

A CI executa a API em MySQL 8 descartável e a interface em Chromium com API simulada, em desktop e celular. As capturas são publicadas como artefato vitalis-financeiro-sintetico. A simulação de navegador não substitui a integração MySQL. O proprietário deve homologar visualmente no Ubuntu pelo script scripts/vitalis-homologar-56-fin-b3.sh.

## Homologação visual no Ubuntu

Instalar Node.js 22, npm, Git, Python 3, curl, ss e cliente MySQL 8. Usar uma instância MySQL 8 local exclusivamente descartável. O script exige que o banco vitalis_finance_b2_test não exista e o remove ao encerrar. Se existir, o script recusa a execução. Não usar instância de produção.

```bash
cd /caminho/Projeto-Clinica
git fetch origin feat/vitalis-56-fin-b3
git checkout --detach SHA_COMPLETO_DA_PR
bash scripts/vitalis-homologar-56-fin-b3.sh SHA_COMPLETO_DA_PR
```

Substituir SHA_COMPLETO_DA_PR pelo SHA final publicado na PR. O script instala dependências, cria banco vazio, aplica migrations somente nele, inicia API na porta 3000 e frontend na 5500. Abrir http://127.0.0.1:5500/login.html. Os usuários sintéticos titular.b3@example.test e secretaria.b3@example.test usam a senha aleatória gravada no arquivo acesso.txt informado no terminal.

Entrar como titular e selecionar o consultório. Abrir Financeiro, conferir visão geral, criar receita, registrar Pix parcial e cartão de crédito ou débito, consultar histórico e estornar uma devolução efetiva simulada. Criar despesa, registrar pagamento, conferir movimentos e filtros de período. Abrir Cobranças e simular estados. Entrar como secretária e verificar ausência do menu e bloqueio da URL direta. Testar janela estreita e navegação por teclado. Nenhuma simulação move dinheiro. Ctrl+C encerra os processos e remove o banco criado. Os logs locais permanecem no diretório temporário informado.
