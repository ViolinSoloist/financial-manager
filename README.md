# Organiza

Aplicação web de gestão financeira pessoal desenvolvida em HTML, CSS e TypeScript, sem framework de interface. O sistema adota uma arquitetura *local-first* com validação e persistência em `localStorage`, oferecendo suporte opcional a autenticação Google e sincronização em nuvem via Firebase.

## Visão geral

O Organiza é uma ferramenta em português voltada ao uso individual, com foco em legibilidade, clareza na apresentação de valores e baixa carga cognitiva. A interface possui layout adaptativo para desktop e dispositivos móveis.

O sistema controla:

- receitas e despesas dinâmicas;
- receitas e despesas fixas (recorrentes e únicas);
- saldos disponíveis e reserva de emergência;
- investimentos com controle de instituição, principal aplicado e rendimentos;
- metas e orçamentos por categoria;
- análises e resumos periódicos.

## Funcionalidades

### Início
- Resumo consolidado do período atual.
- Indicadores de saldo, fluxo financeiro e compromissos.
- Atalhos para registro rápido de entradas e saídas.

### Transações
- Exibição restrita a lançamentos efetivados (`settled`), sem registro de datas ou horários futuros.
- Agrupamento diário com navegação por mês.
- Painel lateral com resumo mensal (entradas, saídas e saldo), filtros (`Todos`, `Entradas`, `Saídas`) e navegação rápida por dia.
- Edição de lançamentos dinâmicos e remoção de registros.

### Mensalidades (Compromissos)
- Centralização do status de pagamento e recebimento (**Pago / Recebido**, **Pendente** ou **Encerrada**) e contagem de prazos.
- Suporte a cinco categorias de compromisso:
  - **Assinaturas:** geram lançamentos automáticos idempotentes na data do ciclo como pagos.
  - **Contas:** recorrentes com data de validade (`expiresOn`), baixadas manualmente.
  - **Ganhos fixos:** geração automática opcional (`autoGenerate`) ou controle manual por ciclo.
  - **Pagamentos únicos:** despesas pontuais agendadas.
  - **Recebimentos únicos:** receitas pontuais agendadas.
- Confirmação de pagamento ou recebimento via popover ancorado, permitindo registrar no instante atual ou informar data e horário específicos (não futuros).
- Antecipação ou desmarcação de ocorrências automáticas sem duplicidade no ciclo.
- Cálculo de equivalente mensal para projeção de receitas, despesas e saldo fixo.

### Análises, Orçamentos e Investimentos
- **Análises:** distribuição e acompanhamento da movimentação financeira mensal.
- **Orçamentos:** definição e monitoramento de limites de gastos por categoria.
- **Investimentos e Reserva:** separação explícita entre saldo disponível, reserva de emergência e investimentos (principal e rendimento).

## Arquitetura e stack

- **Frontend:** HTML5, CSS3 e TypeScript (ES Modules, sem framework de UI).
- **Build e servidor de desenvolvimento:** Vite.
- **Persistência local:** `localStorage` com validação de schema e versionamento (`v1` para transações, `v2` para compromissos fixos).
- **Sincronização (opcional):** Firebase Authentication (provedor Google) e Cloud Firestore, carregados sob demanda com isolamento por usuário (`UserScopedStorage`) e tela dedicada para resolução manual de conflitos.

### Estrutura de diretórios

```text
src/
├── domain/                 # Tipos de domínio, regras de negócio e cálculos puros
├── storage/                # Repositórios, validação e persistência em localStorage
├── sync/                   # Sincronização Firebase, migração legada e conflitos
├── dashboard-page.ts       # Página Início
├── transaction-page.ts     # Página Transações (apenas realizados)
├── fixed-templates-page.ts # Página Mensalidades (compromissos e baixa)
├── analytics-page.ts       # Página Análises
├── budget-page.ts          # Página Orçamentos
├── investment-page.ts      # Página Investimentos e Reserva
├── demo-data-page.ts       # Gerador de dados de exemplo (ambiente dev)
├── routes.ts               # Roteamento client-side via hash
└── main.ts                 # Inicialização, autenticação e navegação
```

## Build, testes e verificação

Pré-requisitos: Node.js 18+ e npm.

```bash
# Instalação das dependências
npm install

# Servidor de desenvolvimento
npm run dev

# Build de produção e checagem de tipos
npm run build

# Somente checagem de tipos (TypeScript)
npm run typecheck

# Execução da suíte de testes
npm test

# Execução de um arquivo de teste específico
npm test -- src/domain/calculations.test.ts

# Execução de testes em modo watch
npm run test:watch
```

> Lint não configurado neste repositório.

Sem variáveis de ambiente do Firebase configuradas, a aplicação opera integralmente em modo local no navegador. O build de produção gera arquivos estáticos em `dist/`, compatíveis com qualquer serviço de hospedagem estática.

## Configuração opcional do Firebase

Para habilitar login com Google e sincronização entre dispositivos:

1. Crie um projeto no [Firebase Console](https://console.firebase.google.com/).
2. Em **Authentication**, habilite o provedor **Google**.
3. Crie um banco **Cloud Firestore** com regras de segurança que restrinjam leitura e escrita ao próprio usuário autenticado (`request.auth.uid == userId`).
4. Adicione os domínios de desenvolvimento e produção em **Authentication → Settings → Authorized domains**.
5. Crie um arquivo `.env` na raiz do projeto contendo as variáveis `VITE_FIREBASE_*` esperadas por `src/firebase-config.ts`.

Não versione arquivos `.env` nem credenciais privadas; confirme que `.env` está listado no `.gitignore` antes de publicar o repositório.

## Convenções de projeto

- Textos de interface, rótulos, mensagens de validação e terminologia financeira em português.
- Separação explícita entre registros financeiros fixos e dinâmicos.
- Cálculos baseados em valores monetários inteiros (centavos) e percentuais explícitos, evitando arredondamentos implícitos.
- Incrementos de código pequenos, verificáveis por `typecheck` e testes automatizados.

## Licença

Defina aqui a licença aplicável ao repositório (por exemplo, `MIT`).