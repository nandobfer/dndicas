import { useContext, useState } from "react"
import { Ban, Check, Clock, Dices, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { CheckModifierChips } from "@/features/campaign-shared/components/check-modifiers"
import { checkParts, modeLabels } from "../../checks/presentation"
import { checkTitle, type CheckStatus, type CheckView } from "../../checks/schema"
import type { TableChecks } from "../../hooks/useCampaignChecks"
import { DiceContext } from "../../hooks/useCampaignDice"
import { SecrecyBadge } from "../dice/RollDestination"
import { AnimatedList, WindowError, WindowSkeleton, WindowState } from "../window"
import { CheckOutcome } from "./CheckOutcome"

const count = (check: CheckView | undefined, status: CheckStatus) => check?.targets.filter((t) => t.status === status).length ?? 0
/** O que o cancelamento em lote encerra e o que ele preserva. */
function closingSummary(check?: CheckView) {
    const pending = count(check, "pending"),
        done = count(check, "done")
    const kept = done === 0 ? "Ninguém respondeu ainda." : done === 1 ? "1 resultado já enviado será mantido." : `${done} resultados já enviados serão mantidos.`
    return `${pending === 1 ? "1 teste pendente será cancelado" : `${pending} testes pendentes serão cancelados`}. ${kept}`
}
const states = {
    pending: { text: "Aguardando", Icon: Clock, className: "text-amber-200" },
    done: { text: "Respondido", Icon: Check, className: "text-emerald-200" },
    cancelled: { text: "Cancelado", Icon: Ban, className: "text-white/60" },
}

/** Andamento de cada pedido, por personagem. */
export function CheckProgress({ checks, players }: { checks: TableChecks; players: Map<string, string> }) {
    const rolling = useContext(DiceContext)?.rolling ?? []
    const [asked, ask] = useState<string>()
    // As contagens acompanham respostas que cheguem com a confirmação aberta.
    const closing = checks.items.find((c) => c.id === asked)
    const empty = !checks.items.length
    const failure = checks.failed && "Não foi possível atualizar os testes."
    return (
        <section aria-label="Testes pedidos" className="space-y-2">
            <WindowState
                error={empty && failure}
                retry={checks.refresh}
                loading={empty && checks.loading}
                skeleton={<WindowSkeleton label="Carregando testes…" className="h-24" />}
                empty={empty && { icon: Dices, title: "Nenhum teste pedido", description: "Os pedidos e os resultados de cada personagem aparecem aqui." }}
            >
                <WindowError retry={checks.refresh}>{failure}</WindowError>
                <AnimatedList items={checks.items} keyOf={(check) => check.id}>
                    {(check) => {
                        const open = count(check, "pending")
                        return (
                            <article aria-label={checkTitle(check)} className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-3 text-sm">
                                <div className="flex items-center gap-2">
                                    <strong className="mr-auto min-w-0 break-words">{checkTitle(check)}</strong>
                                    <span className="shrink-0 text-xs text-muted-foreground">
                                        {open ? `${open} pendente${open > 1 ? "s" : ""}` : "Concluído"}
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
                                    {check.mode !== "normal" && (
                                        <span className="rounded-full border border-white/20 px-2 py-0.5 text-[11px] font-semibold">{modeLabels[check.mode]}</span>
                                    )}
                                    {check.dc !== undefined && (
                                        <span className="rounded-full border border-white/20 px-2 py-0.5 text-[11px] font-semibold">
                                            CD {check.dc} · {check.dcShown ? "visível ao jogador" : "secreta"}
                                        </span>
                                    )}
                                    {check.visibility !== "public" && (
                                        <SecrecyBadge entry={{ visibility: check.visibility }} label={check.visibility === "secret" ? "Só você vê" : "Privada"} />
                                    )}
                                    <CheckModifierChips parts={checkParts(check.modifierParts)} />
                                </div>
                                {check.reason && <p className="break-words text-xs text-white/80">{check.reason}</p>}
                                <ul className="space-y-1">
                                    {check.targets.map((t) => {
                                        const { text, Icon, className } = states[t.status]
                                        return (
                                            <li key={t.operation} className="flex min-h-10 items-center gap-2 rounded-lg bg-black/20 py-1 pl-2.5 pr-1">
                                                <span className="mr-auto min-w-0 break-words leading-tight">
                                                    {t.name}
                                                    {players.has(t.memberId) && <span className="block text-xs text-white/60">{players.get(t.memberId)}</span>}
                                                </span>
                                                {t.result ? (
                                                    <span className="pr-1.5">
                                                        <CheckOutcome target={t} rolling={rolling.includes(t.result.result.rollId)} />
                                                    </span>
                                                ) : (
                                                    <span className={`flex shrink-0 items-center gap-1 pr-1.5 text-xs ${className}`}>
                                                        <Icon className="size-3.5" aria-hidden />
                                                        <span>{text}</span>
                                                    </span>
                                                )}
                                                {t.status === "pending" && (
                                                    <Button
                                                        size="icon"
                                                        variant="ghost"
                                                        className="size-8 shrink-0"
                                                        title="Cancelar este teste"
                                                        aria-label={`Cancelar o teste de ${t.name}`}
                                                        disabled={!checks.live}
                                                        onClick={() => void checks.cancel(check.id, t.operation)}
                                                    >
                                                        <X aria-hidden />
                                                    </Button>
                                                )}
                                            </li>
                                        )
                                    })}
                                </ul>
                                {open > 1 && (
                                    <Button size="sm" variant="ghost" className="w-full" disabled={!checks.live} onClick={() => ask(check.id)}>
                                        <Ban aria-hidden /> Cancelar pendentes
                                    </Button>
                                )}
                            </article>
                        )
                    }}
                </AnimatedList>
            </WindowState>
            <ConfirmDialog
                open={!!closing}
                onOpenChange={(open) => {
                    if (!open) ask(undefined)
                }}
                title="Cancelar os testes pendentes?"
                description={closingSummary(closing)}
                confirmLabel="Cancelar pendentes"
                onConfirm={() => {
                    if (closing) void checks.cancel(closing.id)
                    ask(undefined)
                }}
            />
        </section>
    )
}
