# LED Dashboard em português

**[Abrir o simulador online](https://rrlino.github.io/led-dashboard/?lang=pt)**

Experimente seis cenas, escreva uma mensagem ou desenhe com o dedo. Você pode abrir uma imagem local e baixar o resultado em PNG de 64 × 64. O arquivo fica no navegador. Para usar a placa USB, a agenda e a API, instale o painel completo abaixo.

Use **Compartilhar → Copiar link** para enviar a cena atual. Experimente [abrir uma órbita compartilhada](https://rrlino.github.io/led-dashboard/?lang=pt#v1.89.5.0.scenes.orbit). Quem tiver o link pode editar a cena e compartilhar outra cópia. A animação recomeça no aparelho de quem abrir. A cena fica no trecho do link depois de `#`. Para imagens, o link contém só os 64 × 64 pixels visíveis. Se o aplicativo cortar um link longo, envie o PNG.

Monte um relógio de mesa, um placar de builds ou um mural de pixel art. O navegador mostra a rotação das telas e permite trocar as cores, os horários e as transições.

![Estúdio e prévia do relógio](studio.png)

## Galeria da comunidade

[Abra a galeria](https://rrlino.github.io/led-dashboard/?lang=pt#gallery) e clique em **Usar cena**. Uma cópia abre em outra aba. Você pode editar e baixar sem login e sem alterar o original.

Para contribuir, use **Compartilhar → Enviar à galeria**. Dê um nome à cena e confirme que pode compartilhá-la sob a licença MIT. Clique em **Continuar no GitHub**, revise e envie a issue com sua conta. Para imagens grandes, copie a descrição indicada e cole no corpo da issue. A cena e seu usuário ficam públicos no GitHub assim que você envia. Após a aprovação, a cena entra na galeria com seu crédito.

## Primeiro teste sem placa

No macOS ou Linux, instale Python 3.11 ou superior, Node.js 22 ou 24, npm e Git. No Debian ou Raspberry Pi OS, confira se o pacote `python3-venv` está instalado.

```bash
git clone https://github.com/rrlino/led-dashboard.git
cd led-dashboard
./run.sh
```

Abra [o painel local](http://127.0.0.1:7575). Na primeira execução, o script prepara o ambiente Python e compila o site. O simulador não abre a porta USB.

1. Pressione **2** para entrar no **Estúdio**.
2. Clique em uma tela da rotação e altere o texto ou o fundo.
3. Use **Mostrar 30 s** para testar. **Aplicar no painel** grava a alteração.
4. Pressione **1** para voltar à tela **Agora**.

Em outro terminal, abra a pasta do projeto e execute os exemplos.

```bash
python3 examples/panel.py text "BOM DIA"
python3 examples/panel.py builds 42
python3 examples/panel.py disk
python3 examples/panel.py scene
```

O exemplo `disk` lê o uso do disco da máquina que executou o comando. A cena [desk.json](../examples/desk.json) mostra o relógio, uma mensagem e as métricas que já receberam dados. Edite o arquivo e repita `scene`. Para substituir a rotação padrão, execute `python3 examples/panel.py scene --save`.

## Imagens e alertas

- Em **Desenho**, crie uma imagem e grave na galeria. `python3 examples/panel.py art` envia o foguete de exemplo.
- Para aprender a desenhar com código, troque as letras no mapa de pixels de [pixel_art.py](../examples/pixel_art.py). Rode `.venv/bin/python examples/pixel_art.py` para recriar as quatro imagens. Guarde uma cópia antes se já as tiver editado.
- Use `python3 examples/panel.py alert` para abrir um aviso de teste e `python3 examples/panel.py resolve` para encerrá-lo. Alarmes críticos e alguns efeitos produzem flashes.

## Com o painel físico

O conjunto de referência usa **uma matriz HUB75 RGB 64 × 64 com varredura 1/32**, uma **Pimoroni Interstate 75 W com RP2040** e um Raspberry Pi 5 ligado por USB. Outras placas e resoluções ainda precisam de validação.

1. Com tudo desligado, siga o [guia da Pimoroni](https://learn.pimoroni.com/article/getting-started-with-interstate-75) para conectar a entrada da matriz e dimensionar a alimentação. Confira a polaridade. Faça backup da placa antes de instalar o firmware.
2. Use o [MicroPython da Pimoroni](https://github.com/pimoroni/interstate75/releases) para `i75w_rp2040`. A variante `with-filesystem` substitui os arquivos da placa. O servidor também grava `animator.py` e arquivos de trabalho.
3. Pare o simulador com Ctrl+C. Feche o Thonny e outros programas que usem a placa. Descubra a porta e substitua o caminho abaixo pelo correto.

```bash
.venv/bin/python -m mpremote connect list
./run.sh --device /dev/ttyACM0
```

O simulador e a placa têm históricos e cenas separados. Para acessar o painel do Pi pelo seu computador, abra um túnel com `ssh -N -L 7575:127.0.0.1:7575 usuario@nome-do-pi` e acesse [o site local](http://127.0.0.1:7575). A API permite controlar o painel sem senha. Não exponha a porta à internet.

Consulte os [exemplos de API](API.md) e o [guia de instalação e diagnóstico](HARDWARE.md).
