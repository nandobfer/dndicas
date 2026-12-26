"use client"

import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { COPY_LIMITS, COPY_VERSION_LABELS, type CopyTargetKind, type CopyVersion } from "../../adventures/constants"
import { countTexts, levelsText, sizeText } from "../../adventures/labels"
import { firstLevel, shiftLevels } from "../../adventures/levels"
import type { ExpectedParty } from "../../adventures/schema"
import type { CopyPreviewDto } from "../../adventures/types"
import type { FormatDraft, FormatErrors } from "../../format/view"
import { FormatFields } from "../FormatFields"
import { PartyFields } from "./PartyFields"

export function FinishStep({
    kind,
    preview,
    source,
    target,
    version,
    name,
    onName,
    nameError,
    party,
    onParty,
    format,
    onFormat,
    formatErrors,
    inherited,
}: {
    kind: CopyTargetKind
    preview: CopyPreviewDto | null
    source: string
    target?: string
    version: CopyVersion
    name: string
    onName: (name: string) => void
    nameError?: string
    party: ExpectedParty
    onParty: (party: ExpectedParty) => void
    format: FormatDraft
    onFormat: (format: FormatDraft) => void
    formatErrors: FormatErrors | null
    /** A duração na tela é a da origem. */
    inherited: boolean
}) {
    const chapters = (preview?.levels ?? []).map((row) => ({ ...row, levels: row.from }))
    const first = firstLevel(chapters)
    const by = first === null ? 0 : party.level - first
    return (
        <div className="space-y-4">
            {kind !== "existing" && (
                <Field id="copy-name" label={kind === "adventure" ? "Nome da aventura" : "Nome da campanha"} error={nameError}>
                    <Input id="copy-name" required maxLength={COPY_LIMITS.name} value={name} onChange={(event) => onName(event.target.value)} />
                </Field>
            )}
            {kind === "campaign" && <FormatFields bare value={format} errors={formatErrors} onChange={onFormat} hint={inherited ? `A duração veio de “${source}”: confirme ou troque.` : undefined} />}
            {kind === "campaign" && (
                <section aria-label="Grupo previsto" className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                    <div>
                        <h4 className="text-sm font-semibold text-white">Grupo previsto</h4>
                        <p className="text-xs text-white/60">Serve para calcular a dificuldade até os jogadores criarem as fichas. Nenhuma criatura muda sozinha: as sugestões ficam em “Ajustar para este grupo”.</p>
                    </div>
                    <PartyFields value={party} onChange={onParty} />
                    {by !== 0 && (
                        <div className="space-y-1">
                            <p className="text-xs font-semibold text-white/80">Níveis dos capítulos</p>
                            <ul className="space-y-0.5 text-sm text-white/80">
                                {chapters.map((row) => (
                                    <li key={row.id} className="break-words">
                                        {row.title}: {levelsText(row.from)} → <strong className="text-white">{levelsText(shiftLevels(row.from, by))}</strong>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </section>
            )}
            {preview ? (
                <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
                    <Row label="Origem">{`${source} · ${COPY_VERSION_LABELS[version]}`}</Row>
                    {kind === "existing" && <Row label="Destino">{target}</Row>}
                    <Row label="Vai">{countTexts(preview.counts).join(", ") || "Só o que já está no destino"}</Row>
                    <Row label="Espaço">{sizeText(preview.bytes)}</Row>
                    <Row label="Livre no destino">{preview.free ? `${sizeText(preview.free)} para materiais` : "Sem espaço para materiais"}</Row>
                </dl>
            ) : (
                <div role="status" aria-label="Conferindo a cópia" className="space-y-2">
                    <Skeleton className="h-4 w-72" />
                    <Skeleton className="h-4 w-56" />
                </div>
            )}
            <p className="text-xs text-white/60">
                Ficam de fora: jogadores, convites, fichas e notas pessoais, o que cada um descobriu, partidas, combates, rolagens, gravações e o progresso do grupo.
                {kind === "existing" ? " O que chega entra no fim do plano e só para o mestre." : " Tudo chega só para o mestre."}
            </p>
        </div>
    )
}

function Row({ label, children }: { label: string; children?: string }) {
    return (
        <>
            <dt className="text-white/50">{label}</dt>
            <dd className="min-w-0 break-words text-white/90">{children}</dd>
        </>
    )
}
