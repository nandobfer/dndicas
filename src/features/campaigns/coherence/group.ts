import { NATURES, SEVERITIES, type CoherenceKind, type Nature, type Severity } from "./constants"
import type { Finding, FindingGroup } from "./types"

/** Grupos por causa, na ordem em que o mestre deve olhar (DND-143). Módulo puro: tela e servidor. */
const rank = ({ severity, nature }: Pick<Finding, "severity" | "nature">) => SEVERITIES.indexOf(severity) * NATURES.length + NATURES.indexOf(nature)

export function groupFindings<T extends Finding>(findings: readonly T[]): (Omit<FindingGroup, "findings"> & { findings: T[] })[] {
    return [...Map.groupBy(findings, (row) => row.root)]
        .map(([root, rows]) => {
            const sorted = rows.toSorted((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, "pt-BR"))
            return { root, title: sorted[0]!.rootTitle, severity: sorted[0]!.severity, findings: sorted }
        })
        .sort((a, b) => rank(a.findings[0]!) - rank(b.findings[0]!) || b.findings.length - a.findings.length || a.title.localeCompare(b.title, "pt-BR"))
}

export interface FindingFilter {
    kind: CoherenceKind | null
    nature: Nature | null
}
export const matches = ({ kind, nature }: FindingFilter, row: Pick<Finding, "kind" | "nature">) => (!kind || row.kind === kind) && (!nature || row.nature === nature)

/** O que falta conferir não entra na conta dos problemas. */
export function countFindings(findings: readonly Pick<Finding, "severity" | "nature">[]): Record<Severity | "missing", number> {
    const count = { blocks: 0, attention: 0, detail: 0, missing: 0 }
    for (const { severity, nature } of findings) count[nature === "missing" ? "missing" : severity]++
    return count
}
