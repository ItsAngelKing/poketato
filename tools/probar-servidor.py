"""Pruebas automáticas del servidor de Poketato.

Arranca el servidor en un puerto libre con datos temporales (no toca data/),
intenta las trampas típicas y comprueba las reglas, los baneos, la consola,
las copias de seguridad y que las partidas sobreviven a un reinicio.

Uso:  python tools/probar-servidor.py
Sale con código 0 si todo pasa y 1 si algo falla.
"""
import glob
import http.cookiejar
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAILED = []


def find_java():
    for path in sorted(glob.glob(os.path.join(ROOT, 'jdk', 'jdk-*', 'bin', 'java*')), reverse=True):
        if os.path.basename(path).split('.')[0] == 'java':
            return path
    return shutil.which('java') or sys.exit('No se encontró Java 17. Ejecuta antes iniciar-servidor.bat (lo descarga).')


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


class Server:
    def __init__(self, data):
        self.port = free_port()
        self.proc = subprocess.Popen(
            [find_java(), os.path.join('server', 'PoketatoServer.java'), '--port', str(self.port), '--root', ROOT, '--data', data],
            cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8')
        self.lines = []
        while True:
            line = self.proc.stdout.readline()
            if not line:
                sys.exit('El servidor no arrancó:\n' + ''.join(self.lines))
            self.lines.append(line)
            if 'Consola lista' in line:
                break

    def console(self, command):
        """Escribe un comando en la ventana del servidor y devuelve su respuesta."""
        self.proc.stdin.write(command + '\n')
        self.proc.stdin.flush()
        while True:
            line = self.proc.stdout.readline().strip()
            if line and not line.startswith('['):
                return line

    def stop(self):
        self.proc.kill()
        self.proc.wait()


class Client:
    def __init__(self, server):
        self.base = f'http://127.0.0.1:{server.port}/api'
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def call(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method,
                                     headers={'Content-Type': 'application/json', 'X-Requested-With': 'poketato'})
        try:
            with self.opener.open(req) as r:
                return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b'{}')

    def post(self, path, body=None):
        return self.call('POST', path, body or {})

    def profile(self):
        return self.call('GET', '/profile')[1]['profile']


