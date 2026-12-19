"""Verifica o upgrade TLS e o sinal de origem sem ingressos ou dados da mesa."""
import argparse
import base64
import http.client
import os
from pathlib import Path
import socket
import ssl
import subprocess
import tempfile
import time
from urllib.parse import urlsplit


def check(host, port, context, origins):
    cases = [("/ws", origin, 101, None) for origin in origins]
    cases += [('/ws', origin, 403, 'origin-rejected') for origin in
              (None, 'https://recusada.invalid', origins[0] + '.invalid')]
    cases += [(path, origins[0], 404, None) for path in ('/internal', '/health')]
    for path, origin, expected, signal in cases:
        headers = {'Connection': 'Upgrade', 'Upgrade': 'websocket', 'Sec-WebSocket-Version': '13',
                   'Sec-WebSocket-Key': base64.b64encode(os.urandom(16)).decode()}
        if origin:
            headers['Origin'] = origin
        conn = http.client.HTTPSConnection(host, port, timeout=5, context=context)
        try:
            conn.request('GET', path, headers=headers)
            with conn.getresponse() as response:
                actual = response.getheader('X-WebSocket-Error')
                if (response.status, actual) != (expected, signal):
                    raise SystemExit(f'{path}: esperado HTTP {expected} com sinal {signal}; recebido HTTP {response.status}, contrato inválido')
                if expected == 101 and response.getheader('Upgrade', '').lower() != 'websocket':
                    raise SystemExit('Upgrade WebSocket ausente')
                print(path, response.status, actual or '-')
        finally:
            conn.close()


def local(root):
    snippets = Path(__file__).resolve().parents[2] / 'deploy/nginx'
    origins = ['https://a.example.org', 'https://b.example.org']
    (root / 'hocuspocus-origins.map').write_text(''.join(f'{origin} 0;\n' for origin in origins))
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1',
                    '-keyout', 'key.pem', '-out', 'cert.pem'], cwd=root, check=True, stderr=subprocess.DEVNULL)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    (root / 'nginx.conf').write_text(f'''daemon off; master_process off; pid nginx.pid;
error_log stderr warn;
events {{}}
http {{
    access_log off;
    client_body_temp_path body;
    proxy_temp_path proxy;
    fastcgi_temp_path fastcgi;
    scgi_temp_path scgi;
    uwsgi_temp_path uwsgi;
    include "{snippets}/hocuspocus-http.conf";
    server {{
        listen 127.0.0.1:{port} ssl;
        ssl_certificate cert.pem;
        ssl_certificate_key key.pem;
        include "{snippets}/hocuspocus-server.conf";
    }}
}}''')
    context = ssl.create_default_context(cafile=str(root / 'cert.pem'))
    with subprocess.Popen(['nginx', '-e', 'stderr', '-p', str(root), '-c', 'nginx.conf']) as server:
        try:
            for _ in range(50):
                if server.poll() is not None:
                    raise SystemExit('Falha ao iniciar o nginx isolado')
                try:
                    return check('127.0.0.1', port, context, origins)
                except ConnectionRefusedError:
                    time.sleep(.05)
            raise SystemExit('O nginx isolado não iniciou a tempo')
        finally:
            server.terminate()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--public', nargs=3, metavar=('HOST_WSS', 'ORIGEM_A', 'ORIGEM_B'))
    args = parser.parse_args()
    if args.public:
        host, *origins = args.public
        if len(set(origins)) != 2 or any(urlsplit(o).scheme != 'https' or o != 'https://' + str(urlsplit(o).hostname) for o in origins):
            parser.error('Informe duas origens HTTPS distintas sem caminho ou credenciais.')
        check(host, 443, ssl.create_default_context(), origins)
    else:
        with tempfile.TemporaryDirectory(prefix='dnd110-wss-') as directory:
            local(Path(directory))
