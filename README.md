# Vitalis

<p align="center"><img src="img/icons8-blue-heart-96.png" alt="Coração azul do Vitalis" width="72"></p>

[![Backend CI](https://github.com/todinho91/Projeto-Clinica/actions/workflows/backend-ci.yml/badge.svg?branch=master)](https://github.com/todinho91/Projeto-Clinica/actions/workflows/backend-ci.yml)

O Vitalis é uma plataforma de gestão de atendimentos voltada inicialmente a profissionais de saúde autônomos. O **Vitalis Profissional** prioriza a autonomia do titular, com secretaria opcional. O **Vitalis Clínica** preserva a gestão institucional existente e está previsto como frente de expansão.

## Estado do produto

| Área | Estado no código |
| --- | --- |
| Identidade profissional | Cadastro de Psicologia/CRP e Medicina/CRM, verificação manual auditada e suspensão de sessões |
| Consultório | Espaço próprio, locais, especialidades e delegação administrativa |
| Pacientes e agenda | Cadastro administrativo, prevenção de duplicidades, disponibilidade, consultas, confirmações e agenda multilocal |
| Prontuário | Backend e interface experimentais, versões e adendos, criptografia e auditoria; uso sintético controlado |
| Financeiro | Planejado para o MVP profissional; sem operação financeira disponibilizada nesta entrega |
| Clínica institucional | Contextos, vínculos e fluxos administrativos existentes; expansão planejada |

O prontuário é experimental e permanece bloqueado para uso comercial. A implementação criptográfica usa provedor sintético de testes. Os fluxos específicos de documentação clínica por profissão e a operação comercial exigem validação adicional. Não utilize dados reais de pacientes.

## Arquitetura e segurança

A aplicação usa HTML, CSS e JavaScript no navegador, API Node.js com Express e MySQL 8. O backend usa JWT e verifica contexto, vínculo, papel e versão de sessão. Consultórios e clínicas são contextos segregados; um local físico pertence ao contexto e não cria um tenant. A secretaria recebe permissões administrativas delegadas e revogáveis, sem acesso clínico por esse papel.

O prontuário experimental mantém versões, autoria, auditoria e proteção criptográfica AES-256-GCM. As chaves de teste não substituem uma solução comercial de gestão de chaves. A disponibilidade de uma tela ou o sucesso do CI não certificam segurança ou conformidade jurídica. Consulte os ADRs antes de alterar controles de acesso ou criptografia.

## Estrutura

- `*.html`, `css/`, `js/` e `img/` — interface web e identidade visual.
- `backend/node modules/` — API, configuração, scripts e testes Node.js.
- `backend/database/migrations/` — migrations numeradas do MySQL.
- `docs/adr/` — decisões de arquitetura.
- `scripts/` — procedimentos auxiliares de homologação.
- `.github/workflows/` — integração contínua.

## Desenvolvimento local isolado

Pré-requisitos

- Git, Node.js 22 e npm.
- MySQL 8 em instância exclusiva de desenvolvimento sintético.
- Python 3 para servir os arquivos estáticos, se não houver servidor estático local.

Na raiz do clone, instale as dependências e prepare a configuração local:

```bash
cd "backend/node modules"
npm ci
cp .env.example .env
```

Edite apenas o `.env` local. Configure `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_DATABASE`, `JWT_SECRET` (ao menos 32 bytes), `PORT` e as chaves locais de CPF indicadas no exemplo. Configure origens explícitas em `CORS_ORIGINS` e `APP_PUBLIC_ORIGIN`. Para seed sintético, configure `SEED_PASSWORD` localmente. Nunca versione credenciais ou reutilize bancos de homologação existentes.

**Somente em um banco novo e descartável**, criado e conferido pelo operador para dados sintéticos, a partir do diretório do backend:

```bash
npm run db:migrate
npm run db:seed
npm start
```

Esses comandos alteram o banco configurado. Confira a conexão e o nome do banco antes de executar. Veja [a documentação do banco](backend/database/README.md) para preparação e limites. A API inicia por padrão em `http://localhost:3000/api`.

Em outro terminal, na raiz do repositório, sirva a interface:

```bash
python3 -m http.server 5500 --bind 127.0.0.1
```

Abra `http://127.0.0.1:5500/index.html`. O cliente usa a API local na porta 3000 por padrão. Ajuste a configuração local se usar outra porta.

## Testes e homologação

No diretório `backend/node modules`:

```bash
npm test
npm run check:secrets
npm audit --audit-level=high
```

O CI também executa integrações MySQL e cenários de navegador em ambientes sintéticos. Testes de integração têm habilitação explícita e podem alterar o banco de teste. Consulte os scripts em `package.json` e o [workflow](.github/workflows/backend-ci.yml) antes de executá-los. Não aponte testes ou migrations para bancos persistentes.

Para homologação visual, use um ambiente isolado com dados fictícios e confira login, identidade profissional, consultório, agenda e limites de acesso da secretaria em desktop e celular. Os roteiros do diretório [scripts](scripts/) devem ser revisados antes da execução. Registre SHA, resolução e resultados. A homologação experimental não autoriza uso comercial.

## Decisões e evolução

- [ADR-001 — Consultório como tenant](docs/adr/ADR-001-consultorio-profissional-como-tenant.md)
- [ADR-002 — Identificação de pacientes](docs/adr/ADR-002-identificacao-clinica-paciente.md)
- [ADR-003 — Prontuário versionado](docs/adr/ADR-003-prontuario-clinico-versionado.md)
- [ADR-004 — Proteção criptográfica](docs/adr/ADR-004-protecao-criptografica-prontuarios.md)
- [ADR-005 — Agenda multilocal](docs/adr/ADR-005-agenda-multilocal.md)
- [ADR-006 — Identidade profissional](docs/adr/ADR-006-identidade-e-capacidades-profissionais.md)
- [Changelog](CHANGELOG.md) · [Roadmap](docs/ROADMAP.md) · [Direção profissional primeiro](docs/roadmap-profissional-first.md)

## Créditos

Projeto mantido por João Paulo Gabriel da Silva ([todinho91](https://github.com/todinho91)). O histórico de contribuições está disponível nos commits do repositório.

## Documentação contínua

Cada PR deve avaliar a atualização do README, do changelog, do roadmap, dos ADRs e das capturas afetadas. Documente o que foi implementado e validado. Capturas públicas exigem dados sintéticos e revisão para remover dados pessoais, segredos e detalhes privados do ambiente.
