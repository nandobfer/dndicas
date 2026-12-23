import { once } from "node:events"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { expect, it, vi } from "vitest"
import { HttpMetrics } from "@/lib/observability/metrics"
import { metricsHandler, observeHttp } from "@/lib/observability/prometheus"

function scrape(address?: string, url = "/metrics", method = "GET") {
    const req = {
        method, url, socket: { remoteAddress: address },
        headers: { "x-forwarded-for": "192.168.176.10", "x-real-ip": "192.168.176.10", forwarded: "for=192.168.176.10" },
    } as unknown as IncomingMessage
    const res = { writeHead: vi.fn().mockReturnThis(), end: vi.fn() }
    metricsHandler(new HttpMetrics())(req, res as unknown as ServerResponse)
    return { status: res.writeHead.mock.calls[0][0], body: res.end.mock.calls[0][0] }
}

it.each(["192.168.176.10", "::ffff:192.168.176.10"])("aceita apenas GET /metrics do Prometheus (%s)", (address) => {
    const { status, body } = scrape(address)
    expect(status).toBe(200)
    expect(body).toMatch(/dndicas_process_cpu_seconds_total \d/)
    expect(body).toMatch(/dndicas_process_resident_memory_bytes \d/)
    expect(body).toMatch(/dndicas_nodejs_heap_used_bytes \d/)
    expect(scrape(address, "/metrics?x=1").status).toBe(404)
    expect(scrape(address, "/metrics", "POST").status).toBe(404)
})

it.each([undefined, "127.0.0.1", "::1", "::ffff:192.168.176.11", "192.168.176.100"])("recusa %s mesmo com cabeçalhos forjados", (address) => {
    expect(scrape(address)).toEqual({ status: 403, body: undefined })
})

it("mede HTTP real incluindo erros e desconexões, sem propagar identificadores", async () => {
    const metrics = new HttpMetrics()
    const server = createServer((req, res) => {
        if (req.url?.includes("abortar")) return res.destroy()
        res.writeHead(Number(req.headers.status)).end()
    })
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const stop = observeHttp(metrics)
    try {
        const address = server.address()
        if (!address || typeof address === "string") throw Error("Sem porta local")
        const base = `http://127.0.0.1:${address.port}/api/campaigns`
        const post = (path: string, status: number) => fetch(base + path, { method: "POST", headers: { status: String(status) } })
        await post("", 201)
        await post("/invites/segredo", 403)
        await post("/segredo/scenes/xyz/activate", 200)
        await post("/segredo/table/commands?token=privado", 500)
        await post("/outra/table/commands", 200)
        await expect(post("/abortar/table/commands", 200)).rejects.toThrow()
        await vi.waitFor(() => expect(metrics.render()).toContain('operation="table_write",result="aborted"} 1'))
        const body = metrics.render()
        expect(body).toContain('operation="campaign_create",result="success"} 1')
        expect(body).toContain('operation="campaign_join",result="client_error"} 1')
        expect(body).toContain('operation="scene_publish",result="success"} 1')
        expect(body).toContain('operation="table_write",result="server_error"} 1')
        expect(body).toContain('dndicas_http_request_duration_seconds_bucket{operation="table_write",le="+Inf"} 3')
        expect(body).toContain('dndicas_http_request_duration_seconds_count{operation="table_write"} 3')
        expect(body).toContain("dndicas_http_requests_in_flight 0")
        expect(body).not.toMatch(/segredo|privado|xyz|outra|abortar|token|commands/)
    } finally {
        stop()
        server.close()
    }
})
