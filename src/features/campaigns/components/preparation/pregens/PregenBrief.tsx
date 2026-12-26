"use client"

import { useId, type ReactNode } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { PREGEN_LIMITS as L, PREGEN_ROLE_LABELS, PREGEN_ROLES, type PregenRole } from "../../../pregens/constants"
import type { BriefPatch, HolderBrief, MasterBrief, PublicBrief } from "../../../pregens/schema"
import type { PregenBrief } from "../../../pregens/types"

/** O que acompanha a ficha (DND-170), em três blocos separados por quem lê. */
export type BriefBlock = keyof PregenBrief
const EMPTY: Required<PregenBrief> = {
    public: { concept: "", role: null, hook: "", relations: [] },
    holder: { motivation: "", knowledge: "", secrets: "", roleplay: "", combat: "" },
    master: { ties: "", notes: "" },
}
const HOLDER_LABELS: Record<keyof HolderBrief, string> = { motivation: "Motivação", knowledge: "O que sabe", secrets: "Segredos", roleplay: "Como interpretar", combat: "Como lutar" }
const MASTER_LABELS: Record<keyof MasterBrief, string> = { ties: "Ligação com a trama", notes: "Suas anotações" }
const ROLE_OPTIONS = PREGEN_ROLES.map((value) => ({ value, label: PREGEN_ROLE_LABELS[value] }))

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
    <div>
        <dt className="text-xs font-semibold text-white/60">{label}</dt>
        <dd className="whitespace-pre-line break-words text-sm text-white/90">{children}</dd>
    </div>
)
function ReadBlock({ brief, block }: { brief: PregenBrief; block: BriefBlock }) {
    if (block === "public") {
        const { concept, role, hook, relations } = brief.public ?? EMPTY.public
        return (
            <>
                {concept && <Line label="Conceito">{concept}</Line>}
                {role && <Line label="Função no grupo">{PREGEN_ROLE_LABELS[role]}</Line>}
                {hook && <Line label="Por que está na aventura">{hook}</Line>}
                {relations.length > 0 && <Line label="Relações">{relations.map(({ name, text }) => (text ? `${name}: ${text}` : name)).join("\n")}</Line>}
            </>
        )
    }
    const labels: Record<string, string> = block === "holder" ? HOLDER_LABELS : MASTER_LABELS
    const values = (brief[block] ?? {}) as Record<string, string>
    return Object.entries(labels).map(([key, label]) => values[key] && <Line key={key} label={label}>{values[key]}</Line>)
}
export const hasBrief = (brief: PregenBrief | null | undefined, block: BriefBlock) => Object.values(brief?.[block] ?? {}).some((value) => (Array.isArray(value) ? value.length > 0 : Boolean(value)))

export function PregenBriefView({ brief, blocks }: { brief: PregenBrief; blocks: readonly BriefBlock[] }) {
    return (
        <dl className="space-y-3">
            {blocks.filter((block) => hasBrief(brief, block)).map((block) => (
                <ReadBlock key={block} brief={brief} block={block} />
            ))}
        </dl>
    )
}

/** Um texto do guia. Salva ao sair do campo, como o resto da ficha. */
function LongField({ label, value, max = L.text, onChange, onCommit }: { label: string; value: string; max?: number; onChange: (text: string) => void; onCommit: () => void }) {
    const id = useId()
    return (
        <Field id={id} label={label}>
            <Textarea id={id} rows={3} maxLength={max} data-sheet-draft="true" value={value} onChange={(event) => onChange(event.target.value)} onBlur={onCommit} />
        </Field>
    )
}

