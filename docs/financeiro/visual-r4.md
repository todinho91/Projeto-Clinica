# Financeiro R4

A interface usa CSS e SVG locais, sem biblioteca visual adicional. O resumo e as barras usam os valores em centavos retornados pela API sintética no mesmo corte transacional. A distribuição mostra o valor líquido por meio. Barras negativas usam a magnitude visual e mantêm o sinal no valor textual.

A API atual fornece cortes por período e movimentos em ordem crescente. Por isso a seção do painel é intitulada “Movimentações do período” e apresenta a primeira página, com acesso ao relatório paginado. Uma série temporal ou ordenação das movimentações mais recentes exigiria contrato adicional e fica para avaliação futura. Não há valores simulados nos indicadores.

As modalidades de cobrança são simulações locais temporárias. A confirmação simulada não efetua cobrança nem baixa. O reconhecimento financeiro continua explícito e protegido pelo servidor.

## Homologação no Ubuntu

Na branch da PR, confira o SHA completo publicado no relatório antes de iniciar.

```bash
git fetch origin feat/vitalis-56-fin-b3
git switch feat/vitalis-56-fin-b3
git pull --ff-only origin feat/vitalis-56-fin-b3
git rev-parse HEAD
bash scripts/vitalis-homologar-56-fin-b3.sh "$(git rev-parse HEAD)"
```

Abra http://127.0.0.1:5500/login.html. Use somente as credenciais sintéticas indicadas pelo script. A API usa a porta 3000. Ctrl+C encerra os processos e remove somente o banco descartável criado pelo script.

O MySQL 8 deve ser local e descartável. O diagnóstico informa log_bin e log_bin_trust_function_creators. Com binlog ativo e confiança desabilitada, a criação de triggers pode falhar com erro 1419. Prefira iniciar uma instância descartável com `--log-bin-trust-function-creators=1`. Em servidor compartilhado, solicite avaliação ao DBA. Se o DBA autorizar uma mudança temporária, registre o valor global original e restaure exatamente esse valor ao terminar. O script não altera variáveis globais nem concede privilégios.

Os logs de instalação, migrations, API e web ficam no diretório informado pelo script. A senha sintética é removida no encerramento. Verifique especialmente migrations.log em caso de falha.

## Verificação visual

Confira as seções financeiras em 360, 390, 768, 1024, 1366 e 1920 pixels. Navegue por teclado, abra e feche um formulário com Escape, confira o foco visível e valide o reconhecimento explícito de um resultado. Os testes integrados capturam o antes da R3 e o depois usando a mesma API e dados sintéticos descartáveis. A aprovação visual final continua pendente de homologação pelo proprietário.
