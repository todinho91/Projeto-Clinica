# Vitalis UI-01

A camada compartilhada `css/vitalis-ui.css` padroniza superfícies, navegação, foco, controles e apresentação financeira. As páginas mantêm seus estilos específicos e carregam a camada compartilhada por último. A marca utiliza o coração com traçado existente. Os estados financeiros e gráficos continuam alimentados pelos dados da API existente.

## Homologação local no Ubuntu

Na branch da PR, com Node.js 22 e MySQL 8 disponíveis:

```bash
git fetch origin feat/vitalis-ui-modernization
git switch feat/vitalis-ui-modernization
git pull --ff-only origin feat/vitalis-ui-modernization
SHA=$(git rev-parse HEAD)
bash scripts/vitalis-homologar-ui-01.sh "$SHA" preenchido
```

Para um cenário sem movimentos, use `vazio` no último comando. Siga as instruções exibidas para conexão ao MySQL e acesse o endereço informado. O script exige um banco descartável inexistente, cria dados e credenciais sintéticos e informa o caminho do arquivo de credenciais. Encerre com Ctrl+C para limpar os recursos criados. Não utilize credenciais ou bancos de produção. O script não altera configurações globais do MySQL.

## Evidências e limites

O job `vitalis-ui-01` executa os cenários descartáveis, testes Chromium integrados, verificação de acessibilidade financeira, navegação e resoluções responsivas. Inclui verificação básica no Firefox, limitação de CPU por CDP e tempos de navegação da tela de login. Os artefatos da CI incluem capturas antes/depois dos 24 templates em desktop e celular, captura financeira autenticada e observações JSON. As capturas comparativas dos templates desativam JavaScript para representar também páginas de outros papéis sem criar sessões privilegiadas. Elas não substituem a homologação interativa de cada perfil.

A validação automatizada de acessibilidade não substitui avaliação com leitor de tela. Tempos de CI não representam garantias para equipamentos com 4 GB de RAM. Não há mudanças de API, regras financeiras ou esquema nesta etapa. A publicação permanece sujeita à auditoria e homologação visual.
