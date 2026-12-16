#!/usr/bin/env sh
# Arranca el servidor de Poketato (Linux / VPS). Opciones extra: --port, --host, --data...
cd "$(dirname "$0")" || exit 1
exec java server/PoketatoServer.java "$@"
