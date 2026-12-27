"use client"

import { useId } from "react"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { COPY_LIMITS, COPY_VERSION_LABELS, type CopyTargetKind, type CopyVersion } from "../../adventures/constants"
import { countTexts, levelsText, sizeText } from "../../adventures/labels"
import { firstLevel, shiftLevels } from "../../adventures/levels"
import type { ExpectedParty } from "../../adventures/schema"
import type { CopyPreviewDto } from "../../adventures/types"
import { DIFFICULTIES, RATING_LABELS } from "../../encounters/constants"
import { CAMPAIGN_FORMAT_TEXTS, type CampaignFormat } from "../../format/constants"
import { draftGroup, type FormatDraft, type FormatErrors, type FormatField } from "../../format/view"
import { FormatFields, FormatSelector } from "../FormatFields"

const INHERITED: Record<"all" | "minutes" | "rest", (source: string) => string> = {
    all: (source) => `O que está preenchido veio de “${source}”: confirme ou troque.`,
    minutes: (source) => `A duração veio de “${source}”: confirme ou troque.`,
    rest: (source) => `O que você não mudou veio de “${source}”.`,
}
const OWN = "de-cada-encontro"
const DIFFICULTY_OPTIONS = [{ value: OWN as string, label: "A de cada encontro" }, ...DIFFICULTIES.map((value) => ({ value: value as string, label: RATING_LABELS[value] }))]

export function FinishStep({
    kind,
    preview,
    source,
    target,
    version,
    name,
    onName,
    nameError,
    difficulty,
    onDifficulty,
    format,
    onFormat,
    formatErrors,
    inherited,
    base,
    askFormat,
    named,
}: {
    kind: CopyTargetKind
    preview: CopyPreviewDto | null
    source: string
    target?: string
    version: CopyVersion
    name: string
    onName: (name: string) => void
    nameError?: string
    /** Nulo: a de cada encontro. */
    difficulty: ExpectedParty["difficulty"] | null
    onDifficulty: (difficulty: ExpectedParty["difficulty"] | null) => void
    format: FormatDraft
    onFormat: (format: FormatDraft, fields: FormatField[]) => void
    formatErrors: FormatErrors | null
    /** O que está preenchido e veio da origem. `rest`: o mestre já mudou uma parte. */
    inherited: "all" | "minutes" | "rest" | null
    /** Nível previsto na origem. */
    base: number | null
    /** A origem não diz o formato: o mestre escolhe antes de criar. */
    askFormat: boolean
    /** O da mesa nova, enquanto se sabe: dá nome ao campo. */
    named: CampaignFormat
}) {
    const chapters = (preview?.levels ?? []).map((row) => ({ ...row, levels: row.from }))
    const first = firstLevel(chapters)
    const { players, level } = draftGroup(format)
    const by = first === null || level === null ? 0 : level - first
    const id = useId()
    return (
        <div className="space-y-4">
            {kind !== "existing" && (
                <Field id="copy-name" label={kind === "adventure" ? "Nome da aventura" : CAMPAIGN_FORMAT_TEXTS[named].name} error={nameError}>
                    <Input id="copy-name" required maxLength={COPY_LIMITS.name} value={name} onChange={(event) => onName(event.target.value)} />
                </Field>
            )}
            {askFormat && (
                <div className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3">
                    <p role="status" className="text-sm text-amber-100">
                        “{source}” foi guardada sem dizer se era uma campanha ou uma one-shot. Escolha para continuar.
                    </p>
                    <FormatSelector value={null} onChange={(value) => onFormat({ ...format, format: value }, ["format"])} />
                </div>
            )}
            {kind === "campaign" && !askFormat && <FormatFields expanded value={format} errors={formatErrors} onChange={onFormat} hint={inherited ? INHERITED[inherited](source) : undefined} />}
            {kind === "campaign" && (
                <section aria-label="Grupo previsto" className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                    <div>
                        <h4 className="text-sm font-semibold text-white">Grupo previsto</h4>
                        <p className="text-xs text-white/60">Serve para calcular a dificuldade até os jogadores criarem as fichas. Nenhuma criatura muda sozinha: as sugestões ficam em “Ajustar para este grupo”.</p>
                    </div>
                    {players !== null && level !== null ? (
                        <div className="space-y-1.5">
                            <p id={id} className="text-xs font-semibold">
                                Dificuldade desejada
                            </p>
                            <OptionTabs aria-labelledby={id} options={DIFFICULTY_OPTIONS} value={difficulty ?? OWN} onChange={(next) => onDifficulty(DIFFICULTIES.find((known) => known === next) ?? null)} />
                        </div>
                    ) : (
                        <p className="text-xs text-white/60">Sem o número de jogadores e o nível, a dificuldade só é calculada quando houver fichas.</p>
                    )}
                    {first !== null && level !== first && (
                        <p className="flex flex-wrap items-center gap-x-1 text-xs text-white/60">
                            Na origem, começa no nível {first}.
                            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onFormat({ ...format, level: String(first) }, ["level"])}>
                                Usar nível {first}
                            </Button>
                        </p>
                    )}
                    {!!preview?.counts.pregens && level !== null && level !== (base ?? first ?? level) && <p className="text-xs text-amber-100">As fichas dos personagens preparados continuam no nível em que estão. Confira-as antes de disponibilizá-las.</p>}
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
