import { subscribe, unsubscribe } from "node:diagnostics_channel"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { isProductionDeployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { HttpMetrics } from "./metrics"

const port = 9464
const runtime = globalThis as typeof globalThis & { dndicasMetrics?: ReturnType<typeof createServer> }

export function metricsHandler(metrics: HttpMetrics) {
    return (req: IncomingMessage, res: ServerResponse) => {
        if (req.socket.remoteAddress?.replace(/^::ffff:/i, "") !== "192.168.176.10") {
            res.writeHead(403, { Connection: "close" }).end()
            return
        }
        if (req.method !== "GET" || req.url !== "/metrics") {
            res.writeHead(404).end()
            return
        }
        res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8", "Cache-Control": "no-store" })
        res.end(metrics.render() + telemetry.render())
    }
}

export function observeHttp(metrics: HttpMetrics) {
    const requests = "http.server.request.start"
    const observe = (message: unknown) => {
        const { request, response } = message as { request: IncomingMessage; response: ServerResponse }
        if (request.socket.localPort !== port) metrics.observe(request, response)
    }
    subscribe(requests, observe)
    return () => unsubscribe(requests, observe)
}

export function startPrometheus() {
    if (!isProductionDeployment() || runtime.dndicasMetrics) return
    const metrics = new HttpMetrics()
    const server = createServer(metricsHandler(metrics))
    runtime.dndicasMetrics = server
    const stop = observeHttp(metrics)
    const cleanup = () => {
        stop()
        if (runtime.dndicasMetrics === server) delete runtime.dndicasMetrics
    }
    server.once("close", cleanup)
    server.on("error", (err) => {
        logger.error({ err }, "[boot] Falha no servidor privado de métricas")
        if (!server.listening) cleanup()
    })
    server.listen(port, "0.0.0.0").unref()
}
