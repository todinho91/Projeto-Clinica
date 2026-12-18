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

## Revisão 56.2-R

Tokens de identidade sem versão são tratados como versão 1 somente enquanto a conta
mantiver essa versão. Suspensão, regularização e reativação invalidam sessões
anteriores. A seleção de clínica e o aceite autenticado revalidam a versão sob
trava na transação. Convites de contas ainda bloqueadas para ativação mantêm o fluxo próprio.

A regularização de legado exige operador diferente do titular, fonte oficial e
justificativa. O registro anterior permanece na auditoria e o novo fica pendente
de verificação independente. Uma inscrição por usuário é admitida no piloto.
Inscrições secundárias exigirão entidade própria, jurisdição e histórico.

A chave compara conselho, jurisdição e número textual. Zeros, separadores e
sufixos são preservados. Somente prefixos explícitos do conselho e da jurisdição
correspondente são removidos para comparação. Legados sem regional confiável
bloqueiam colisões ambíguas até revisão. A trava transacional serializa cadastros
e regularizações concorrentes. Nenhuma capacidade clínica comercial é liberada.

A migration 020 ainda não integrada acrescenta as chaves e a trava. O executor
recusa DDL parcial sem intervenção documentada. Migrations 001–019 permanecem
inalteradas.

## Revisão 56.2-R2

A regularização registra o operador responsável. A verificação posterior de uma
identidade regularizada exige outro operador ativo. A identidade operacional do
titular do consultório é sincronizada na mesma transação, preservando seus IDs,
vínculos e snapshots clínicos históricos. As sessões anteriores são revogadas.

CRP legado sem regional estruturada é comparado pelo número literal e pelos
prefixos explícitos reconhecidos. Zeros e sufixos são preservados. Ausência de
regional em número simples bloqueia reutilização até revisão humana. Prefixos
ambíguos não autorizam classificação automática.

O laboratório usa dois operadores sintéticos, banco recém-criado e verificação
de DATABASE(), VERSION() e @@port pela conexão da API.
