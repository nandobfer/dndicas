import { compareSeries, missingPairs } from "./compare"
import { BatchRefused, checkWindow } from "./contract"
import { EMPTY_CATALOG, extendCatalog, mergeSeries } from "./merge"
import { parseProductionBatch, type ProductionBatch } from "./production-contract"

/** O Opex de mentira dos testes, com a validação e a leitura de verdade da OPE-294. Só não há credencial, deploy nem banco. */
export function receive(raw: string, accepted: ProductionBatch[]): Response {
    try {
        const batch = parseProductionBatch(JSON.parse(raw))
        checkWindow(batch, new Date(0), new Date())
        accepted.push(batch)
        return Response.json({ success: true, data: { status: "accepted", batch: batch.batch, receivedAt: new Date().toISOString() } })
    } catch (error) {
        if (!(error instanceof BatchRefused)) throw error
        return Response.json({ success: false, code: error.code, details: error.details }, { status: error.status })
    }
}

/** O que o Prognóstico lê de uma versão: os lotes somados, os pares e o que falta para formar os outros. */
export function read(batches: readonly ProductionBatch[]) {
    const catalog = batches.reduce((known, batch) => extendCatalog(known, batch, "versão") ?? known, EMPTY_CATALOG),
        series = mergeSeries(...batches.map(({ measurements }) => measurements))
    return { series, pairs: compareSeries(series, catalog.dimensions).items, missing: missingPairs(series, catalog.dimensions) }
}