def static(server, path):
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{server.port}{path}') as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def check(name, ok, detail=''):
    print(('  OK    ' if ok else '  FALLA ') + name + ('' if ok else f'  ->  {detail}'))
    if not ok:
        FAILED.append(name)


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    data = tempfile.mkdtemp(prefix='poketato-pruebas-')
    server = Server(data)
    try:
        print('Trampas (todas deben fallar):')
        a = Client(server)
        a.post('/auth/register', {'username': 'jugador1', 'password': 'clave-de-prueba-1'})
        coins = a.profile()['coins']
        check('subir un perfil entero', a.call('PUT', '/profile', {'profile': {'coins': 999999}})[0] == 410)
        check('invocar 99 de golpe', a.post('/game/gacha', {'count': 99})[0] == 400)
        check('equipo con un Pokémon que no tiene', a.post('/game/team', {'team': [150]})[0] == 400)
        check('evolucionar sin nivel', a.post('/game/evolve', {'from': 4, 'to': 5})[0] == 409)
        check('reclamar un logro no conseguido', a.post('/game/claim', {'id': 'dex-151'})[1].get('amount') == 0)
        check('entrenar una línea que no tiene', a.post('/game/train', {'root': 147})[0] == 400)
        check('acción sin sesión', Client(server).post('/game/daily')[0] == 401)
        check('las fichas no han cambiado', a.profile()['coins'] == coins)

        print('Archivos privados (deben dar 404):')
        for path in ('/data/users.json', '/DATA/users.json', '/Data/sessions.json', '/SERVER/PoketatoServer.java',
                     '/Tools/probar-servidor.py', '/.git/config', '/.GIT/config', '/js/../data/users.json'):
            check(path, static(server, path) == 404, static(server, path))
        check('el juego sí se sirve', static(server, '/js/data.js') == 200)

        print('Reglas:')
        status, d = a.post('/game/daily')
        check('recompensa diaria', status == 200 and d['profile']['coins'] == coins + 80, d)
        check('recompensa diaria solo una vez', a.post('/game/daily')[0] == 409)
        status, d = a.post('/game/gacha', {'count': 1})
        check('invocar cobra 120 y da un Pokémon nuevo', status == 200 and d['profile']['coins'] == coins + 80 - 120
              and len(d['profile']['collection']) == 7 and d['results'][0] not in (1, 4, 7, 25, 39, 133), d)
        before = a.profile()['coins']
        status, d = a.post('/game/train', {'root': 1})
        check('entrenar la línea de Bulbasaur', status == 200 and d['profile']['training']['lines'].get('1') == 1
              and d['profile']['coins'] < before, d)

        print('Partidas:')
        run = a.post('/game/run-start')[1]['runId']
        check('oleada al instante', a.post('/game/run-wave', {'runId': run, 'wave': 1})[0] == 409)
        check('saltar a la oleada 20', a.post('/game/run-wave', {'runId': run, 'wave': 20})[0] == 409)
        time.sleep(1.0)
        status, d = a.post('/game/run-wave', {'runId': run, 'wave': 1, 'kills': 500, 'pickups': 99999, 'fortune': 50})
        check('oleada 1 con fichas infladas: solo da lo normal', status == 200 and d['earned'] <= round(9.2 * 1.75) + round(3 * 3 * 1.75), d)

        print('Reinicio del servidor:')
        server.stop()
        server = Server(data)
        a.base = f'http://127.0.0.1:{server.port}/api'
        time.sleep(1.0)
        status, d = a.post('/game/run-wave', {'runId': run, 'wave': 2})
        check('la partida sigue tras reiniciar', status == 200, d)
        status, d = a.post('/game/run-finish', {'runId': run, 'victory': True, 'bosses': 99, 'time': 999999,
                                                 'owners': [{'id': 150, 'kills': 999}]})
        stats = d.get('profile', {}).get('stats', {})
        check('victoria falsa no cuenta', status == 200 and d['victory'] is False and stats.get('wins') == 0, d)
        check('jefes y tiempo con tope', stats.get('bosses') == 0 and stats.get('playTime', 0) < 60, stats)
        check('experiencia solo para su equipo', all(g['id'] != 150 for g in d['gains']), d['gains'])
        b = Client(server)
        b.post('/auth/login', {'username': 'jugador1', 'password': 'clave-de-prueba-1'})
        run1 = a.post('/game/run-start')[1]['runId']
        b.post('/game/run-start')
        status, d = a.post('/game/run-wave', {'runId': run1, 'wave': 1})
        check('otro dispositivo: aviso claro', status == 409 and 'otro dispositivo' in d.get('error', ''), d)

        print('Metajuego:')
        c = Client(server)
        c.post('/auth/register', {'username': 'jugador2', 'password': 'clave-de-prueba-2'})
        check('reclamar misiones sin hacerlas no da nada', c.post('/game/mission-claim', {'id': 'all'})[1].get('amount') == 0)
        check('reclamar colección sin tenerla no da nada', c.post('/game/dex-claim', {'id': 'type-dragon'})[1].get('amount') == 0)
        status, d = c.post('/game/daily')
        check('racha: día 1', status == 200 and d['streak'] == 1 and d['profile']['streak']['count'] == 1, d)
        check('la colección «Los tres iniciales» se puede cobrar', c.post('/game/dex-claim', {'id': 'starters'})[1].get('amount') == 80)
        check('y solo una vez', c.post('/game/dex-claim', {'id': 'starters'})[1].get('amount') == 0)
        c.post('/game/settings', {'settings': {'mode': 'weekly', 'difficulty': 'hard'}})
        run = c.post('/game/run-start')[1]['runId']
        time.sleep(1.0)
        c.post('/game/run-wave', {'runId': run, 'wave': 1, 'kills': 11})
        status, d = c.post('/game/run-finish', {'runId': run, 'victory': True, 'merges': 99, 'stars': 9})
        prof = d.get('profile', {})
        check('reto semanal: victoria falsa sin premio', status == 200 and d['victory'] is False and 'weeklyReward' not in d, d)
        check('nivel de entrenador sube', prof.get('trainerXp', 0) > 0, prof.get('trainerXp'))
        prog = prof.get('missions', {}).get('progress', {})
        check('misiones: progreso con topes', all(v <= 20 for v in prog.values()), prog)
        c.post('/game/settings', {'settings': {'mode': 'endless'}})
        run = c.post('/game/run-start')[1]['runId']
        time.sleep(1.0)
        c.post('/game/run-wave', {'runId': run, 'wave': 1, 'kills': 11})
        c.post('/game/run-finish', {'runId': run, 'members': [{'id': 150, 'stars': 2}, {'id': 2, 'stars': 7}], 'upgrades': {'damage': 99, 'hack': 3}})
        status, d = c.call('GET', '/ranking?board=week')
        me = d.get('me') or {}
        check('clasificación: aparece', status == 200 and any(e['name'] == 'jugador2' for e in d['entries']), d)
        check('clasificación: equipo limpio (sin Mewtwo, ★ con tope)', [m['id'] for m in me.get('team', [])] == [2] and me['team'][0]['stars'] == 2, me)
        check('clasificación: mejoras con tope', me.get('upgrades') == {'damage': 10}, me.get('upgrades'))
        check('clasificación: hace falta cuenta', Client(server).call('GET', '/ranking')[0] == 401)

        print('Consola del administrador:')
        check('dar fichas', 'tiene ahora' in server.console('fichas jugador1 5000'))
        check('dar Pokémon', 'recibe 1' in server.console('pokemon jugador1 150'))
        check('poner nivel', 'nivel 30' in server.console('nivel jugador1 150 30'))
        p = a.profile()
        check('el jugador lo recibe', p['coins'] >= 5000 and 150 in p['collection'] and p['levels']['150']['level'] == 30)
        check('y puede usarlo', a.post('/game/team', {'team': [150]})[0] == 200)
        check('comando desconocido', 'desconocido' in server.console('volar x'))
        check('número mal escrito', 'no es un número' in server.console('fichas jugador1 abc'))
        check('copia de seguridad', 'Copia guardada' in server.console('copia'))
        zips = glob.glob(os.path.join(data, 'copias', '*.zip'))
        check('la copia tiene cuentas y partidas', bool(zips) and {'users.json', 'saves/jugador1.json'} <= set(zipfile.ZipFile(zips[0]).namelist()), zips)

        print('Baneos:')
        server.console('banear jugador1 usar trucos')
        check('baneado: pierde la sesión', a.post('/game/daily')[0] in (401, 403))
        status, d = a.post('/auth/login', {'username': 'jugador1', 'password': 'otra-clave-mala'})
        check('baneado: con contraseña mala no se revela el baneo', status == 401 and 'trucos' not in d.get('error', ''), d)
        status, d = a.post('/auth/login', {'username': 'jugador1', 'password': 'clave-de-prueba-1'})
        check('baneado: no puede entrar y ve el motivo', status == 403 and 'usar trucos' in d.get('error', ''), d)
        server.console('desbanear jugador1')
        check('desbaneado: puede entrar', a.post('/auth/login', {'username': 'jugador1', 'password': 'clave-de-prueba-1'})[0] == 200)
        check('el admin principal no se puede banear', 'no se puede' in server.console('banear its_angel_king'))
    finally:
        server.stop()
        shutil.rmtree(data, ignore_errors=True)

    print()
    if FAILED:
        print(f'{len(FAILED)} pruebas fallaron.')
        sys.exit(1)
    print('Todas las pruebas pasaron.')


if __name__ == '__main__':
    main()
