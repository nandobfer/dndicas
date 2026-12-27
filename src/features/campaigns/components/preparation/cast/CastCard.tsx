"use client"

import { Loader2, RotateCcw, UserRound, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Checkbox } from "@/core/ui/checkbox"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import { cn } from "@/lib/utils"
import { SHEET_KIND_LABELS } from "../../../cast/constants"
import type { CastMemberDto } from "../../../cast/dto"
import { issueText } from "../../../cast/issues"
import { CAST_STATUS_LABELS, castStatus, optionalReview, type CastStatus } from "../../../cast/view"
import { plural } from "../materials/materials-ui"

const COLORS: Record<CastStatus, string> = { choice: rarityColors.legendary, working: rarityColors.rare, failed: rarityColors.artifact, todo: rarityColors.common, decide: rarityColors.legendary, ready: rarityColors.uncommon, gone: rarityColors.common }
export const StatusMark = ({ member }: { member: CastMemberDto }) => {
    const status = castStatus(member)
    return <RarityChip color={COLORS[status]}>{CAST_STATUS_LABELS[status]}</RarityChip>
}
const tag = "rounded-full border border-white/15 px-2 py-0.5 text-[11px] text-white/70"

/** As duas perguntas do elenco: de onde vem a ficha e quem é. */
export function CastTags({ member }: { member: CastMemberDto }) {
    const { choice, creature } = member.sheet
    const who = member.count > 1 ? `Grupo de ${member.count}` : member.entry || member.person || member.keep ? "Recorrente" : "Só neste encontro"
    return (
        <>
            {choice && <span className={tag}>{SHEET_KIND_LABELS[choice.kind]}{creature ? `: ${creature}` : ""}</span>}
            <span className={tag}>{who}</span>
        </>
    )
}

export function Portrait({ src, name, className }: { src: string | null; name: string; className?: string }) {
    return (
        <span className={cn("grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl border border-white/10 bg-white/[0.04] text-white/40", className)}>
            {src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={src} alt={`Retrato de ${name}`} loading="lazy" className="size-full object-cover" />
            ) : (
                <UserRound className="size-5" aria-hidden />
            )}
        </span>
    )
}

interface Props {
    member: CastMemberDto
    editable: boolean
    busy: boolean
    picked: boolean
    onPick: () => void
    onOpen: () => void
    onRetry: () => void
    onCancel: () => void
}

export function CastCard({ member, editable, busy, picked, onPick, onOpen, onRetry, onCancel }: Props) {
    const status = castStatus(member)
    const ready = member.sheets.filter((sheet) => sheet.state === "ready")
    const total = member.sheets.filter((sheet) => sheet.state !== "gone").length
    const failure = member.sheet.failure ?? member.image.failure
    return (
        <li data-testid="cast-card" className="flex flex-wrap items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-sm">
            {editable && <Checkbox className="mt-4" checked={picked} aria-label={`Escolher ${member.name}`} onCheckedChange={onPick} />}
            <Portrait src={ready.find((sheet) => sheet.image)?.image ?? null} name={member.name} />
            <div className="min-w-0 flex-1 basis-48 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="max-w-full break-words rounded text-left font-semibold text-white underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60" onClick={onOpen}>
                        {member.name}
                        {member.count > 1 && ` ×${member.count}`}
                    </button>
                    <StatusMark member={member} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                    <CastTags member={member} />
                    {status === "ready" && optionalReview(member) && <span className={tag}>Revisão opcional</span>}
                </div>
                {status === "decide" && <p className="break-words text-xs text-amber-200">{issueText(member.issues[0]!)}</p>}
                {ready.length > 0 && (
                    <p className="text-xs text-white/60">
                        {ready.length === 1 && total === 1 && ready[0]!.hp ? `PV ${ready[0]!.hp.current} de ${ready[0]!.hp.max}` : `${ready.length} de ${plural(total, ["ficha pronta", "fichas prontas"])}`}
                        {member.warnings.length > 0 && ` · ${plural(member.warnings.length, ["observação", "observações"])}`}
                    </p>
                )}
                {failure && !member.busy && <p className="text-xs text-red-200">{failure}</p>}
            </div>
            {member.busy && (
                <span role="status" className="flex items-center gap-2 text-xs text-white/70">
                    <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> {member.sheet.state === "ready" ? "Cuidando da imagem" : "Preparando a ficha"}
                </span>
            )}
            {editable && member.busy && (
                <Button size="sm" variant="ghost" disabled={busy} aria-label={`Parar ${member.name}`} onClick={onCancel}>
                    <X aria-hidden /> Parar
                </Button>
            )}
            {editable && status === "choice" && (
                <Button size="sm" variant="outline" aria-label={`Escolher quem é ${member.name}`} onClick={onOpen}>
                    Escolher
                </Button>
            )}
            {editable && status === "decide" && (
                <Button size="sm" variant="outline" aria-label={`Resolver a ficha de ${member.name}`} onClick={onOpen}>
                    Resolver
                </Button>
            )}
            {editable && status === "failed" && (
                <Button size="sm" variant="outline" disabled={busy} aria-label={`Tentar de novo: ${member.name}`} onClick={onRetry}>
                    <RotateCcw aria-hidden /> Tentar de novo
                </Button>
            )}
        </li>
    )
}
