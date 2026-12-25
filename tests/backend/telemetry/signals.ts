import { telemetry } from "@/features/telemetry/server/telemetry"

/** Liga a coleta deste processo de teste. Cada arquivo tem o próprio processo. */
export const collect = () => telemetry.configure({ enabled: true, sampleRate: 1 })

/** Valor publicado, como o Prometheus o lê: soma as séries que têm estes rótulos (cada tipo de erro é uma). Ausente vale zero. */
export const published = (name: string, labels: Record<string, string> = {}) =>
    telemetry
        .render()
        .split("\n")
        .filter((row) => (row.startsWith(`${name}{`) || row.startsWith(`${name} `)) && Object.entries(labels).every(([key, value]) => row.includes(`${key}="${value}"`)))
        .reduce((total, row) => total + Number(row.slice(row.lastIndexOf(" ") + 1)), 0)

/** Contagem de uma operação de Campanhas por resultado, só com o que não é zero. */
export function outcomes(operation: string) {
    const rows = [...telemetry.render().matchAll(/^dndicas_campaign_operations_total\{operation="([^"]+)",result="([^"]+)"\} (\d+)$/gm)]
    return Object.fromEntries(rows.filter(([, name, , value]) => name === operation && value !== "0").map(([, , result, value]) => [result!, Number(value)]))
}

function preparationSeries() {
    const rows = [...telemetry.render().matchAll(/^dndicas_preparation_(\w+)(?:\{([^}]*)\})? (\S+)$/gm)]
    return new Map(rows.map(([, series, labels = "", value]) => [`${series} ${[...labels.matchAll(/="([^"]*)"/g)].map(([, text]) => text!).join("/")}`, Number(value)]))
}
let start = new Map<string, number>()
/** Liga a coleta e passa a contar daqui: os contadores do processo só sobem, e cada caso olha o que ele somou. */
export function fresh() {
    collect()
    start = preparationSeries()
}
/** O que o caso somou a uma série da Preparação: rótulos na ordem do catálogo, unidos por "/". `first`: só este primeiro rótulo. */
export function preparation(series: string, first?: string): Record<string, number> {
    const added = [...preparationSeries()].flatMap(([key, value]) => {
        const [name, labels] = [key.slice(0, key.indexOf(" ")), key.slice(key.indexOf(" ") + 1)]
        const more = Math.round((value - (start.get(key) ?? 0)) * 1e6) / 1e6
        if (name !== series || !more || (first && labels !== first && !labels.startsWith(`${first}/`))) return []
        return [[first ? labels.slice(first.length + 1) : labels, more] as const]
    })
    return Object.fromEntries(added)
}
/** Desfechos de uma operação da Preparação que o caso somou. */
export const results = (operation: string) => preparation("operations_total", operation)
