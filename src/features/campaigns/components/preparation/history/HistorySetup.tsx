"use client"

import { useState, type ReactNode } from "react"
import { AlertTriangle, FileStack, History, Loader2 } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { Skeleton } from "@/core/ui/skeleton"
import { cn } from "@/lib/utils"
import { useHistoryChoices, useHistoryEstimate, type HistoryActions } from "../../../hooks/useCampaignHistory"
import { HISTORY_LIMITS as L } from "../../../history/constants"
import type { HistoryChoicesDto, HistoryDto } from "../../../history/dto"
import { historyStartSchema, type HistoryStartInput } from "../../../history/schema"
import { playDate } from "../../../play/when"
import { costText, plural } from "../materials/materials-ui"

const day = (at: number) => new Date(at).toLocaleDateString("pt-BR")
const LISTS = ["materials", "plays", "analyses", "notes"] as const

function Option({ checked, disabled = false, title, detail, onToggle }: { checked: boolean; disabled?: boolean; title: string; detail: string; onToggle: () => void }) {
    return (
        <label className={cn("flex min-h-14 items-center gap-3 rounded-xl border p-2.5 transition-colors motion-reduce:transition-none", disabled ? "opacity-55" : "cursor-pointer", checked ? "border-primary/50 bg-primary/10" : "border-white/10 hover:border-white/25")}>
            <Checkbox checked={checked} disabled={disabled} onCheckedChange={onToggle} aria-label={title} />
            <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-white">{title}</span>
                <span className="line-clamp-2 break-words text-xs text-white/55">{detail}</span>
            </span>
        </label>
    )
}

function Group({ title, hint, count, children }: { title: string; hint?: string; count?: string; children: ReactNode }) {
    return (
        <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-white">
                {title} {count && <span className="font-normal text-white/50">({count})</span>}
            </legend>
            {hint && <p className="text-xs text-white/60">{hint}</p>}
            <div className="grid max-h-72 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">{children}</div>
        </fieldset>
    )
}

type Picked = Omit<HistoryStartInput, "journal"> & { journal: boolean }
/** Tudo o que conta o que já foi jogado; livros e notas ficam para o mestre escolher. */
const suggested = ({ materials, journal, plays, analyses }: HistoryChoicesDto): Picked => ({
    materials: materials.filter((row) => row.ready && row.role === "history").slice(0, L.materials).map((row) => row.id),
    journal: journal > 0,
    plays: plays.map((row) => row.id),
    analyses: analyses.map((row) => row.id),
    notes: [],
})

