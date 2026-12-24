import type { IncomingMessage, ServerResponse } from "node:http"

// A classificação ocorre antes dos rewrites do Next. Nenhum segmento livre vira label.
function operationOf(request: IncomingMessage) {
    const path = (request.url ?? "").split("?", 1)[0]
    const [, root, section, resource, area, detail] = path.split("/")
    const post = request.method === "POST"
    if (root === "_next") return "next_assets"
    if (root !== "api") return "web"
    if (section === "campaigns") {
        if (!resource && post) return "campaign_create"
        if (resource === "invites" && post) return "campaign_join"
        if (area === "scenes" && post && path.endsWith("/activate")) return "scene_publish"
        if (area === "table") {
            if (detail === "rolls") return "table_rolls"
            if (detail === "combat") return "table_combat"
            return request.method === "GET" ? "table_read" : "table_write"
        }
        return request.method === "GET" ? "campaign_read" : "campaign_write"
    }
    if (section === "maddox") return "maddox"
    if (section === "auth") return "auth"
    if (section === "search") return "search"
    if (section === "character-sheets") return "sheets"
    if (section === "dice") return "dice"
    return "other_api"
}

const bounds = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]
function counters() {
    return {
        results: { success: 0, client_error: 0, server_error: 0, aborted: 0 },
        buckets: bounds.map(() => 0),
        count: 0,
        seconds: 0,
    }
}

export class HttpMetrics {
    private readonly operations = new Map<ReturnType<typeof operationOf>, ReturnType<typeof counters>>()
    private active = 0

    observe(request: IncomingMessage, response: ServerResponse) {
        const operation = operationOf(request)
        const started = performance.now()
        this.active++
        // close também ocorre depois de finish no HTTP/1.1 com keep-alive e nas desconexões antecipadas.
        response.once("close", () => {
            this.active--
            const duration = (performance.now() - started) / 1000
            const stats = this.operations.get(operation) ?? counters()
            const result = !response.writableFinished ? "aborted" : response.statusCode >= 500 ? "server_error" : response.statusCode >= 400 ? "client_error" : "success"
            stats.results[result]++
            stats.count++
            stats.seconds += duration
            bounds.forEach((bound, i) => { if (duration <= bound) stats.buckets[i]++ })
            this.operations.set(operation, stats)
        })
    }

    render() {
        const memory = process.memoryUsage()
        const cpu = process.cpuUsage()
        const lines: string[] = []
        function metric(name: string, value: number, type = "gauge") {
            lines.push(`# TYPE dndicas_${name} ${type}`, `dndicas_${name} ${value}`)
        }
        metric("process_uptime_seconds", process.uptime())
        metric("process_cpu_seconds_total", (cpu.user + cpu.system) / 1e6, "counter")
        metric("process_resident_memory_bytes", memory.rss)
        metric("nodejs_heap_used_bytes", memory.heapUsed)
        metric("nodejs_heap_total_bytes", memory.heapTotal)
        metric("http_requests_in_flight", this.active)
        lines.push("# TYPE dndicas_http_requests_total counter")
        for (const [operation, stats] of this.operations) {
            for (const [result, value] of Object.entries(stats.results)) {
                lines.push(`dndicas_http_requests_total{operation="${operation}",result="${result}"} ${value}`)
            }
        }
        const name = "dndicas_http_request_duration_seconds"
        lines.push(`# TYPE ${name} histogram`)
        for (const [operation, stats] of this.operations) {
            const label = `operation="${operation}"`
            bounds.forEach((bound, i) => lines.push(`${name}_bucket{${label},le="${bound}"} ${stats.buckets[i]}`))
            lines.push(`${name}_bucket{${label},le="+Inf"} ${stats.count}`, `${name}_sum{${label}} ${stats.seconds}`, `${name}_count{${label}} ${stats.count}`)
        }
        return lines.join("\n") + "\n"
    }
}
