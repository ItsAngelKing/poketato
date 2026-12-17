# Poketato

Supervivencia Pokémon en el navegador. Las cuentas y las partidas se guardan en un servidor propio (`server/PoketatoServer.java`): un solo archivo Java, sin dependencias.

## Requisitos

Java 17 o superior (`java -version`).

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
```

**Copia de seguridad:** copia la carpeta `data/`. Para restaurar, detén el servidor, reemplaza la carpeta y vuelve a arrancarlo.

## Gestión de cuentas

- **Contraseña olvidada:** un administrador pulsa *Restablecer contraseña* en el panel Admin y recibe un código de 6 letras. El jugador entra con su nombre, escribe el código y elige una contraseña nueva. No pierde el progreso.
- **Partidas antiguas guardadas en el navegador:** al crear o abrir una cuenta sin progreso en el servidor, el juego ofrece subir la partida antigua.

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
| `usuarios` | Lista las cuentas (y cuáles están baneadas) |
| `perfil Ash` | Fichas, Pokémon y mejor oleada de una cuenta |
| `banear Ash usar trucos` | Impide entrar y cierra sus sesiones (el motivo es opcional y se le muestra) |
| `desbanear Ash` | Le deja volver a entrar |
| `fichas Ash 500` | Suma fichas (`-500` para quitar) |
| `pokemon Ash 150` | Le da un Pokémon por su número (`todos` para los 151) |
| `nivel Ash 150 30` | Pone el nivel de un Pokémon que ya tenga (1-30) |

El jugador ve los cambios en su siguiente acción o al recargar la página.

## Seguridad (anti-trampas)

Con cuenta, el navegador **no puede escribir su progreso**: solo pide acciones (`/api/game/...`) y el servidor las comprueba y aplica.

- **Fichas, invocaciones, recompensa diaria, logros, entrenamiento, evoluciones y equipo:** los decide el servidor. La suerte de las invocaciones también.
- **Partidas:** se abren en el servidor. Cada oleada superada se valida: en orden, sin ir más rápido de lo posible y con topes de bajas y fichas recogidas. Las fichas y la experiencia del final las calcula el servidor.
- Las reglas del servidor leen la Pokédex de `js/data.js`. Si cambias precios o recompensas en `js/data.js`, cámbialos también en la clase `Game` de `server/PoketatoServer.java`.

## Limitaciones conocidas

- El combate se juega en el navegador: un tramposo experto aún podría ganar oleadas sin jugarlas, pero solo a la velocidad normal del juego y con las fichas normales de cada oleada.
- El modo invitado guarda en el navegador y no está protegido (solo afecta a ese navegador).
- Una partida en curso se pierde si el servidor se reinicia.
