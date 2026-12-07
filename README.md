# Tibia Market Transfer — onde vender?

Página que compara o preço dos seus itens e da Tibia Coin em todos os mundos do Tibia e mostra **onde a venda rende mais Tibia Coins**, já descontando a taxa do Market e o custo da transferência de mundo.

## Como funciona

1. Escolha seu mundo atual e adicione os itens com a quantidade.
2. Para cada mundo, o app calcula:
   - gold obtido vendendo os itens (direto nas buy offers, ou criando sell offers com taxa de 2,5%, mín. 20, máx. 2.500.000 gp);
   - quantas TC esse gold compra no mesmo mundo;
   - TC líquidas = TC compradas − custo da transferência (ida, ou ida e volta).
3. Compara com vender no seu próprio mundo e ordena o ranking.

Mundos para onde você não pode transferir (PvP mais permissivo, `blocked`, BattlEye desde a criação, `locked` quando precisa voltar) ficam escondidos — dá para mostrar nas opções.

## Fontes de dados

- [tibiamarket.top](https://tibiamarket.top) (`api.tibiamarket.top/item_comparison`, `/item_metadata`): preços lidos do Market dentro do jogo, um mundo por vez. Não são em tempo real; cada mundo mostra a idade dos dados.
- [TibiaData](https://tibiadata.com) (`/v4/worlds`): tipo de PvP, tipo de transferência e BattlEye de cada mundo.

Tudo roda no navegador; não há backend.

## Rodar localmente

```bash
python3 -m http.server 8000   # abra http://localhost:8000
npm test                      # testes do cálculo (Node 18+)
```

## Limitações

- O cálculo usa só a melhor oferta; comprar/vender muito volume move o preço.
- Confira o preço da transferência na Store e os preços no jogo antes de transferir.

Ferramenta de fã, sem relação com a CipSoft.
