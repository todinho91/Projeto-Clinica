# ADR-006 — Identidade e capacidades profissionais

## Contexto

O cadastro anterior aceitava textos livres para profissão e conselho. Psicologia e Medicina compartilham a plataforma e os limites por consultório. Um registro sintaticamente válido não comprova inscrição ativa.

## Decisão

Usar códigos PSICOLOGIA e MEDICINA, associados a CRP e CRM. CRP utiliza regional de 01 a 24, separada de UF. CRM utiliza UF brasileira. A inscrição é texto e preserva zeros e sufixos. A validação é sintática e conservadora. A consulta à fonte oficial é manual por operador autorizado.

O operador registra fonte, situação, justificativa e identificação do registro em histórico transacional. A suspensão revoga sessões de identidade e de clínica. A reativação exige nova verificação e não recupera tokens antigos.

A autorização combina identidade verificada, papel, vínculo e titularidade. Capacidades clínicas específicas permanecem indisponíveis. O prontuário experimental conserva seus controles próprios.

## Alternativas

Textos livres não permitem validar combinações. Produtos separados duplicariam controles de isolamento. Verificação automática exigiria integração oficial e não faz parte desta entrega.

## Legado e riscos

A migration 020 mantém os campos antigos e deixa o código canônico nulo. Consultórios existentes preservam seus vínculos. Novos consultórios exigem identidade estruturada e verificada. Registros legados ambíguos precisam de revisão manual antes de habilitar novas capacidades. Não há classificação automática. A revisão e eventual retificação de identidades legadas exigem procedimento próprio.

O DDL do MySQL não é transacional. A migração interrompe a retomada se detectar alterações parciais. Validar backup e investigar o schema antes de qualquer recuperação.

## Fontes e limites

CFP: https://site.cfp.org.br/cfp/sistema-conselhos/conselhos-pelo-brasil/
Cadastro oficial: https://cadastro.cfp.org.br/
CFM: https://portal.cfm.org.br/busca-medicos

Sem título de especialista ou e-Psi como requisito geral. RQE, documentação clínica específica, KMS comercial e conformidade jurídica exigem etapas próprias.
