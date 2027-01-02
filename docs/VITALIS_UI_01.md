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

## UI-01-R1

A entrada `index.html` encaminha para o login existente. A página pública anterior foi removida. O formulário mantém o fluxo de autenticação e o controle de senha existentes.

Em `js/financeiro.js`, a apresentação de `/resumo` usa colunas comparativas e um anel por meio de pagamento, com legendas e valores em centavos inteiros. O anel é omitido quando há valores líquidos negativos ou total nulo. O saldo do período recebe destaque e mantém-se separado do saldo acumulado. O resumo não fornece série temporal agregada completa. Uma evolução futura requer contrato específico de série por data e corte transacional; não se agregam páginas parciais de movimentos.

O cenário preenchido valida primeiro o cenário A (caixa R$ 100, receitas R$ 180, despesas R$ 80, a receber R$ 20, a pagar R$ 0, corte 7). Em seguida acrescenta obrigações previstas sintéticas de R$ 40 a receber e R$ 60 a pagar. Assim, a tela inicial demonstra R$ 100 de caixa, R$ 60 a receber e R$ 60 a pagar. Baixas permanecem na data corrente por política de efetivação. Não se fabricam baixas retroativas.

O teste UI-01-R1 cria sessões reais dos cinco perfis sintéticos e registra telas autorizadas, acessibilidade automatizada, dimensões e tempos de navegação. A comparação financeira utiliza a mesma base sintética na versão anterior. Os resultados de acessibilidade global precisam de revisão dos achados registrados no JSON; testes automatizados não cobrem leitores de tela. Os tempos sob limitação de CPU não equivalem a medições em equipamento físico.