type Typed = PregenBrief[BriefBlock]
interface BriefFormProps {
    brief: PregenBrief | null
    block: BriefBlock
    /** Texto deste bloco ainda por salvar. Fica com quem abriu a ficha: trocar de aba desmonta este formulário. */
    typed: Typed
    onTyped: (update: (now: Typed) => Typed) => void
    save: (patch: BriefPatch) => Promise<unknown>
}
export function PregenBriefForm({ brief, block, typed, onTyped, save }: BriefFormProps) {
    // Enquanto há texto por salvar, ele vale mais que o do servidor.
    const values = { ...EMPTY[block], ...brief?.[block], ...typed }
    const commit = async (next: typeof values = values) => {
        if (next === values && !typed) return
        const relations = block === "public" ? (next as PublicBrief).relations : []
        const sent = block === "public" ? { ...next, relations: relations.filter((row) => row.name.trim()) } : next
        // Relação já escrita que ainda não diz com quem é: fica no campo até ter o nome.
        const unnamed = relations.some((row) => !row.name.trim() && row.text.trim())
        try {
            await save({ [block]: sent } as BriefPatch)
            // O que foi digitado durante o envio continua por salvar.
            if (!unnamed) onTyped((now) => (now === typed || now === next ? undefined : now))
        } catch {
            // A ficha já mostra o erro, e o texto continua no campo.
        }
    }
    const put = (change: object) => onTyped(() => ({ ...values, ...change }) as typeof values)
    const now = (change: object) => {
        const next = { ...values, ...change } as typeof values
        onTyped(() => next)
        void commit(next)
    }
    if (block !== "public") {
        const labels: Record<string, string> = block === "holder" ? HOLDER_LABELS : MASTER_LABELS
        const texts = values as unknown as Record<string, string>
        return (
            <div className="space-y-4">
                {Object.entries(labels).map(([key, label]) => (
                    <LongField key={key} label={label} value={texts[key] ?? ""} onChange={(text) => put({ [key]: text })} onCommit={() => void commit()} />
                ))}
            </div>
        )
    }
    const { concept, role, hook, relations } = values as PublicBrief
    const relate = (at: number, change: Partial<PublicBrief["relations"][number]>) => put({ relations: relations.map((row, i) => (i === at ? { ...row, ...change } : row)) })
    return (
        <div className="space-y-4">
            <LongField label="Conceito" max={400} value={concept} onChange={(text) => put({ concept: text })} onCommit={() => void commit()} />
            <div className="space-y-1.5">
                <span className="block text-xs font-semibold">Função no grupo</span>
                <OptionTabs aria-label="Função no grupo" className="flex-wrap" options={ROLE_OPTIONS} value={(role ?? "") as PregenRole} onChange={(value) => now({ role: value })} />
            </div>
            <LongField label="Por que está na aventura" value={hook} onChange={(text) => put({ hook: text })} onCommit={() => void commit()} />
            <fieldset className="space-y-2">
                <legend className="text-xs font-semibold">Relações</legend>
                {relations.map((row, i) => (
                    <div key={i} className="flex flex-wrap items-start gap-2 rounded-lg border border-white/10 p-2">
                        <Input className="w-full sm:w-48" aria-label={`Nome da relação ${i + 1}`} placeholder="Com quem" data-sheet-draft="true" maxLength={120} value={row.name} onChange={(event) => relate(i, { name: event.target.value })} onBlur={() => void commit()} />
                        <Textarea className="min-w-0 flex-1" rows={2} aria-label={`Relação com ${row.name || `a pessoa ${i + 1}`}`} data-sheet-draft="true" maxLength={1000} value={row.text} onChange={(event) => relate(i, { text: event.target.value })} onBlur={() => void commit()} />
                        <Button size="icon" variant="ghost" aria-label={`Remover a relação com ${row.name || `a pessoa ${i + 1}`}`} onClick={() => now({ relations: relations.filter((_, at) => at !== i) })}>
                            <Trash2 aria-hidden />
                        </Button>
                    </div>
                ))}
                {relations.length < L.count && (
                    <Button size="sm" variant="ghost" onClick={() => put({ relations: [...relations, { name: "", text: "" }] })}>
                        <Plus aria-hidden /> Adicionar relação
                    </Button>
                )}
            </fieldset>
        </div>
    )
}
