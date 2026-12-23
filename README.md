O objetivo desse gestor financeiro em português personalizado que atenda às necessidades do cliente.

Grande parte das especificações estão a seguir. Algumas delas explicam como devem ser implementadas, outras não. Não há teste de sinergia ou compatibildade entre todas as idealizaçãos, cabe a você pensar e organizar todas estas coisas a seguir antes de implementar.

Além disso, qualquer outra funcionalidade ou ideia que você achar que combine, seja bom, faltou algo assim, se seguir os requisitos principais do cliente, integre também.

### Objetivo do sistema
O Cliente quer ter um controle melhor e mais intuitivo dos gastos de diferentes fontes, podendo ser fixo (aluguel, imposto, condomínio, etc) e dinâmico (passeio, encomenda, shows, etc) e do que sobra após os ganhos, que também são de diferentes fontes sendo elas fixas e dinâmicas.

### Forma de disponibilização do sistema
Não há preferência no acesso do sistema pelo celular ou computador, mas ele deve ser possível de acessar por ambos dispostivos, futuramente adaptando-se para Tablet também. Um dos requisitos é que seja possível atualizar diariamente. Juntando esses aspectos, a logística que parece ser a mais própria é desenvolver um Progressive Web App, com login e armazenamento do Firebase, permitindo sincronização entre dispostivos caso mudanças sejam feitas em um, uso único para cada usuário (como o sistema é para um cliente apenas, não é necessário ser possível de ser utilizado por inúmeros usuários, apenas alguns, mas está sujeito a mudanças futuramente), e atualizações automáticas, por parte do desenvolvedor e do cliente, que seria apenas usar o app normalemnte, ao invés de utilizar desenvolvimento .apk para android.

### Funcionalidade(s) principal(is)
* Principal (requesito crucial), adicionar (e remover) gastos e ganhos:

Como dito anteriormente, é esperado que se possa adicionar ganhos e gastos de diferentes fontes, fixos e dinâmicos. Os gastos fixos. A diferença entre eles, é que dinâmicos são adicionados manualmente, apenas para manter controle deles. Os fixos, por serem fixos, podem ter propriedades mais úteis, como adicionar com qual frequência eles devem ser pagos (diariamente, semanalmente, mensalmente, semestre, anual, etc) e sempre mostrar, pendente para pagamento ou "pagamento realizado por enquanto", não com estas palavras, mas apenas como exemplo. Adicionar gastos e ganhos é importante para poder ter controle centralizado e uma visualização intuitiva das financas, quanto entra, quanto sai, e isso será usado  em outras funcionalidades, que serão explicadas a seguir.

Acho interessante também não tratar todo dinheiro disponível (adicionar quanto dinheiro o cliente tem é opcional) como possível de usar. Então seria interessante pegar herança da classe de investimento (se tiver, se não tiver tudo bem mas estou falando apenas para você entender) e ter uma reserva de emergência (rendimento pode ser de 0% ou não), que idealmente não deve ser possível de utilizar. Isso será explicado melhor na frente.

* Análise estatística:

Como terá bastante dado financeiro e também o cliente faz investimentos e gostaria de fazer análises etc, e informações de quanto sai e quanto entra, por exemplo, seria interessante ter uma funcionalidade extra, de fazer análises estatisticas principais, por exemplo mas não limitado a: montante total de rendimento, isso só que visualizado ao longo dos meses, mesma coisa mas para gastos (total e ao longo do tempo), tendências com base nas coisas passadas e presentes, etc. Seria interessante também poder adicionar etiquetas ou de alguma forma marcar certos dias específicos num gráfico (ou em um lugar que indiretamente acabe mostrando no gráfico também). Por exemplo, se numa análise ao longo dos meses, tiver um pico de gastos, seria bem interessante poder marcar aquele pico com o que aconteceu, tipo "show" ou equivalente para ganho, como "bônus" ou qualquer coisa assim, apenas para o cliente poder lembrar rapidamente o que pode ter acontecido para que o gráfico/análise fique de tal maneira.

Além disso, falando a ideia e não como deve ser implementado, fazer um planejamento de gastos. Por exemplo, cliente deseja fazer uma viagem em determinada data. Será preciso uma estimativa de X reais. E Com base em todos os dados financeiros disponíveis, fazer um plano/previsão. Pode ser um plano o mais preciso possível de quanto o lucro deve ser, ou quanto tempo vai demorar dada a situação atual (caso não tenha uma data alvo estabelicada), etc não sei. Pense em como essa feature pode ser desenvolvida de forma optimal.

### Personalização

* Simplicidade e intuitividade:

Lembrando que este projeto é dedicado a um cliente. Portanto, deve atendar às necessidades específicas dele. O cliente é de meia idade, e o sistema deve ser bem intuitivo, simples e fácil de usar e principalmente de entender. Tanto que é que outras funcionalidades mais específicas e complexas não foram mencionadas, para tornar o sistema simples porém eficiente. Logo, uma navegação/uso bem intuitivo/simples/confortável tem um peso maior do que muitas e muitas funcionalidades complexas, que podem acabar apenas atrapalhando.

* Desing, UI, UX, etc:

