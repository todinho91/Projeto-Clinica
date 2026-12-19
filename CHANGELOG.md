# Changelog

Histórico das entregas integradas ao repositório. A ordem segue as integrações na master. Os números de PR permitem consultar os detalhes e as evidências originais.

## Não publicado

- Planejamento financeiro 56-FIN-A em revisão na ADR-007. Nenhuma funcionalidade financeira foi ativada.

## Entregas integradas

### Calendário profissional — PR #87

- Visões responsivas de dia, semana, mês e lista, linha do tempo, detalhes e filtros recolhíveis.
- Relógio com nomes de fuso dinâmicos e IANA preservado na lógica. Homologação visual e CI pós-merge #234 aprovados.


### Identidade profissional — PR #85

- Cadastro estruturado de Psicologia/CRP e Medicina/CRM, verificação manual e capacidades por vínculo.
- Correções de revogação de sessões, regularização de identidades legadas e isolamento administrativo.
- Migration 020 acrescenta estruturas de identidade e preserva registros legados sem classificação automática.
- Uma inscrição por usuário no piloto. Capacidades clínicas específicas e lançamento comercial permanecem pendentes.

### Agenda multilocal — PRs #82, #83 e #84

- ADR-005, disponibilidade e consultas por local, bloqueios e agenda consolidada.
- Calendários e lista responsivos, identificação de unidades e conversão de fuso.
- Proteção transacional contra conflitos e preservação de disponibilidade na reativação de locais.
- Migration 019 adiciona referências multilocais sem atribuir locais automaticamente aos registros anteriores.

### Vitalis Profissional e prontuário experimental — PRs #72 a #81

- Arquitetura e implementação experimental do prontuário versionado, interface e refinamentos de edição, finalização e adendos.
- Proteção criptográfica, auditoria e controles de autorização clínica.
- Consultório próprio, locais, especialidades, indicadores e secretaria opcional.
- Migrations 016–018 introduzem registros versionados, criptografia e eventos criptográficos. O uso clínico comercial permanece bloqueado.

### Pacientes e segurança — PRs #63 e #69 a #71

- PR #63 — prevenção de duplicidades de pacientes.
- PRs #69 a #71 — identificação administrativa e tratamento de contato compartilhado.
- Restrição do acesso clínico por vínculo e papel, com isolamento entre clínicas.

### Agenda e confirmação — PRs #61, #64 e #65

- Agendamento, calendário, confirmação e fluxos de pacientes.
- As integrações e revisões posteriores ampliaram a segurança e a agenda multilocal.

### Fundação profissional e institucional — PRs #45 a #54

- Painéis, provisionamento de clínicas, convites, profissionais, especialidades, disponibilidade e cadastro de pacientes.
- Estrutura multi-tenant e controles de acesso administrativos.

## Manutenção

Registrar novas entregas na seção Não publicado e mover os itens após integração. Documentar migrations novas, limitações, correções de segurança e pendências relevantes sem publicar informações sensíveis.
