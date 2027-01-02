# UI-01-R2-B — Azul clínico premium

Base aprovada `8fa3a49af6556af138f4f6215151642673b85e1e`.

A camada compartilhada `css/premium-workspace.css` e `js/premium-workspace.js` acrescenta cabeçalhos ilustrados, navegação agrupada, ajuda e guias. As páginas mantêm formulários, identificadores e chamadas existentes. Login e entrada direta permanecem intactos. O menu usa as capacidades já calculadas pelo sistema. O acesso financeiro continua condicionado à confirmação da API no ambiente sintético. Bloqueios e locais apontam para seções existentes. As seções financeiras usam as abas existentes com fragmentos de URL.

## Guias

O guia destaca elementos presentes e visíveis. Não aciona controles de negócio. O painel não modal permite continuar a navegação. Escape dispensa o guia. Ajuda permite reabertura. A chave local contém identificadores numéricos de usuário e consultório, papel, módulo e versão. Somente a preferência de conclusão ou dispensa é gravada. Se o armazenamento falhar, a aplicação continua utilizável. A preferência não sincroniza entre navegadores ou dispositivos e pode ser apagada. Ela não concede autorização.

## Preservação

O financeiro mantém as APIs, cálculos, gráficos e fluxos existentes, inclusive donut por modalidade e reconhecimento explícito. Não há série temporal fabricada. O prontuário mantém seus controles experimentais e sua política de segurança. As migrations 001–021 e o backend não são alterados. Nenhum pagamento real é ativado.

## Evidências

A CI UI-01-R2-B utiliza MySQL 8 descartável, Node 22 e Chromium autenticado. O teste registra capturas desktop e mobile, vídeo, resultados de responsividade, axe, erros e tempos de carregamento do login sob CPU 4x. A regressão existente continua nos demais jobs. Os resultados devem ser consultados na execução correspondente ao SHA final. A avaliação de leitor de tela e desempenho no notebook físico depende de homologação humana. Capturas não comprovam aprovação visual.

## Homologação Ubuntu

```bash
git fetch origin feat/vitalis-ui-modernization
git switch feat/vitalis-ui-modernization
git pull --ff-only origin feat/vitalis-ui-modernization
nvm use 22
bash scripts/vitalis-homologar-ui-01.sh "$(git rev-parse HEAD)" preenchido
```

O script exige MySQL 8 local e cria um banco descartável próprio. Não reutiliza um banco existente. Use `vazio` para o cenário vazio. Abra http://127.0.0.1:5500/ e encerre com Ctrl+C para limpeza. Não utilize dados reais.

PR em rascunho. Sem merge, deploy ou ativação comercial.
