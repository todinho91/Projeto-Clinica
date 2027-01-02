# VITALIS UI-01-R2-A

Base de análise: `7c018bd4741e7b88eb12eba25f75e15e8e7af1d2`. Proposta exclusiva de prototipação. O login aprovado e a entrada direta permanecem intocados. Nenhum arquivo da aplicação é alterado nesta etapa.

## Demonstração

Abra `index.html` diretamente no navegador. Escolha A ou B na barra de demonstração, navegue pelos módulos e use Ajuda para rever o guia. A troca de perfil e consultório simula contextos exclusivamente nesta prévia. Os dados e permissões são exemplos, sem conexão com a API. A navegação não executa operações.

- A · Azul clínico: continuidade com a identidade azul, cartões de maior profundidade e ilustração vetorial contextual.
- B · Verde mineral: superfície clara, composição mais plana e acentos verde-petróleo. O símbolo Vitalis e a rolagem azul permanecem.
- As imagens SVG são maquetes de composição, não capturas do navegador. Os arquivos foram desenhados originalmente para esta proposta. `make-previews.py` gera as maquetes estáticas.

## Comparação com UI-01-R1

A tela existente de Meu consultório contém boas-vindas, quatro indicadores, atalhos e formulários de locais. A proposta reorganiza essa informação em banner ilustrado, cartões hierarquizados, atalhos e próximo atendimento quando houver dados autorizados. A comparação usa a estrutura do HTML da base. As maquetes não representam uma captura fiel da versão anterior. No financeiro, manter os cálculos e contratos existentes e representar valores monetários, legendas e distribuição com alternativas textuais. Não inventar série temporal quando a API não a fornece.

## Escopo das telas

| Tela | Proposta para implementação após aprovação |
|---|---|
| Meu consultório | Banner, indicadores reais, atalhos autorizados e locais em seção própria |
| Painel profissional | Próximo atendimento autorizado e resumo da rotina |
| Agenda | Estado textual e visual, avaliar dia, semana e mês conforme contratos existentes |
| Pacientes | Filtros, tabela adaptável, máscaras existentes e estados vazios |
| Prontuário | Identificação, histórico e registros separados, acesso experimental preservado |
| Financeiro | Indicadores existentes, comparação com escala e legendas, distribuição com valores e alternativa para totais zero ou negativos |
| Cobranças e pendências | Estados claros e reconhecimento explícito preservado |
| Relatórios | Período e contexto visíveis |
| Especialidades, disponibilidade, bloqueios e locais | Listagens e formulários organizados por tarefa |

## Planejamento do onboarding

Criar um componente independente de domínio. Cada guia declara versão, módulo, identificadores de elementos e textos em português. Após autenticação e renderização dos elementos autorizados, filtrar etapas inexistentes, ocultas, desabilitadas ou sem permissão. Nunca buscar dados de outro contexto. O guia não chama endpoints de mutação nem aciona controles de negócio.

O destaque e o painel acompanham o elemento por posição e rolagem. Usar painel não modal com título acessível, progresso anunciado, foco visível, retorno de foco, Escape para fechar e botões Anterior, Próximo, Pular e Concluir. No celular, reposicionar para caber na área visível. Respeitar prefers-reduced-motion. Não bloquear a navegação normal. Reabrir pelo botão Ajuda e oferecer explicações contextuais dos controles e estados.

Persistência local proposta após aprovação. Usar identificadores opacos já disponíveis de usuário, perfil e consultório, módulo e versão na chave, sem nomes, dados clínicos, financeiros, credenciais ou tokens. Guardar apenas concluído ou dispensado. Limpar estado em memória ao trocar sessão ou consultório. Se armazenamento estiver indisponível, manter uso normal e estado temporário. O registro é uma preferência local, nunca prova de autorização. A conclusão não sincroniza entre dispositivos e pode ser apagada pelo navegador. Se identificadores adequados não estiverem disponíveis, usar somente memória até revisão técnica. O protótipo usa identidades sintéticas e chave própria de demonstração.

## Verificação e limites

Nesta etapa somente a sintaxe JavaScript foi verificada com Node. O ambiente não dispõe de binário Chromium funcional para capturas ou testes automatizados de navegador. As maquetes são ilustrações vetoriais. Não há resultado novo de axe, leitor de tela, desempenho físico ou regressão de aplicação. Os resultados anteriores pertencem ao SHA R1.

Para UI-01-R2-B, após aprovação explícita, executar regressão backend e frontend, login, permissões e isolamento, financeiro com idempotência e reconhecimento, primeiro acesso por módulo, dispensa, conclusão, reabertura e troca de contexto. Validar elementos indisponíveis, teclado, leitores de tela, movimento reduzido, resoluções e desempenho. Testar ausência de mutações clínicas e financeiras pelo tour. Usar MySQL 8 descartável e dados sintéticos. Capturar antes e depois reais com a mesma sessão sintética. Preservar migrations 001–021 e restrições clínicas. Não habilitar pagamentos reais.

## Aprovação solicitada

Escolher A ou B e indicar ajustes antes da implementação definitiva. PR #93 permanece em rascunho. Sem merge, deploy ou ativação comercial.
