"""Runs an exported game in the browser and talks to it, with nothing but Python's standard library.

    python3 browser_host.py <folder of an exported game> [--port 8137] [--no-browser]

Any language can do the same. It takes a web server for the files, and a WebSocket on the same address
for messages. docs/embedding.md describes them.
"""

import argparse
import base64
import hashlib
import json
import struct
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

LONGEST_MESSAGE = 16 * 1024 * 1024
TEXT, CLOSE, PING, PONG = 1, 8, 9, 10


class Game:
    """The game in one open page."""

    def __init__(self, stream_in, stream_out):
        self._in, self._out = stream_in, stream_out
        self._lock = threading.Lock()

    def send(self, type, name=None, data=None):
        message = {'type': type, 'data': data}
        if name is not None:
            message['name'] = name
        self._write(TEXT, json.dumps(message).encode())

    def messages(self):
        """What the page says, until it is closed."""
        text = b''
        while True:
            first, second = self._read(2)
            kind, length = first & 0x0F, second & 0x7F
            if length == 126:
                length = struct.unpack('!H', self._read(2))[0]
            elif length == 127:
                length = struct.unpack('!Q', self._read(8))[0]
            if not second & 0x80 or len(text) + length > LONGEST_MESSAGE:
                raise ConnectionError('The page breaks the rules of WebSockets')
            mask = self._read(4)
            data = bytes(byte ^ mask[i % 4] for i, byte in enumerate(self._read(length)))
            if kind == CLOSE:
                self._write(CLOSE, data[:2])
                return
            if kind == PING:
                self._write(PONG, data)
            elif kind != PONG:
                text += data
                if first & 0x80:
                    yield json.loads(text)
                    text = b''

    def _read(self, length):
        data = self._in.read(length)
        if len(data) < length:
            raise ConnectionError('The page is gone')
        return data

    def _write(self, kind, data):
        if len(data) < 126:
            size = bytes([len(data)])
        elif len(data) < 65536:
            size = struct.pack('!BH', 126, len(data))
        else:
            size = struct.pack('!BQ', 127, len(data))
        with self._lock:
            self._out.write(bytes([0x80 | kind]) + size + data)
            self._out.flush()


def play(game):
    """What this program does with a game. Put your own code here."""
    for message in game.messages():
        type, name, data = message['type'], message.get('name'), message.get('data')
        if type == 'ready':
            game.send('load', data={'state': {'player': 'Python'}})
        elif type == 'loaded':
            print(f'{name} is loaded: {data}', flush=True)
        elif type == 'message':
            print(f'{name}: {data}', flush=True)
            if name == 'hit':
                game.send('message', 'color', 0xFFB224 if data['count'] % 2 else 0x5CC8FF)
        elif type == 'error':
            print(f'Error: {data["message"]}', flush=True)


class Handler(SimpleHTTPRequestHandler):
    # What Windows says about these can be wrong, and browsers insist on it.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.wasm': 'application/wasm',
    }

    def do_GET(self):
        address = f'127.0.0.1:{self.server.server_port}'
        # Other web sites must not reach the game through the browser.
        if self.headers['Host'] != address:
            self.send_error(403)
        elif self.path != '/host':
            super().do_GET()
        elif self.headers['Origin'] != f'http://{address}' or 'Sec-WebSocket-Key' not in self.headers:
            self.send_error(403)
        else:
            self.talk()

    def talk(self):
        key = self.headers['Sec-WebSocket-Key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
        self.send_response(101)
        self.send_header('Upgrade', 'websocket')
        self.send_header('Connection', 'Upgrade')
        self.send_header('Sec-WebSocket-Accept', base64.b64encode(hashlib.sha1(key.encode()).digest()).decode())
        self.end_headers()
        self.close_connection = True
        try:
            play(Game(self.rfile, self.wfile))
        except ConnectionError:
            pass

    def log_message(self, *_):
        pass


def main():
    options = argparse.ArgumentParser(description='Runs an exported game in the browser and talks to it.')
    options.add_argument('folder')
    # Saved games belong to the address, so it should stay the same.
    options.add_argument('--port', type=int, default=8137)
    options.add_argument('--no-browser', action='store_true')
    chosen = options.parse_args()
    server = ThreadingHTTPServer(('127.0.0.1', chosen.port), lambda *each: Handler(*each, directory=chosen.folder))
    server.daemon_threads = True
    address = f'http://127.0.0.1:{server.server_port}/?host=/host'
    print(address, flush=True)
    if not chosen.no_browser:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
