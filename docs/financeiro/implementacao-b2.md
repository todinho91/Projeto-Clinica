# 56-FIN-B2 — Núcleo financeiro sintético

Base estrutural 021 preservada. A API existe somente quando o processo é iniciado com NODE_ENV=test, FINANCE_SYNTHETIC_API=1, banco local vitalis_finance_b2_test e chave exclusiva de comprovantes. O padrão é indisponível. Não há interface, ativação comercial, deploy ou migração automática.

## Contratos

O prefixo sintético é /api/financeiro/v1. A autenticação usa o token de consultório. O servidor deriva o consultório e o ator da sessão.

| Método e caminho | Operação |
| --- | --- |
| POST /operacoes/preparar | Recebe tipo e emite ID e comprovante de cinco minutos. |
| GET /operacoes/:id | Consulta eventos mínimos da operação do próprio ator. |
| POST /obrigacoes | Cria obrigação e origem, com consulta opcional para receita. |
| POST /obrigacoes/:id/baixas | Registra recebimento ou pagamento parcial ou integral. |
| POST /movimentos/:id/estornos | Registra devolução real confirmada, limitada à baixa original. |
| POST /obrigacoes/:id/cancelamento | Cancela com saldo líquido movimentado zero. |
| POST /obrigacoes/:id/substituicoes | Cria revisão sucessora quando o líquido é zero, preservando a origem. |
| POST /obrigacoes/:id/retificacoes | Corrige o local com motivo e preserva os movimentos. |
| GET /obrigacoes e GET /obrigacoes/:id | Consulta por corte, com filtros e cursor na listagem. |
| GET /movimentos e GET /caixa | Consulta movimentos e saldo de caixa no corte informado. |
| POST /operacoes/:tipo/executar | Alternativa sintética com dados e comprovante no corpo. |

Toda mutação exige Idempotency-Key e Operation-Proof nos caminhos REST. O comprovante é obtido antes da primeira tentativa e deve ser preservado com o ID e os dados em repetições. Na alternativa genérica, o comprovante é enviado no corpo. Valores são strings de centavos inteiros de 1 a 10000000. Versões são inteiros positivos. Datas civis usam YYYY-MM-DD. Efetivação exige instante com offset coerente com o fuso e não pode estar no futuro. O recorte sintético bloqueia competência anterior ao dia local e efetivação em dia anterior. A autorização de cartão não gera movimento.

Criar recebe natureza, valor_centavos, competencia, descricao e os opcionais vencimento, local_id e consulta_id. Baixar recebe versao, valor_centavos, meio e efetivado_em. Estornar recebe versao, valor_centavos, efetivado_em, confirmacao verdadeira e motivo. Cancelar recebe versao e motivo. Retificar recebe versao, motivo e local_id, inclusive null. Substituir recebe versao, motivo e substituta com os campos de criação, exceto consulta_id.

Erros de formato retornam 400, sessão revogada 401, capacidade insuficiente 403, recurso externo ou ausente 404, conflito 409 e regra de negócio 422. Falhas de bloqueio exigem repetição com o mesmo comprovante.

## Autorização

| Perfil | Leitura e escrita | Correção e substituição |
| --- | --- | --- |
| Titular profissional ativo e verificado | Sim, no próprio consultório | Sim |
| Secretária | Bloqueada | Bloqueada |
| Administrador, paciente e outros profissionais | Bloqueados | Bloqueados |
| Titular suspenso, vínculo ou consultório inativo | Bloqueados | Bloqueados |

A transação bloqueia e revalida usuário, vínculo e versão de sessão, consultório, identidade profissional e perfil profissional. Os escritores existentes de suspensão e revogação atualizam os mesmos registros. A versão global de autenticação também integra o token de consultório. Sessões antigas sem essa versão equivalem à versão 1. Deadlocks provocam rollback e conflito. A sequência por consultório serializa as operações e a captura do corte. Operação, chave temporária, efeitos, eventos e auditoria são confirmados juntos. A projeção reconstrói versões e locais pelos eventos até o corte. A projeção lê todos os eventos necessários em páginas de 500, usando sequência e ordinal como cursor. Escritas e detalhes projetam somente a obrigação afetada. A listagem usa lotes de 200 IDs e filtra o estado reconstruído no corte. O caixa acumula centavos em BigInt durante a leitura. Movimentos são paginados por sequência e ordinal. O corte inclui todos os ordinais da sequência confirmada. Para continuar uma listagem, enviar o corte retornado junto ao cursor. Não há limite total de eventos nem descarte do histórico.

