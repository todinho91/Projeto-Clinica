# Contratos financeiros propostos

Referência [ADR-007](../adr/ADR-007-financeiro-profissional.md). Estes endpoints são propostas, ainda inexistentes. Prefixo sugerido `/api/financeiro/v1`. O cliente web e o futuro aplicativo usam os mesmos contratos. Selecionar contexto pelo fluxo autenticado existente. O servidor deriva `clinica_id` do token e revalida vínculo, versão de sessão, titularidade e capacidade a cada operação. Não aceitar tenant ou autor do corpo.

## Capacidades propostas

| Capacidade | Titular ativo | Secretaria delegada | Demais papéis |
| --- | --- | --- | --- |
| financeiro.ler | Sim | Somente concessão explícita e recorte permitido | Não |
| financeiro.obrigacao | Sim | Somente concessão explícita | Não |
| financeiro.baixar | Sim | Somente concessão explícita | Não |
| financeiro.estornar | Sim | Concessão independente | Não |
| financeiro.conciliar | Sim | Concessão independente | Não |
| financeiro.relatorio | Sim | Concessão independente | Não |
| financeiro.exportar | Sim | Concessão independente | Não |
| financeiro.delegar | Sim | Não | Não |

O titular é o profissional verificado e titular ativo do consultório próprio. Nenhuma capacidade financeira concede acesso clínico ou a outros espaços. A delegação exige vínculo ativo de secretaria e lista explícita de capacidades, com limite de locais quando aplicável. Operações de escrita que dependem de leitura exigem também leitura no mesmo recorte. Revogar invalida acesso e sessões anteriores. O backend deve serializar revogação e mutação para que uma operação iniciada antes da revogação não confirme depois dela sem revalidação. O titular não precisa de secretária ou assinatura Premium para operar.

## Operações

| Método e caminho relativo | Regras |
| --- | --- |
| GET /capacidades | Capacidades efetivas do contexto, sem dados financeiros. |
| GET /obrigacoes | Leitura paginada por cursor estável, natureza, estado derivado, vencimento, local e período. |
| POST /obrigacoes | Criar receita ou despesa prevista com valor inteiro em string, descrição mínima, local e vencimento opcionais. Consulta opcional validada no tenant e origem única. |
| GET /obrigacoes/:id | Detalhe administrativo e saldo autorizado, sem conteúdo clínico. |
| POST /obrigacoes/:id/baixas | Registrar valor, meio manual, data efetiva e versão esperada. Idempotency-Key obrigatório. |
| POST /movimentos/:id/estornos | Valor, motivo, data efetiva e versão esperada da obrigação. Referenciar baixa original. Idempotency-Key obrigatório. |
| POST /obrigacoes/:id/cancelamento | Cancelar obrigação sem baixas líquidas, com motivo e versão. Idempotency-Key obrigatório. |
| POST /movimentos/:id/conciliacoes | Revisão manual auditável, sem acesso bancário. Idempotency-Key obrigatório. |
| GET /caixa | Saldo inicial, entradas, saídas e saldo final no período, paginados por instante e ID. |
| GET /relatorios/resumo | Totais por período e local, separando previsto, realizado, estornado e pendente. Requer relatório. |
| POST /exportacoes | Solicitar CSV do recorte autorizado, com permissão de exportar e de relatório. Registrar auditoria. |
| GET /exportacoes/:id | Baixar somente exportação própria ainda válida, revalidando as permissões e o recorte atual. |
| GET /delegacoes e PUT /delegacoes/:vinculoId | Consultar e substituir capacidades do vínculo de secretaria, com versão e auditoria. Revogação remove todas as capacidades. Somente titular. |

Todos os POSTs de negócio, inclusive criação e exportação, exigem `Idempotency-Key` imprevisível. O servidor limita tamanho da chave e do corpo, valida campos permitidos e rejeita campos desconhecidos. O hash inclui operação, versão e corpo normalizado. A resposta repetida exige nova autorização. A mesma chave com payload diferente retorna 409. Não compartilhar uma chave entre intenções diferentes.

Valores são strings de centavos positivos, por exemplo `{"valor_centavos":"12550","meio":"pix"}`. Meios propostos são pix, cartao, dinheiro e outro. Nenhum dado de cartão ou chave Pix é solicitado. Datas de vencimento são YYYY-MM-DD no calendário local. Instantes efetivos incluem offset explícito e são normalizados para UTC; o servidor associa o fuso IANA do contexto. Limites de período são início inclusivo e fim exclusivo no fuso escolhido e validados pelo servidor.

Respostas usam IDs em strings, versão e valores exatos. Erros 400 para formato inválido, 401 para sessão inválida, 403 para capacidade insuficiente, 404 para recurso fora do escopo ou inexistente, 409 para versão, saldo ou idempotência em conflito e 422 para regra de negócio. Não retornar detalhes de outros tenants. Em conflito, atualizar a leitura antes de uma nova intenção.

## Exportação e privacidade

CSV com colunas mínimas, sem diagnóstico, evolução, prontuário ou nome de paciente por padrão. Neutralizar células iniciadas por caracteres de fórmula, inclusive após espaços e controles, e escapar delimitadores, aspas e quebras de linha. Usar `Cache-Control: no-store, private`, transporte seguro e nomes de arquivo sem dados pessoais. Definir expiração curta e descarte seguro antes de habilitar exportação. Registrar autor, recorte mínimo e horário sem armazenar o conteúdo no log. Sem URLs públicas permanentes. Não persistir conteúdo financeiro sensível em localStorage. Paginação e limites de período evitam consultas ilimitadas.

Os relatórios usam dados do mesmo livro e filtros do caixa. Filtros de local não ampliam autorização. Registros sem local aparecem em categoria própria somente a quem pode ler o conjunto. Nenhum endpoint consulta ou altera prontuários ou a cobrança SaaS.

## Restrições de escopo

Uma secretaria com restrição por local não pode criar ou consultar obrigações sem local, nem inferir totais de locais não concedidos. Para vincular consulta, validar também a visibilidade administrativa permitida da referência. A resposta não inclui dados clínicos. Uma consulta já vinculada mantém sua origem financeira mesmo após cancelamento da obrigação. Correções devem preservar a origem e o histórico, sem criar uma segunda receita silenciosamente.

Relatórios e exportações devem aplicar a interseção entre o recorte solicitado e o autorizado. Rejeitar pedidos explicitamente fora do escopo. Exportações precisam revalidar a autorização antes de gerar e antes de baixar. A consulta de capacidades é informativa e jamais substitui validação em cada rota.
