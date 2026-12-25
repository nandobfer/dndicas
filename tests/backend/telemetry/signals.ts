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
