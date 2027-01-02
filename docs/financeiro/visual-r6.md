# Homologação visual 56-FIN-B3-R6

O cabeçalho financeiro usa o mesmo glifo bi-heart-pulse-fill já empregado no login e no painel. O SVG local contém a licença do Bootstrap Icons 1.11.3. O favicon permanece o PNG compartilhado com essas telas. A rolagem usa o azul e o fundo do padrão existente, com suporte à propriedade scrollbar-color e aos pseudo-elementos WebKit. Sistemas com barras sobrepostas ou cores forçadas podem usar a aparência nativa.

## Ubuntu

Em uma cópia do repositório, com Node 22, MySQL 8 descartável e os pré-requisitos do script instalados, selecione o SHA completo informado na entrega:

```bash
git fetch origin feat/vitalis-56-fin-b3
SHA=COLE_O_SHA_COMPLETO_DA_ENTREGA
git switch --detach "$SHA"
git rev-parse HEAD
bash scripts/vitalis-homologar-56-fin-b3.sh "$SHA"
```

O script pede acesso ao MySQL local e cria exclusivamente o banco de homologação se ele ainda não existir. Não use servidor de produção. Mantenha o terminal aberto. Em outro terminal:

```bash
ss -ltn '( sport = :3000 or sport = :5500 )'
curl -I http://127.0.0.1:5500/login.html
google-chrome http://127.0.0.1:5500/login.html
```

Use somente o arquivo acesso.txt cujo caminho aparece no terminal da instância ativa. Não reutilize arquivos de execuções anteriores nem compartilhe seu conteúdo. Se houver portas ocupadas ou banco existente, identifique a instância responsável antes de agir. Ctrl+C no terminal original encerra os serviços e remove o banco criado pelo script.

Entre como titular, selecione o consultório e abra Financeiro. Compare o coração do cabeçalho com o painel e confira o favicon. Verifique a barra azul na página e no histórico de uma obrigação que precise de rolagem. Teste as abas por teclado e em tela estreita. Confira os meios e estados de simulação, os valores após baixas e estornos e o reconhecimento explícito das operações pendentes. A aparência de barras sobrepostas depende do sistema operacional.