/** De onde a IA vai tirar o que já aconteceu (DND-145). Nada muda na campanha até o mestre aprovar. */
export function HistorySetup({ campaignId, data, actions, onMaterials, onClose }: { campaignId: string; data: HistoryDto; actions: HistoryActions; onMaterials: () => void; onClose?: () => void }) {
    const before = data.run?.config
    const choices = useHistoryChoices(campaignId)
    const [changed, setChanged] = useState<Picked | null>(before ?? null)
    const [checking, setChecking] = useState<HistoryStartInput | null>(null)
    const [error, setError] = useState<string | null>(null)
    const found = choices.data
    if (!found)
        return (
            <section aria-label="Escolher as fontes" className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
                {choices.isError ? (
                    <ErrorState card size="sm" title="Não foi possível carregar as fontes." onRetry={() => void choices.refetch()} isRetrying={choices.isFetching} />
                ) : (
                    <div className="space-y-4" role="status" aria-label="Carregando as fontes">
                        <Skeleton className="h-5 w-64 bg-white/[0.07]" />
                        <div className="grid gap-2 sm:grid-cols-2">
                            {Array.from({ length: 6 }).map((_, i) => (
                                <Skeleton key={i} className="h-14 rounded-xl bg-white/[0.07]" />
                            ))}
                        </div>
                    </div>
                )}
            </section>
        )
    // O que saiu da campanha desde a última escolha sai daqui também.
    const wanted = changed ?? suggested(found)
    const picked: Picked = {
        materials: wanted.materials.filter((id) => found.materials.some((row) => row.id === id && row.ready)),
        journal: wanted.journal && found.journal > 0,
        plays: wanted.plays.filter((id) => found.plays.some((row) => row.id === id)),
        analyses: wanted.analyses.filter((id) => found.analyses.some((row) => row.id === id)),
        notes: wanted.notes.filter((id) => found.notes.some((row) => row.id === id)),
    }
    const total = LISTS.reduce((sum, list) => sum + picked[list].length, Number(picked.journal))
    const toggle = (list: (typeof LISTS)[number], id: string) => {
        setError(null)
        setChanged({ ...picked, [list]: picked[list].includes(id) ? picked[list].filter((other) => other !== id) : [...picked[list], id] })
    }
    const option = (list: (typeof LISTS)[number], row: { id: string; ready?: boolean }, title: string, detail: string) => <Option key={row.id} checked={picked[list].includes(row.id)} disabled={row.ready === false || (list === "materials" && !picked.materials.includes(row.id) && picked.materials.length >= L.materials)} title={title} detail={detail} onToggle={() => toggle(list, row.id)} />
    const pages = (row: HistoryChoicesDto["materials"][number]) => (row.ready ? plural(row.pages, ["parte lida", "partes lidas"]) : "Ainda sem leitura")
    const [past, books] = [found.materials.filter((row) => row.role === "history"), found.materials.filter((row) => row.role === "book")]
    const check = () => {
        const parsed = historyStartSchema.safeParse(picked)
        if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Confira as fontes.")
        setChecking(parsed.data)
    }
    const start = async () => {
        const started = await actions.start(checking!)
        setChecking(null)
        if (started) onClose?.()
    }
    return (
        <section aria-label="Escolher as fontes" className="space-y-5 rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5" data-testid="history-setup">
            <div className="space-y-1">
                <h4 className="text-base font-semibold text-white">{before ? "Atualizar o histórico" : "Conte ao app o que já aconteceu"}</h4>
                <p className="text-sm text-white/65">{before ? "O que você já decidiu é mantido. Só o que mudou é lido de novo." : "A IA lê o que você tem e propõe as sessões, os acontecimentos, quem é quem e o ponto atual. Você revisa cada parte antes de ela entrar na campanha."}</p>
            </div>
            {data.ai.reason && (
                <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {data.ai.reason}
                </p>
            )}
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-white/15 p-3 text-sm text-white/70">
                <span className="mr-auto min-w-0 flex-1 basis-56">Tem resumos ou anotações fora do app? Envie ou cole em Materiais, na categoria Histórico.</span>
                <Button size="sm" variant="outline" onClick={onMaterials}>
                    <FileStack aria-hidden /> Abrir Materiais
                </Button>
            </div>
            {past.length > 0 && <Group title="Resumos e anotações" count={`${past.filter((row) => picked.materials.includes(row.id)).length} de ${past.length}`}>{past.map((row) => option("materials", row, row.title, pages(row)))}</Group>}
            {found.journal > 0 && (
                <Group title="Diário">
                    <Option
                        checked={picked.journal}
                        title="Entradas do diário"
                        detail={`${plural(found.journal, ["entrada marcada", "entradas marcadas"])} como acontecida${found.journal === 1 ? "" : "s"}`}
                        onToggle={() => {
                            setError(null)
                            setChanged({ ...picked, journal: !picked.journal })
                        }}
                    />
                </Group>
            )}
            {found.plays.length > 0 && <Group title="Sessões registradas" count={`${picked.plays.length} de ${found.plays.length}`}>{found.plays.map((row) => option("plays", row, row.title || "Sessão sem título", [playDate(row.startedAt, row.when, day), row.analysed && "com análise"].filter(Boolean).join(" · ")))}</Group>}
            {found.analyses.length > 0 && <Group title="Gravações analisadas" count={`${picked.analyses.length} de ${found.analyses.length}`}>{found.analyses.map((row) => option("analyses", row, `Gravação de ${day(row.startedAt)}`, "Sem sessão registrada"))}</Group>}
            {found.notes.length > 0 && <Group title="Notas" count={`${picked.notes.length} de ${found.notes.length}`} hint="Só as suas e as que foram compartilhadas com você.">{found.notes.map((row) => option("notes", row, row.title || "Nota sem título", [row.mine ? null : "De um jogador", row.excerpt].filter(Boolean).join(" · ")))}</Group>}
            {books.length > 0 && <Group title="Livro da campanha (opcional)" count={`${books.filter((row) => picked.materials.includes(row.id)).length} de ${books.length}`} hint="Serve para comparar: a IA aponta o que aconteceu diferente do livro. Nada do livro entra como acontecido.">{books.map((row) => option("materials", row, row.title, pages(row)))}</Group>}
            {error && (
                <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-sm text-amber-100">
                    {error}
                </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
                {onClose && (
                    <Button variant="ghost" onClick={onClose}>
                        Cancelar
                    </Button>
                )}
                <Button onClick={check} disabled={!data.ai.available || total === 0}>
                    <History aria-hidden /> {before ? "Atualizar" : "Reconstruir o histórico"}
                </Button>
            </div>
            {checking && <EstimateDialog campaignId={campaignId} input={checking} pending={actions.busy} onConfirm={() => void start()} onClose={() => setChecking(null)} />}
        </section>
    )
}

/** Quanto deve custar, antes de gastar. */
function EstimateDialog({ campaignId, input, pending, onConfirm, onClose }: { campaignId: string; input: HistoryStartInput; pending: boolean; onConfirm: () => void; onClose: () => void }) {
    const { data, isError } = useHistoryEstimate(campaignId, input)
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title="Começar a leitura?" description="Ela roda em segundo plano: você pode sair desta tela e voltar depois." confirmLabel="Começar" pending={pending} onConfirm={onConfirm}>
            <p className="text-sm text-white/80" role="status">
                {data ? (
                    <>
                        Cerca de {plural(data.calls, ["pedido", "pedidos"])} à IA. {data.usd === null ? "Não há como estimar o custo com o modelo escolhido." : `Custo estimado: ${costText(data.usd)}.`}
                    </>
                ) : isError ? (
                    "Não foi possível estimar o custo agora."
                ) : (
                    <>
                        <Loader2 className="mr-1 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Calculando o custo…
                    </>
                )}
            </p>
        </ConfirmDialog>
    )
}
