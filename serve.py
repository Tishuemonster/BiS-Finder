"""Shows the BiS Finder page on this computer only, without the website. SimC runs inside the page, not here.

The page keeps one connection open. When it closes, this program ends too, so nothing is left running.
"""
import http.server
import os
import sys
import threading
import time
import webbrowser

SITE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'site')
# the same address every time, because the browser stores results per address. 0 means "any free one".
PORTS = (8377, 8378, 8379, 0)
SECONDS_AFTER_CLOSING = 6     # long enough to survive a refresh of the page
SECONDS_TO_OPEN = 300         # if the page never opens, stop after this
TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.simc': 'text/plain; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
}
KEEP_OPEN_CODE = b"new EventSource('/alive')"


def read_headers():
    """The same security settings as the real website."""
    with open(os.path.join(SITE, '_headers'), encoding='utf-8') as file:
        return [line.strip().split(': ', 1) for line in file if line.startswith('  ')]


def list_files():
    """Only these files can be opened, nothing else on this computer."""
    found = set()
    for folder, _, names in os.walk(SITE):
        for name in names:
            path = os.path.relpath(os.path.join(folder, name), SITE)
            found.add(path.replace(os.sep, '/'))
    return found


HEADERS = read_headers()
FILES = list_files()


class OpenPages:
    """Counts how many pages are open."""

    def __init__(self):
        self.lock = threading.Lock()
        self.count = 0
        self.was_opened = False
        self.last_change = time.time()

    def add(self, number):
        with self.lock:
            self.count += number
            self.was_opened = True
            self.last_change = time.time()

    def should_stop(self):
        with self.lock:
            patience = SECONDS_AFTER_CLOSING if self.was_opened else SECONDS_TO_OPEN
            return self.count == 0 and time.time() - self.last_change > patience


pages = OpenPages()


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def do_GET(self):
        # other websites must not be able to talk to this program
        if self.headers.get('Host') != '127.0.0.1:%d' % self.server.server_address[1]:
            return self.send_error(403)
        name = self.path.split('?')[0].strip('/') or 'index.html'
        if name == 'alive':
            return self.stay_open()
        if name == 'alive.js':
            return self.send_file(name, KEEP_OPEN_CODE)
        if name not in FILES:
            return self.send_error(404)
        with open(os.path.join(SITE, name), 'rb') as file:
            content = file.read()
        if name == 'index.html':
            first_script = b'<script src="search.js">'
            content = content.replace(first_script, b'<script src="alive.js"></script>' + first_script)
        self.send_file(name, content)

    def send_file(self, name, content):
        kind = TYPES.get(os.path.splitext(name)[1], 'application/octet-stream')
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        for header, value in HEADERS:
            self.send_header(header, value)
        self.end_headers()
        self.wfile.write(content)

    def stay_open(self):
        """This connection stays open for as long as the page is open."""
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Connection', 'close')
        self.end_headers()
        self.close_connection = True
        pages.add(1)
        try:
            while True:
                self.wfile.write(b': hi\n\n')
                self.wfile.flush()
                time.sleep(1)
        except OSError:
            pass    # the page was closed
        pages.add(-1)


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != 'nt'    # Windows would let two programs share one address

    def handle_error(self, *args):
        pass    # a closed page is not a problem


def start_server():
    for port in PORTS:
        try:
            return Server(('127.0.0.1', port), Handler)
        except OSError:
            continue    # another program uses this one
    sys.exit('No free address was found on this computer.')


def main():
    server = start_server()
    address = 'http://127.0.0.1:%d/' % server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print('The page is open at ' + address, flush=True)
    print('This window closes by itself when you close the page.', flush=True)
    if '--no-browser' not in sys.argv:
        webbrowser.open(address)
    while not pages.should_stop():
        time.sleep(0.5)


if __name__ == '__main__':
    main()