Cliente gosta de cor azul, então a palheta de cores do site deve envolver tons confortáveis de azul. Além disso, gosta muito do Snoopie. Isto é apenas uma ideia por enquanto, de personalizar ainda mais o site com desenhos, ícones e cores do Snoopie, mas como isso vai requerer busca de imagens png ou coisas assim, será mantido em segundo plano por enquanto (ou, de ideias de como possa ser possível personalizar dessa forma sem envolver a caça por PNGs de Snoopie, etc).

Além disso, as fontes devem ser muito bem legíveis e de um tamanho confortável, considerando o perfil do cliente, além do site inteiro ter ser confortável de ver e utilizar. Dê uma ênfase no perfil visual considerando esses aspectos.

O Design não deve seguir o padrão de projetos feitos com IA. Inove nesse quesito, faça diferente, enquanto segue o foi determinado acima.

### Pontos técnicas e de desenvolvimento
Para possibilitar o uso sincronizado e privado entre diferentes dispositivos, já foi discutido em formas de disponibilização de sistema que será um aplicativo Web e utilizado Firebase (Authentication + FireStore). A parte de autenticação e storege, basicamente integrando Firebase, deve ser feito mais tarde.

Detalhando, o projeto será desenvolvido em HTML/CSS/Typescript.

Deve ser feito design adaptivo e não design responsivo. Primeiro, priorize computador e celular, sempre mantendo em mente os requisitos e instruções quanto como deve ser o design, tanto para computador quanto celular.

Para colaborar tanto com o requisito de simplicidade quanto de visualização confortável, pensei em dividir o sistema em páginas/abas (conforme for melhor no contexto).

A principal (home) com as informações mais básicas/importantes para poder fazer uma rápida visualização intuitiva de como está a situação, aí dái pode variar, como opção de visualição mensal, semanal, mais meses, etc etc.

A parte (aba/página/o que for melhor no contexto) de controle, é onde fica opções para adicionar/remover gastos, além de uma visão mais focada em ver separadamente gastos dinâmicos, fixos, ganhos dinâmicos, fixos, dinheiro investido com quanto rende ao mês (pode ser em diferentes locais!, então deve ser possível ter diferentes quantidades rendendo diferentes porcentagens ao mês. Essa última parte de dinheiro investido, não precisa ficar no início desta página ou em posição de foco, já que uma vez adicionado raramente se edita). Como falado antes, o cliente deseja atualizar todo dia (possivelmente introduzingo novos gastos, lucros, etc). Então, se não for possível ir para essa página facilmente, a página home deve ter um botão ou algo que possiblidade rapidamente ir para a página de controles.

A parte estatística, não tem muito segredo, deve seguir o que já foi determinado anteriormente. Deve exibir gráficos intuitivos, além de alguma forma apresentar previsões ou tendências. Seria interessante apresentar feedback com base na situação, como por exemplo, muitas gastos do nada em um mês acabar exibindo uma mensagem que avise isso, o perfil atual de gastos e ganhos parece não ser próprio (tendencia de ter prejuizo), etc. Pense melhor nas mensagens e nos casos em que eles devem aparecer. Também deve ter a parte de planejamento de gastos para algo que se deseja comprar/desfrutar, como mencionado anteriormente. Pense em como essas análises (ou outras que faltaram) devem ser. Lembre-se também que análises englobando investimentos são necessários.

### Considerações finais
Lembre-se que a maior parte disso são ideiais cruas ou não muito bem explicadas. Cabe a você em pensar nelas com detalhe e pensar em como podem ser integradas, respeitando as diretrizes do sistema. Se alguma ideia, funcionalidade, recurso, etc não foi mencionado mas ao seu critério agregaria positivamente, não hesite em adicionar também.

Escolha quais caratecírticas/recursos devem ser implementados primeiros, e implente em ordem, com calma, detalhadamente, focando em um antes de ir para o próximo. Leve o tempo que for preciso.

Ao ler estas instruções pela priemira vez, não começe a desenvolver imediatamente.

A sua primeira resposta ao ler essas instruções, deve ser confirmando que entendeu tudo o que foi pedido (se realmente foi) e sintetizando o pedido.

A segunda resposta deve ser explicando a ideia do design. Mostre como produto mockup como o design ficaria, apenas o design (use skeleton handoff, ou ache uma forma de apenas demonstrar como ficaria o design).

A terceira resposta deve ser um roteiro/planejamento detalhado da ordem, do que e de como o site será construído (a ordem e como as funcionalidades/características/coisas serão desenvolvidas), ou melhor, pode em vez de ser uma resposta isolada, uma discussão, para que possamos chegar num acordo e num plano convergente. Seja detalhado. 

E por último, você deve construir o sistema. Faça cada componente/funcinoalidade, detalhadamente, verificando se atende todos os requisitos. O sistema não precisa ser construído de uma vez. Agrupe um conjunto de funcionalidades/necessidades de implementação (agrupe de forma que faça sentido) e desenvolva. Depois, mostre como ficou, como se fossem ciclos de sprint e reunião para ver como está. Se for necessário, o próximo sprint será mudando os pontos mencionados. Se não, deve prosseguir.