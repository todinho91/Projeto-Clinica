# 56-FIN-B3-R1

## Recuperação e segurança

Cada tentativa recebe um UUID antes do envio. A preparação persiste no servidor o comando cifrado com AES-256-GCM, com chave derivada da chave financeira e contexto de consultório, vínculo e operação. A sessão é identificada por um resumo do token com identificador aleatório. Nenhum token ou comando é gravado pelo novo fluxo em armazenamento persistente do navegador.

A retomada revalida a autorização. Outra sessão do mesmo titular exige confirmação explícita. Uma tentativa expirada deve ser encerrada antes de iniciar outra. A confirmação de leitura retira operações concluídas da lista de recuperação. Encerramento e execução são serializados pelos bloqueios existentes. Repetições usam o mesmo identificador. A validade do comprovante permanece em cinco minutos.

A tabela de auditoria existente conserva os registros cifrados. Rotação de chaves, retenção e limites operacionais da fila exigem política aprovada antes de produção. A perda da chave impede recuperar comandos pendentes. A API continua exclusiva do ambiente sintético.

## Evidências

A CI executa a interface simulada e um navegador integrado à API e ao MySQL 8 descartável. O script cria um banco novo, recusa banco existente e remove o banco criado ao encerrar. A suíte de escala mede o resumo nos cortes 25.500 e 50.000 e registra tempo, memória e duração das transações e consultas de bloqueio. Latência das consultas com FOR UPDATE não equivale exclusivamente a espera por locks.

## Homologação Ubuntu

Use Node 22, MySQL 8 local descartável, mysql, npm, Python 3, curl e ss. Confira o SHA publicado no relatório e use-o no comando.

```bash
git fetch origin feat/vitalis-56-fin-b3
git switch --detach SHA_PUBLICADO
bash scripts/vitalis-homologar-56-fin-b3.sh "$(git rev-parse HEAD)"
```

Abra http://127.0.0.1:5500/login.html e use as credenciais sintéticas do arquivo indicado pelo script. A API usa a porta 3000. Ctrl+C encerra os serviços e remove o banco criado. Confira a mensagem de limpeza. O financeiro deve permitir ao titular registrar movimentos manuais, recuperar tentativas e consultar relatórios. A secretária não deve ter acesso.

## Limitações

A projeção completa ainda percorre o histórico dentro da transação e pode reter bloqueios por períodos longos. Antes de produção, definir orçamento de latência e testar concorrência com carga representativa. Cobranças eletrônicas continuam simuladas, sem movimentação real. Delegações, invalidação de baixas, transferências, fechamento, exportação e retenção destrutiva dependem de etapas e políticas próprias.

## 56-FIN-B3-R2 — Bloqueio e resolução

A entrada no financeiro consulta a recuperação automaticamente. Operações preparadas e operações confirmadas sem reconhecimento bloqueiam novos lançamentos do titular no consultório. A API verifica a pendência sob os mesmos bloqueios transacionais antes de preparar ou executar, inclusive nos contratos anteriores. Repetições de uma operação já confirmada devolvem o resultado existente.

O titular pode revisar os dados, reautorizar em outra sessão, reconhecer a confirmação ou encerrar uma tentativa. Tentativas expiradas sem movimento são encerradas automaticamente sob bloqueio, com registro de auditoria. Uma confirmação existente permanece pendente de reconhecimento mesmo depois da validade do comprovante. Nenhum evento financeiro é apagado.

A validação integrada cobre perda de resposta após baixa parcial, recarga, duas abas, tentativa direta na API, reconhecimento, saldo e novo recebimento. A suíte MySQL cobre disputa entre preparação, encerramento e retomada. O teste de navegador também verifica nova sessão e revogação no banco descartável.

Os riscos de duração dos bloqueios, crescimento da auditoria, retenção e rotação de chaves permanecem. Definir políticas antes de produção. A API segue restrita ao ambiente sintético.

## 56-FIN-B3-R3 — Reconhecimento explícito

A interface apresenta o resultado confirmado, valores e referências antes de oferecer Reconhecer registro. Consultar, retomar, encerrar ou receber uma resposta de execução não reconhece automaticamente a operação. Fechar a visualização mantém a pendência no servidor.

O reconhecimento é idempotente. Se a resposta se perder após o registro, a interface informa a falha e permite repetir o reconhecimento. A recarga continua segura porque a ação explícita já ocorreu. Operações ainda não reconhecidas mantêm o bloqueio transacional.

Os testes integrados exercitam a perda de resposta da execução e do reconhecimento, a consulta em outra aba e o saldo após duas baixas legítimas. Persistem os riscos de latência dos bloqueios, crescimento da auditoria, retenção e rotação das chaves.
