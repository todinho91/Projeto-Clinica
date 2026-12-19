# Contratos financeiros propostos

Referência [ADR-007](../adr/ADR-007-financeiro-profissional.md). Endpoints propostos e ainda inexistentes. Prefixo sugerido `/api/financeiro/v1`. Web e futuro aplicativo usam os mesmos contratos. O servidor deriva o tenant do contexto autenticado e revalida sessão, vínculo, titularidade, estado do espaço e capacidade em cada operação. Rejeitar tenant e autor enviados no corpo.

## Capacidades e escopo

| Capacidade | Titular ativo | Secretaria | Demais papéis |
| --- | --- | --- | --- |
| financeiro.ler | Sim | Concessão explícita por local | Não |
| financeiro.obrigacao | Sim | Concessão explícita por local | Não |
| financeiro.baixar | Sim | Concessão explícita por local | Não |
| financeiro.estornar | Sim | Concessão independente | Não |
| financeiro.conciliar | Sim | Concessão independente | Não |
| financeiro.relatorio | Sim | Concessão independente | Não |
| financeiro.exportar | Sim | Concessão independente | Não |
| financeiro.corrigir / financeiro.delegar | Sim | Não | Não |

Cada capacidade delegada tem escopo explícito todos_locais ou locais_selecionados do mesmo tenant. Todos_locais cobre locais identificados e não inclui registros sem local. Estes são exclusivos do titular no recorte inicial. A escrita e a leitura de detalhes exigem também financeiro.ler no mesmo recorte. Relatório exige ler e relatorio. Exportação exige ler, relatorio e exportar. Rejeitar recurso fora do escopo, filtros explícitos não autorizados e tentativa de mudar local para fora do recorte. Totais e paginação nunca incluem dados não autorizados.

O titular é o profissional verificado e titular ativo do consultório. Não exigir secretária ou Premium para operar. Nenhuma capacidade concede acesso clínico. Suspensão do profissional titular ou inativação do consultório bloqueia o financeiro ordinário do espaço, inclusive secretárias, leitura e exportação. Suspensão ou revogação da secretária bloqueia suas operações. Mudança de vínculo invalida versões de sessão e exige nova autorização. Reativação não restaura concessões revogadas automaticamente.

Não depender apenas do middleware atual. A mutação revalida estado, sessão e concessão sob locks compartilhados com revogação e suspensão. Um pedido anterior não pode confirmar após revogação efetiva usando autorização antiga. Fluxo excepcional de custódia e recuperação exige política própria. Suspensão comercial da assinatura permanece separada, sujeita à política da #24. Nenhum histórico é apagado.

## Operações

| Método e caminho relativo | Regras |
| --- | --- |
| GET /capacidades | Capacidades e escopos efetivos, sem dados financeiros. |
| POST /operacoes/preparar | Emite ID aleatório e comprovante verificável de primeira execução, vinculado ao tenant, ator e tipo. Não produz efeito financeiro. |
| GET /operacoes/:id | Consulta resultado mínimo autorizado de uma tentativa. Não revela operações de terceiros. |
| GET /obrigacoes | Cursor estável, natureza, estado, competência, vencimento e local. |
| POST /obrigacoes | Criar receita ou despesa prevista. Competência obrigatória, vencimento e local opcionais. Consulta opcional validada no tenant e origem única. |
| GET /obrigacoes/:id | Detalhe administrativo e saldo autorizado. |
| POST /obrigacoes/:id/baixas | Valor, meio, efetivação e versão esperada. |
| POST /movimentos/:id/estornos | Valor, motivo, efetivação e versão esperada da obrigação. Referenciar baixa original. |
| POST /obrigacoes/:id/cancelamento | Cancelar somente sem baixas líquidas, com motivo e versão. |
| POST /obrigacoes/:id/correcoes | Motivo, versão e revisão substituta. Estornar saldo líquido, cancelar revisão anterior e criar sucessora atomicamente. Se já cancelada, exigir última revisão sem sucessora. Exigir também capacidade de estorno quando houver baixa. |
| POST /movimentos/:id/conciliacoes | Revisão manual auditável, sem acesso bancário. |
| GET /caixa | Saldo inicial, entradas, saídas e saldo final por efetivação. |
| GET /relatorios/resumo | Totais por período, local e base caixa ou competência, com referência e corte de registro. |
| POST /exportacoes | Solicitar CSV temporário do recorte autorizado. |
| GET /exportacoes/:id | Baixar exportação própria válida, revalidando capacidades e escopo. |
| GET /delegacoes e PUT /delegacoes/:vinculoId | Consultar e substituir capacidades e locais com versão esperada. Lista vazia revoga. Somente titular. |

Toda mutação financeira exige ID persistente de operação, comprovante e `Idempotency-Key` temporária. A preparação não gera lançamento. O comprovante não permite iniciar uma operação após seu prazo. Uma operação já registrada pode ser consultada sob autorização atual. O servidor jamais reemite o mesmo ID. O cliente conserva o mesmo ID para a mesma intenção, inclusive após timeout ou expiração da chave. O servidor consulta `financeiro_operacoes` antes de produzir efeito. Mesmo ID e hash retorna referência autorizada; tipo ou hash diferente retorna 409. Hash canônico inclui tipo, versão e corpo normalizado. Nova chave com mesmo ID não repete efeito. Uma nova intenção recebe outro ID. Consultar a operação após falha de transporte antes de criar nova intenção. A expiração do cache não libera o ID.

Valores são strings de centavos positivos, por exemplo `{"valor_centavos":"12550","meio":"pix"}`. Limite de 10000000 centavos por lançamento. Meios pix, cartao, dinheiro e outro. Nenhum dado de cartão ou chave Pix é solicitado. Validar campos permitidos e rejeitar campos desconhecidos. IDs em strings e versões explícitas.

## Datas e relatórios

Competência e vencimento são datas civis YYYY-MM-DD. Efetivação é instante com offset explícito, validado no fuso IANA do espaço e armazenado em UTC com data local e fuso capturados. Registro é timestamp UTC do servidor. Data passada de competência ou efetivação exige titular, motivo e auditoria. Não registrar efetivação futura como caixa realizado. Alteração do fuso não reinterpreta datas históricas.

Períodos têm início inclusivo e fim exclusivo. O relatório informa base, fuso, data de referência e corte de registro. Pendências usam baixas e estornos efetivos até a referência e conhecidos no corte. Caixa usa efetivação; competência usa a data civil da obrigação. Um fechamento preserva corte e versão. Registros posteriores que afetem período fechado são identificados como ajustes e exigem justificativa do titular. Política de reabertura precisa de aprovação.

Erros 400 para formato, 401 para sessão inválida, 403 para capacidade insuficiente, 404 para recurso fora do escopo ou inexistente, 409 para versão, saldo ou idempotência em conflito e 422 para regra de negócio. Não revelar dados de terceiros. Em conflito, atualizar a leitura antes de nova intenção.

## Exportação e privacidade

CSV com colunas mínimas, sem conteúdo clínico ou nome de paciente por padrão. Neutralizar fórmulas inclusive após espaços e controles, escapar delimitadores, aspas e quebras de linha. Usar `Cache-Control: no-store, private`, transporte seguro e nomes sem dados pessoais. Exportação temporária com expiração e descarte seguro a definir. Revalidar autorização na geração e no download. Auditar autor, recorte mínimo e horário, sem conteúdo do arquivo nos logs. Não usar URLs públicas permanentes ou localStorage para conteúdo sensível.

O financeiro do consultório permanece separado do faturamento SaaS. Nenhuma rota altera prontuário, situação clínica ou cobrança de assinatura.
