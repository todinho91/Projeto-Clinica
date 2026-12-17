# ADR-005 — Agenda multilocal e pessoal consolidada

- Status: proposta técnica para revisão; não autoriza produção.
- Base: `a0b7ca6172d5bd9d35056fed5c4e22a38affbd24` (master após #73, CI #141 aprovado).
- Escopo: #17, #60, dependências #15/#16/#59 e compatibilidade #55; preservar ADR-001, ADR-003 e ADR-004.
- Produto: Vitalis Profissional primeiro, médico titular capaz de operar sozinho; secretária opcional.

## 1. Evidência e problema atual

As migrations 007 e 009 modelam grade semanal, bloqueios, reservas ativas e histórico por clínica/profissional. A migration 012 já distingue identidade global (identidades_profissionais.usuario_id), consultório e locais físicos (consultorio_locais, chave composta clinica_id/id). A migration 013 delega disponibilidade. O último número aplicado no repositório é 018.

Em consultaController.js, activeProfessional, weeklyIntervals e validateReservation consultam o contexto ativo; validateReservation compara intervalos UTC somente do mesmo profissional/tenant. agendarConsulta e reschedule usam transação, versão e histórico. disponibilidadeController.js substitui grade semanal e verifica consultas futuras; consultorioController.updateLocationStatus hoje permite desativar local sem checar dependências de agenda. Não existe atribuição de local na consulta ou na grade, nem garantia de exclusão de conflitos entre tenants. Não se trata de uma ausência de verificação de conflitos dentro do tenant.

## 2. Entrega A — localização dentro do consultório

Proposta para migration 019, se ainda livre: adicionar consultorio_local_id anulável a consultas e disponibilidades_profissional, com FK composta (clinica_id, consultorio_local_id) para consultorio_locais (clinica_id,id), RESTRICT e índice adequado às consultas de agenda. Avaliar plano de execução e DDL parcial antes de implementar. Não modificar checksums anteriores. Sem conversão ou atribuição automática de locais antigos. Sem novo tenant por endereço.

- Consultas antigas mantêm local NULL e interface mostra "Local não informado"; no fluxo próprio permitir seleção explícita ao reagendar uma consulta futura, com histórico e versão. Nunca atribuir retroativamente um local por inferência; não alterar autoria/identidade do prontuário nem os horários existentes.
- Novas reservas e reagendamentos no consultório exigem local ativo do mesmo tenant após ativação coordenada de API e interface. Durante transição manter contrato legado explícito, sem alegar que reservas antigas já estão localizadas. Contextos institucionais preservam comportamento atual; não aceitar ID de local de consultório em contexto institucional.
- Grade de atendimento do consultório identifica local; descanso/bloqueios gerais continuam valendo para todos os locais. Não usar grade de um local para reservar em outro. Validar grade semanal inteira, impedir sobreposição de atendimento entre locais, preservar a proteção das consultas futuras e tratar os intervalos legados sem atribuição antes de ativar o novo fluxo.
- Manter unicidade e verificação de sobreposição por profissional no tenant, nunca por local isolado. Usar intervalo semiaberto [início,fim): adjacência permitida, sobreposição parcial ou total proibida. Deslocamento inicialmente como bloqueio manual, sem inventar tempo de viagem.
- Alterar local no reagendamento registra IDs anterior/novo no histórico administrativo e auditoria; manter versão esperada, revogação das confirmações anteriores e FK do prontuário que protege paciente/profissional. Não transmitir endereço atual como snapshot de atendimento passado; decidir snapshot mínimo em etapa própria antes de usar endereço para documentos ou histórico assistencial.
- Desativação de local com consultas futuras ativas ou grade de atendimento ativa deve recusar com 409 até conciliação/reagendamento. Registros históricos continuam consultáveis; não apagar locais. Serializar mudança de status e gravações de agenda; checar lock order com titular, clínica, profissional e local.

## 3. Entrega B — agenda pessoal e prevenção de dupla reserva entre tenants

Identidade de coordenação: usuario_id vinculado explicitamente a perfil profissional ativo e identidade global verificada, nunca coincidência de nome, CPF, email ou número de conselho isolado. Não fundir pacientes. Contas sem vínculo verificado continuam no fluxo legado por tenant; não prometer proteção global para elas. Ativar cobertura global apenas após inventário/reconciliação de vínculos e reservas futuras, sem cancelar automaticamente conflitos já existentes.

Propor um mutex transacional persistente por identidade global (tabela com PK usuario_id, FK RESTRICT). Antes de adquirir locks de tenant/consulta, resolver candidatos por leitura preliminar autorizada; adquirir mutex de todas as identidades envolvidas em ordem crescente (reagendamento entre profissionais inclui origem/destino), depois revalidar vínculos e IDs na transação. Não usar resultados preliminares como autorização. Se resolução mudou, rollback e nova tentativa controlada. Definir criação idempotente do mutex e ordem global consistente; revisar todas as mutações, inclusive reserva por paciente, confirmação por canal, mudança de status, reagendamento, bloqueios e mudanças de vínculo/identidade que afetam o conjunto de reservas. Usar leituras correntes sob locks, não snapshot anterior. Evitar varredura com locks em tenants não envolvidos; avaliar índices, deadlocks e retry limitado. Não habilitar antes de comprovar que nenhum escritor contorna o protocolo.

Verificar intervalos em UTC em todos os contextos cobertos e bloqueios pessoais; consulta agendada/confirmada ocupa horário. Cancelamento libera conforme #16; ausência/realização respeitam transições existentes. Em reagendamento excluir somente a consulta original identificada por tenant/id, nunca IDs coincidentes de outro tenant. Suspensão ou revogação não devem liberar silenciosamente reserva ativa já assumida; definir política de conciliação e cancelamento seguro com a instituição, sem revelar detalhes ao profissional revogado. Até a política ser aprovada, falhar de forma conservadora quando houver cobertura ambígua. Não prometer coordenação de calendários externos.

Bloqueios pessoais: somente o profissional verificado cria/cancela intervalos externos no escopo global; motivo opcional privado, sem nome de paciente nem detalhes externos exigidos. Conflito ao criar bloqueio sobre consulta ativa, sem cancelamento automático. Definir trilha administrativa específica sem misturar tenants; revisar privacidade antes de ativação.

## 4. Contratos de API e visibilidade (propostos)

Manter rotas atuais de /consultas/contexto, /consultas/horarios, /consultas/gestao, /consultas/calendario, /consultas/:id/reagendar e /disponibilidade/profissionais/:professionalId. Estender por campos/filtros compatíveis de local; servidor valida recurso e tenant. Local deve vir de lista autorizada de locais ativos, com históricos inativos somente quando necessários.

Nova leitura pessoal consolidada sob autenticação de identidade e papel profissional revalidado por recurso, com intervalo de datas limitado, paginação/limite e fuso de apresentação explícito; não confiar em lista de clínicas enviada pelo cliente. Cada compromisso visível exige vínculo, perfil e permissão atuais; não devolver narrativa clínica. Revogação ou troca de sessão invalida respostas e cache, aborta requisições, não persiste agenda sensível em armazenamento local. Abrir atendimento exige selecionar o contexto autorizado e novo token do tenant; não enviar token de um tenant para outro.

Para secretaria/administrador, manter detalhes do contexto autorizado. Fora dele, somente retorno genérico de indisponibilidade ou intervalos ocupados mínimos, quando política/base apropriada estiver definida. Nunca retornar paciente, especialidade, motivo, nome/ID de clínica externa, consulta externa ou identidade de terceiro; impedir enumeração via filtros ou mensagens. Não ampliar autorização de paciente, secretaria ou titular sobre outros contextos. A recusa de sobreposição deve ser genérica e não conter dados externos.

## 5. Entrega C — interface responsiva

Agenda e disponibilidade com seletor de local, cor + rótulo textual, lista diária/semanal, filtros, estado de local não informado e visão pessoal consolidada separada do contexto administrativo. Médico titular pode cadastrar pacientes, agendar, reagendar e configurar horários sem secretária; secretária delegada mantém escopo e permissão de disponibilidade conforme migration 013. Fuso da clínica para grade civil, UTC para comparação, fuso de apresentação identificado. Manter agenda institucional e confirmação #55. Não introduzir autoagendamento pelo paciente além das rotas existentes, nem ampliar prontuário ou financeiro nesta entrega.

## 6. Critérios de aceite e gates

| Cenário | Resultado esperado |
| --- | --- |
| Dois locais no consultório | atribuição correta, filtro e grade específicos |
| Local de outro tenant/inativo | rejeição sem vazamento |
| Consulta antiga sem local | histórico intacto, sem atribuição inventada |
| Reservas simultâneas em locais distintos | no máximo uma reserva sobreposta |
| Reagendamento concorrente, mudança de profissional | versão e locks preservam exclusão de conflitos |
| Dois tenants, médico verificado em ambos | conflito UTC impedido, sem dados de terceiros |
| Vínculo revogado ou identidade suspensa | leitura negada; reservas não liberadas silenciosamente |
| Bloqueio externo e consulta ativa | recusa genérica, sem cancelamento automático |
| Horários adjacentes, fusos/DST | comparação correta em UTC; horários civis inválidos rejeitados |
| Desativação de local com dependência | 409, sem alteração parcial |
| Falha de auditoria/transação | rollback, nenhuma reserva parcial |
| Secretaria e administrador | detalhes do próprio tenant; nada clínico/externo |
| Upgrade 018 -> nova migration | dados, versões, chaves e checksums preservados; recuperação de DDL parcial |
| Navegador 360 px e desktop, teclado | fluxo funcional, foco/labels, sem cache entre contextos |

Etapas: A1 revisar proposta; A2 schema e backend local em PR própria; A3 UI e homologação; B1 ADR detalhada de locks e política global; B2 backend/CI concorrente; C visão consolidada e homologação. Separar o financeiro #22/#23 como próxima entrega obrigatória, usando referências de local autorizadas quando prontas. Não fechar #17/#60 por merge documental. CI MySQL 8 descartável; executar testes de regressão de agenda, disponibilidade, pacientes, profissionais e prontuário. Sem deploy, migration em banco existente, dados reais ou alteração do gate clínico. Decisões pendentes: política de cobertura após revogação, autorização de busy externo, implantação/coexistência de contratos e gestão de DDL/backup. Revisar com responsável antes da implementação global.
