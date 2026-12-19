# Poketato

Supervivencia Pokémon en el navegador. Las cuentas y las partidas se guardan en un servidor propio (`server/PoketatoServer.java`): un solo archivo Java, sin dependencias.

## Requisitos

Java 17 o superior. Si no lo tienes, `iniciar-servidor.bat` descarga una copia portátil (~190 MB, de adoptium.net) en la carpeta `jdk/` la primera vez. Esa carpeta no se sube a GitHub.

## Sin internet

El juego no descarga nada de internet: sprites, animaciones, gritos y fuentes están en `assets/`. Si falta esa carpeta (por ejemplo, tras clonar el repositorio), descárgala una vez con:

```
python tools/descargar-recursos.py
```

## Jugar en este PC (localhost)

1. Haz doble clic en `iniciar-servidor.bat`.
2. Se abrirá `http://localhost:8080`. Si no se abre, escríbelo en el navegador.
3. **Primera vez:** entra con el nombre `Its_Angel_King`. Te pedirá un **código de configuración**, que aparece en la ventana negra del servidor. Después eliges la contraseña del administrador.

Para detener el servidor, cierra la ventana o pulsa `Ctrl+C`.

> Abrir `index.html` con doble clic ya no sirve: el juego necesita el servidor para guardar. Solo funciona el modo invitado, que guarda únicamente en ese navegador.

### Desde otros dispositivos de tu red (móvil, otro PC)

```
iniciar-servidor.bat --host 0.0.0.0
```

En el otro dispositivo, entra en `http://IP-DE-TU-PC:8080`. Para ver la IP, ejecuta `ipconfig`. Windows te pedirá permiso en el firewall.

## Opciones del servidor

| Opción | Para qué sirve |
|---|---|
| `--port 9000` | Cambia el puerto (por defecto 8080). |
| `--host 0.0.0.0` | Acepta conexiones de otros equipos (por defecto, solo este PC). |
| `--data /ruta` | Carpeta de datos (por defecto `data/`). |
| `--trust-proxy` | Usa la IP real que envía nginx/Caddy (para el límite de intentos). |
| `--secure-cookie` | Cookie de sesión solo por HTTPS. Úsala en el VPS con HTTPS. |
| `--reset-admin` | Genera un código nuevo si se olvida la contraseña de `Its_Angel_King`. |

## Dónde están los datos

```
data/users.json      cuentas (contraseñas cifradas con PBKDF2)
data/sessions.json   sesiones abiertas
data/saves/*.json    progreso de cada entrenador
data/partidas.json   partidas en curso (sobreviven a un reinicio)
data/copias/*.zip    copias de seguridad automáticas
```

**Copias de seguridad:** el servidor guarda una al arrancar y otra cada 24 horas en `data/copias/` (se conservan las 14 últimas). Para hacer una al momento, escribe `copia` en la ventana del servidor. Para restaurar: detén el servidor, descomprime el `.zip` dentro de `data/` y vuelve a arrancarlo. Lo más seguro es copiar también `data/copias/` a otro disco o a la nube de vez en cuando.

## Gestión de cuentas

- **Contraseña olvidada:** un administrador pulsa *Restablecer contraseña* en el panel Admin y recibe un código de 6 letras. El jugador entra con su nombre, escribe el código y elige una contraseña nueva. No pierde el progreso.
- **Banear:** en el panel Admin, botón *Banear* (pide un motivo opcional, que el jugador verá) y *Desbanear*. También desde la ventana del servidor (ver abajo).

## Pasarlo al VPS (Linux)

1. Instala Java, por ejemplo en Debian/Ubuntu: `sudo apt install openjdk-21-jre-headless`.
2. Copia la carpeta del proyecto al VPS, por ejemplo a `/opt/poketato`. Puedes incluir `data/` para conservar las cuentas de localhost.
3. Crea un servicio para que arranque solo, en `/etc/systemd/system/poketato.service`:

   ```ini
   [Unit]
   Description=Servidor Poketato
   After=network.target

   [Service]
   WorkingDirectory=/opt/poketato
   ExecStart=/usr/bin/java server/PoketatoServer.java --port 8080 --trust-proxy --secure-cookie
   Restart=on-failure
   User=poketato

   [Install]
   WantedBy=multi-user.target
   ```

   Después ejecuta:

   ```
   sudo useradd -r poketato && sudo chown -R poketato /opt/poketato
   sudo systemctl enable --now poketato
   journalctl -u poketato -f    # aquí verás el código del administrador
   ```

4. Pon HTTPS delante (**imprescindible**: sin HTTPS las contraseñas viajan sin cifrar). Con Caddy basta este `Caddyfile`:

   ```
   poketato.tudominio.com {
       reverse_proxy 127.0.0.1:8080
   }
   ```

   El servidor sigue escuchando solo en `127.0.0.1`, así que únicamente Caddy puede acceder a él.

## Limitaciones conocidas

## Comandos de administrador (ventana del servidor)

Escribe en la ventana negra del servidor y pulsa Enter. Solo puede usarlos quien tiene acceso a ese ordenador: no hay forma de hacerlo desde la web. Los cambios van directos al guardado, sin pasar por las comprobaciones del juego.

