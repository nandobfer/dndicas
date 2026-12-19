import { request } from "node:https"
import { randomBytes } from "node:crypto"
import { lookup } from "node:dns"
import { BlockList } from "node:net"
import type { DiagnosticCode } from "../diagnostics"

const blocked = new BlockList()
for (const range of [
    "0.0.0.0/8",
    "10.0.0.0/8",
    "100.64.0.0/10",
    "127.0.0.0/8",
    "169.254.0.0/16",
    "172.16.0.0/12",
    "192.0.0.0/24",
    "192.168.0.0/16",
    "198.18.0.0/15",
    "224.0.0.0/3",
]) {
    const [ip, bits] = range.split("/")
    blocked.addSubnet(ip, Number(bits))
}
export function probeFailure(code?: string): DiagnosticCode {
    return /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(code ?? "") ? "TLS" : "PUBLIC"
}
// Só após falha opaca do navegador. Sem ingresso, cookies ou redirecionamento.
export function probePublic(url: string, origin: string): Promise<DiagnosticCode> {
    const target = new URL(url)
    if (target.protocol !== "wss:" || target.port || !/^[a-z0-9.-]+\.[a-z]+$/i.test(target.hostname)) return Promise.resolve("PUBLIC")
    target.protocol = "https:"
    return new Promise((resolve) => {
        const req = request(target, {
            agent: false,
            family: 4,
            signal: AbortSignal.timeout(4000),
            lookup(host, _, callback) {
                lookup(host, 4, (err, ip) => {
                    if (err || blocked.check(ip)) return callback(err ?? Error("Destino indisponível"), "", 4)
                    callback(null, ip, 4)
                })
            },
            headers: {
                Origin: origin,
                Connection: "Upgrade",
                Upgrade: "websocket",
                "Sec-WebSocket-Version": "13",
                "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
            },
        })
        req.on("upgrade", (_, socket) => {
            socket.destroy()
            resolve("PUBLIC")
        })
        req.on("response", (response) => {
            response.destroy()
            const status = response.statusCode
            if (status === 403 && response.headers["x-websocket-error"] === "origin-rejected") return resolve("ORIGIN")
            // Uma recusa genérica pode vir do proxy, do serviço ou de outra política de acesso.
            resolve(status === 200 || status === 426 ? "PROXY" : "PUBLIC")
        })
        req.on("error", (e: NodeJS.ErrnoException) => resolve(probeFailure(e.code)))
        req.end()
    })
}
