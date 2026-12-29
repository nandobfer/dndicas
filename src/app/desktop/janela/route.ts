/** Superfície vazia das janelas auxiliares do Dndicas Desktop: quem a preenche é a mesa aberta na janela principal. Não lê sessão nem dados. */
const SURFACE = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dndicas</title>
<style>html,body{height:100%;margin:0;background:#020617;color:#cbd5e1;font-family:system-ui,sans-serif}[data-desktop-surface]:not([hidden]){position:fixed;inset:0;display:grid;place-content:center;text-align:center;padding:1rem}</style>
</head>
<body><p data-desktop-surface role="status">Aguardando a mesa…</p></body>
</html>`

export const dynamic = "force-static"

export function GET() {
    return new Response(SURFACE, {
        headers: {
            "Content-Type": "text/html; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
        },
    })
}