| Comando | Qué hace |
|---|---|
| `ayuda` | Lista los comandos |
| `copia` | Hace ahora una copia de seguridad |
| `usuarios` | Lista las cuentas (y cuáles están baneadas) |
| `perfil Ash` | Fichas, Pokémon y mejor oleada de una cuenta |
| `banear Ash usar trucos` | Impide entrar y cierra sus sesiones (el motivo es opcional y se le muestra) |
| `desbanear Ash` | Le deja volver a entrar |
| `fichas Ash 500` | Suma fichas (`-500` para quitar) |
| `pokemon Ash 150` | Le da un Pokémon por su número (`todos` para los 151) |
| `nivel Ash 150 30` | Pone el nivel de un Pokémon que ya tenga (1-30) |

El jugador ve los cambios en su siguiente acción o al recargar la página.

## Metajuego

- **Misiones diarias:** 3 al día (cambian a medianoche de Madrid), con fichas al completarlas.
- **Racha:** la recompensa diaria sube cada día seguido; el día 7 es una invocación gratis. Si fallas días, la racha solo retrocede un paso.
- **Nivel de entrenador:** sube con cada partida y da títulos (se ven junto a tu nombre).
- **Variocolores:** 1 de cada 64 invocaciones (y a veces una fusión) sale con colores especiales. Solo visual.
- **Colección:** recompensas por completar grupos de la Pokédex (iniciales, Eevee, fósiles, todos los de un tipo…).
- **Modos nuevos:** *Semilla del día* (la misma partida para todos, con clasificación diaria) y *Reto semanal* (reglas especiales que cambian cada lunes, con premio).
- **Clasificación:** semanal (Sin límite) y de la semilla del día; pulsando a alguien se ve su equipo y sus mejoras.
- **En la partida:** objetos arriesgados en la tienda, jefes con ataques propios (embestida, llamada o espiral) anunciados antes, celebración al fusionar y un resumen de «casi lo consigues» al terminar.

Todos los números están en el bloque `META` de `js/data.js` (en JSON, para que el servidor lo lea igual). La clasificación se guarda en `data/clasificacion.json`.

## Seguridad (anti-trampas)

Con cuenta, el navegador **no puede escribir su progreso**: solo pide acciones (`/api/game/...`) y el servidor las comprueba y aplica.

- **Fichas, invocaciones, recompensa diaria, logros, entrenamiento, evoluciones y equipo:** los decide el servidor. La suerte de las invocaciones también.
- **Partidas:** se abren en el servidor. Cada oleada superada se valida: en orden, sin ir más rápido de lo posible y con topes de bajas y fichas recogidas. Las fichas y la experiencia del final las calcula el servidor.
- **Una sola fuente de reglas:** el servidor lee de `js/data.js` la Pokédex, los precios, las recompensas y los niveles. Si cambias un número allí, el servidor lo usa al reiniciarse. Si cambias una de las pocas fórmulas que repite (fichas por oleada, coste de entrenamiento, experiencia por nivel, enemigos por oleada o Fortuna), el servidor **no arranca** y te dice cuál actualizar en la clase `Game`.
- **Dos dispositivos a la vez:** si empiezas una partida en otro dispositivo o pestaña, la anterior deja de contar y avisa de por qué.

## Estructura del código

El juego son módulos ES del navegador (`import`/`export`), sin herramienta de compilación: funciona tal cual, también sin internet. Todo arranca en `js/main.js`.

```
js/
  data.js          Reglas y números del juego (el servidor también lo lee)
  main.js          Arranque
  core/            Estado (App), llamadas al servidor, perfil y sonido
  app/             Acceso, guía rápida, ajustes y conexión de eventos
  ui/              Utilidades, guardado, ventanas, cabecera, metajuego y efectos
    views/         Una pantalla por archivo: inicio, jugar, equipo, gacha...
  engine/          La partida: inicio, oleadas, bucle, combate, tienda, final, HUD
    render/        Dibujo en pixel art: capas, mapas, suelo, sprites, efectos
css/               Un archivo por parte: base, pantallas, partida, tema, móvil, metajuego
```

Reglas para mantenerlo ordenado:

- Cada archivo importa lo que usa y exporta lo que comparte; nada es global.
- Una variable que cambian varios módulos va dentro de un objeto (`anim`, `drawState`), porque un `import` no se puede reasignar.
- Los efectos visuales de los menús (`ui/fx.js`) se llaman desde cada pantalla al terminar de pintarla.
- Los estilos nuevos usan los tokens del tema (`--card`, `--deep`, `--line`, `--lime`, `--gold`): esquinas rectas, bordes de 2 px y sombras duras.
- Las pantallas del menú son oscuras; el Centro Pokémon de la partida es claro.

## Pruebas automáticas

```
python tools/probar-servidor.py
```

Arranca el servidor con datos temporales (no toca `data/`) y comprueba 55 casos: trampas, reglas, partidas, reinicios, consola, copias y baneos. Pásalo después de cambiar el servidor o `js/data.js`.

## Limitaciones conocidas

- El combate se juega en el navegador: un tramposo experto aún podría ganar oleadas sin jugarlas, pero solo a la velocidad normal del juego y con las fichas normales de cada oleada.
- El modo invitado guarda en el navegador y no está protegido (solo afecta a ese navegador). Por eso su progreso no se puede pasar a una cuenta.
- La web no trae HTTPS propio: para abrirla a internet hace falta un proxy con HTTPS (ver *Pasarlo al VPS*). El servidor avisa al arrancar si está abierto a otros equipos sin él.