## Proposta de comprovantes

HMAC-SHA-256 com chave aleatória exclusiva de pelo menos 32 bytes, armazenada em gestor de segredos separado da autenticação. A implementação sintética usa uma chave efêmera fornecida ao processo. O comprovante vincula versão de formato, UUID aleatório, consultório, ator, tipo e expiração de cinco minutos. A assinatura é verificada em tempo constante. Após o prazo, uma operação nova é recusada. Uma operação já registrada pode ser recuperada com a mesma assinatura, hash e autorização atual. O ID persistente impede repetição após expiração da chave temporária. A proposta para produção inclui identificação de versão de chave, rotação com verificação de chaves antigas e procedimento de comprometimento. Retenção e prazo de verificação ainda dependem de aprovação. Não há chave de produção nem política de retenção destrutiva ativada.

## Decisões pendentes

- Aprovar critérios de evidência para invalidação de baixa sem dinheiro movimentado. A invalidação permanece indisponível.
- Aprovar limites e justificativas de retroatividade, fechamento e reabertura, tratamento de divergências e eventual transferência entre revisões. A API não implementa essas operações.
- Aprovar retenção de identificadores e comprovantes, recuperação excepcional de acesso, guarda, backup e restauração.
- Definir delegações por capacidade e local na B3, conciliação e exportação temporária. Nenhuma delegação é concedida nesta etapa.
- Validar privacidade e requisitos contábeis e fiscais antes de uso real. A assinatura SaaS permanece separada.

## Validação e riscos

O CI executa a API HTTP contra MySQL 8 descartável com dados sintéticos. A suíte cobre limites, baixas, estornos, repetição, concorrência, rollback de auditoria, suspensão, isolamento, cortes e alterações clínicas sem efeito no caixa. A suíte geral mantém regressões clínicas, administrativas e de agenda. Os resultados concretos constam na execução de CI da PR.

A serialização por consultório limita throughput. A leitura de caixa percorre os movimentos até o corte e a listagem com filtros pouco frequentes pode examinar muitas obrigações. Os lotes limitam memória por consulta, mas o tempo de leitura e de retenção dos locks cresce com o histórico. Índices adicionais e projeções materializadas exigem avaliação posterior. IDs distintos podem representar intenções humanas duplicadas. Não há integração bancária, emissão fiscal, conciliação automática ou conformidade jurídica comprovada. A revisão independente continua necessária antes de qualquer ativação.


## Evidências de fronteira 56-FIN-B2-R1

O teste MySQL 8 usa carga sintética inserida em lotes no schema descartável já validado. A carga inicial contém 9.999 eventos. Uma criação alcança 10.000 e uma substituição confirma dois eventos na sequência 10.001. O teste consulta cortes antes e depois, executa baixa integral, três estornos parciais sucessivos e pagamento e estorno de despesa. Adiciona 2.501 eventos para verificar caixa e paginação com histórico superior a 12 mil eventos. Outro consultório mantém seus valores isolados. O teste também realiza login e seleção reais com auth_version 3 e revoga a sessão global.

O log do job financial-api-mysql registra a duração da carga e das verificações. O tempo depende do executor de CI e não constitui teste de capacidade em produção. A migration 021 permanece com SHA-256 b5cc93c95691858f94b782664a9d979a723651b4eefcbebdd2475937f6a5fd5a.

## Testes condicionais

Na execução geral de npm test, integrações MySQL e testes Playwright ficam ignorados por padrão para evitar acesso a bancos e dependências de navegador sem configuração. A CI executa separadamente a API financeira, a fundação em três modos, pacientes, prontuários, profissionais, consultórios, agenda e homologação clínica em navegador. Os testes isolados de banco/seed, backend legado, provisionamento, especialidades, convites e disponibilidade permanecem condicionais na suíte geral. Os jobs de navegador de agenda e identidade exigem branches específicas e ficam ignorados nesta PR. Nenhuma tela foi alterada.
