"""Shows the BiS Finder page to this computer only, until the website is online. SimC runs inside the page, not here."""
import http.server, os, sys, threading, time, webbrowser
SITE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'site'); T = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.simc': 'text/plain; charset=utf-8', '.txt': 'text/plain', '.bin': 'application/octet-stream'}
L = threading.Lock(); OPEN = 0; SEEN = False; GONE = time.time()
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def do_GET(self):
        global OPEN, SEEN, GONE
        u = self.path.split('?')[0].strip('/') or 'index.html'
        if self.headers.get('Host') != '127.0.0.1:%d' % PORT: return self.send_error(403)
        if u == 'alive':                     # stays open as long as the page is open
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.send_header('Connection', 'close'); self.end_headers()
            with L: OPEN += 1; SEEN = True
            try:
                while True: self.wfile.write(b': hi\n\n'); self.wfile.flush(); time.sleep(1)
            except OSError: pass
            with L: OPEN -= 1; GONE = time.time()
            self.close_connection = True; return
        if u not in os.listdir(SITE): return self.send_error(404)
        b = open(os.path.join(SITE, u), 'rb').read()
        if u == 'index.html': b = b.replace(b'<script src="search.js">', b"<script>new EventSource('/alive')</script><script src=\"search.js\">")
        self.send_response(200); self.send_header('Content-Type', T.get(os.path.splitext(u)[1], 'application/octet-stream')); self.send_header('Content-Length', str(len(b)))
        for k, v in (('Cross-Origin-Opener-Policy', 'same-origin'), ('Cross-Origin-Embedder-Policy', 'require-corp'), ('Cache-Control', 'no-store')): self.send_header(k, v)
        self.end_headers(); self.wfile.write(b)
class S(http.server.ThreadingHTTPServer):
    daemon_threads = True; allow_reuse_address = os.name != 'nt'      # Windows would let two programs share one address
    def handle_error(self, *a): pass
for p in (8377, 8378, 8379, 0):              # the same address every time, because the browser stores results per address
    try: srv = S(('127.0.0.1', p), H); break
    except OSError: pass
PORT = srv.server_address[1]; U = 'http://127.0.0.1:%d/' % PORT; threading.Thread(target=srv.serve_forever, daemon=True).start()
try: print('The page is open at ' + U + '\nThis window closes by itself when you close the page.', flush=True)
except Exception: pass
if '--no-browser' not in sys.argv: webbrowser.open(U)
while True:
    time.sleep(.5)
    with L: n, s, g = OPEN, SEEN, GONE
    if n == 0 and time.time() - g > (6 if s else 300): os._exit(0)
