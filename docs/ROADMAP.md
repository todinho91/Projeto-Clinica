# Roadmap Vitalis

O roadmap descreve o estado observado na master após a PR #85. A classificação de uma funcionalidade como implementada indica presença no código. Homologação e autorização comercial são decisões separadas.

## Implementadas

- Vitalis Profissional com consultório próprio, locais, especialidades e secretaria opcional.
- Identidade estruturada de Psicologia e Medicina, verificação manual e gestão de sessões.
- Cadastro administrativo de pacientes, prevenção de duplicidades, agenda multilocal, disponibilidade e confirmações.
- Contextos institucionais e gestão de vínculos do Vitalis Clínica.

## Homologadas em ambiente sintético

- Fluxos profissionais e administrativos, agenda multilocal e responsividade nas homologações anteriores.
- Identidade CRP/CRM, verificação, suspensão, reativação e novo login na etapa 56.2.
- A homologação relatada cobre cenários específicos. Não substitui validação comercial ou jurídica.

## Experimentais

- Prontuário versionado com rascunho, finalização, adendos e histórico autorizado.
- Criptografia e auditoria em ambiente sintético controlado. Uso com dados reais permanece bloqueado.

## Em planejamento

1. Consolidar o Vitalis Profissional para médicos e psicólogos.
2. Calendário modernizado na etapa 56-UX-A, com nomes de fuso amigáveis e identificador IANA preservado. Aguardando auditoria e homologação visual antes da integração.
3. Desenvolver o financeiro do profissional, incluindo recebimentos, despesas, estornos, caixa e relatórios por local, separado do faturamento SaaS.
4. Evoluir capacidades clínicas específicas por profissão após definição dos requisitos de segurança e guarda.
5. Expandir o Vitalis Clínica e avaliar aplicativos profissionais e de pacientes com contratos de autorização próprios.

## Pendentes de aprovação

- Liberação comercial, gestão comercial de chaves, operação segura e requisitos jurídicos e profissionais.
- Integrações oficiais de verificação profissional, inscrições secundárias e documentação específica.
- Capturas públicas verificadas com dados sintéticos, em desktop e celular.

Consulte a [direção de produto](roadmap-profissional-first.md) e os [ADRs](adr/ADR-006-identidade-e-capacidades-profissionais.md) para decisões e limites. Cada nova PR deve avaliar a atualização de README, changelog, roadmap, ADRs e imagens quando a entrega justificar. Use apenas capturas sintéticas revisadas, sem dados pessoais, credenciais ou detalhes do ambiente privado.
