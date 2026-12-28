import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft, Dices, EyeOff, Loader2, Lock, RotateCw, TriangleAlert, Users } from "lucide-react"
import { GlassAlertDialog, GlassAlertDialogContent, GlassAlertDialogDescription, GlassAlertDialogTitle } from "@/components/ui/glass-alert-dialog"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/core/utils"
import { CheckModifierChips } from "@/features/campaign-shared/components/check-modifiers"
import { audience, checkParts, modeLabels, requestAbility, requestFormula, requestTitle } from "../../checks/presentation"
import type { CheckRow } from "../../checks/queue"
import { ChecksContext, type TableChecks } from "../../hooks/useCampaignChecks"
import { CheckQueueContext } from "../../hooks/useCheckQueue"
import { useDeliberatePress } from "../../hooks/useDeliberatePress"
import { campaignRoutes } from "../../routes"
import { useQuality } from "../../table/quality"
import type { Control } from "../maps/MapViewport"

type Shown = { row: CheckRow; index: number; total: number }

/** Pedido do mestre ao jogador. Só sai da frente quando ele rola ou quando o pedido é encerrado. */
export function CheckRequestDialog({ campaignId, control }: { campaignId: string; control: Pick<Control, "interrupt" | "focus"> | null }) {
    const checks = useContext(ChecksContext),
        queue = useContext(CheckQueueContext),
        { effects } = useQuality()
    const row = queue?.current,
        operation = row?.target.operation
    const panel = useRef<HTMLDivElement>(null),
        before = useRef<Element>(null)
    const map = useRef(control)
    useLayoutEffect(() => {
        map.current = control
    }, [control])
    // O conteúdo continua o mesmo enquanto o diálogo some. `null` é a conferência da entrada, ainda sem pedido.
    const [kept, keep] = useState<Shown | null>()
    if (row && queue) {
        if (kept?.row !== row || kept.index !== queue.index || kept.total !== queue.total) keep({ row, index: queue.index, total: queue.total })
    } else if (queue?.checking && kept !== null) keep(null)
    const open = !!row || !!queue?.checking

    const opened = useRef(false)
    // Ao abrir, quem recebe o foco é `onOpenAutoFocus`. Aqui, só o pedido seguinte com o diálogo ainda na tela.
    useEffect(() => {
        if (operation && opened.current) panel.current?.focus({ preventScroll: true })
    }, [operation])
    useEffect(() => {
        if (!open) return
        // Um clique no fundo pode tirar o foco do diálogo. Os atalhos da página continuam parados e o foco volta.
        const guard = (e: KeyboardEvent) => {
            if (!panel.current || panel.current.contains(e.target as Node)) return
            e.stopPropagation()
            panel.current.focus({ preventScroll: true })
        }
        window.addEventListener("keydown", guard, true)
        return () => window.removeEventListener("keydown", guard, true)
    }, [open])

    if (!checks || kept === undefined) return null
    return (
        // Sem `onOpenChange`: Esc não tem o que fechar. Só a fila abre e fecha.
        <GlassAlertDialog open={open}>
            <GlassAlertDialogContent
                ref={panel}
                tabIndex={-1}
                data-touch-targets
                overlayClassName={cn("z-[10010] motion-reduce:duration-0", !effects.blur && "backdrop-blur-none", !kept && "check-gate")}
                className={cn(
                    "z-[10010] max-w-[min(28rem,calc(100vw-1.5rem))] rounded-2xl border-amber-300/40 bg-slate-950/85 p-0 text-white outline-none motion-reduce:duration-0 sm:rounded-2xl",
                    !kept && "check-gate",
                )}
                // Só a descida da tecla: a subida precisa chegar à mesa, para nenhuma ficar presa.
                onKeyDown={(e) => e.stopPropagation()}
                onOpenAutoFocus={(e) => {
                    e.preventDefault()
                    opened.current = true
                    before.current = document.activeElement
                    map.current?.interrupt()
                    panel.current?.focus({ preventScroll: true })
                }}
                onCloseAutoFocus={(e) => {
                    e.preventDefault()
                    opened.current = false
                    const target = before.current
                    if (target instanceof HTMLElement && target !== document.body) target.focus({ preventScroll: true })
                    if (target === document.body || document.activeElement !== target) map.current?.focus()
                }}
            >
                {kept ? <Request key={kept.row.target.operation} {...kept} checks={checks} open={open} /> : <Checking checks={checks} back={campaignRoutes.detail(campaignId)} />}
            </GlassAlertDialogContent>
        </GlassAlertDialog>
    )
}

const messages = {
    late: "A confirmação está demorando. Pode tentar novamente: se a rolagem já valeu, ela não se repete.",
    failed: "Não foi possível conferir o pedido. Verifique a conexão e tente novamente.",
    entry: "Não foi possível conferir se há pedidos para você. Verifique a conexão e tente novamente.",
    refused: "A mesa não aceitou a rolagem. Peça ao mestre para conferir ou cancelar o pedido.",
}
type Action = { label: string; run?: () => void; again?: boolean; message?: string }
const closing: Action = { label: "Aguardando confirmação…" }
/** O que o botão único faz agora. Sem `run`, ele fica travado. */
function actionOf({ check, target }: CheckRow, checks: TableChecks): Action {
    const { operation } = target
    if (!checks.live) return { label: "Reconectando à mesa…" }
    if (checks.reviewed === "failed") return { label: "Tentar novamente", again: true, run: checks.recheck, message: messages.failed }
    const message = checks.refused.includes(operation) ? messages.refused : undefined
    if (checks.reviewed === "pending") return { label: "Conferindo o pedido…", message }
    if (checks.busy.includes(operation))
        return checks.late.includes(operation) ? { label: "Tentar novamente", again: true, run: checks.recheck, message: messages.late } : closing
    return { label: "Rolar dados", run: () => void checks.roll(check.id, operation), message }
}

function Request({ row, index, total, checks, open }: Shown & { checks: TableChecks; open: boolean }) {
    const { check, target } = row
    const ability = requestAbility(check),
        parts = checkParts(target.parts ?? check.modifierParts)
    const Audience = { public: Users, private: Lock, secret: EyeOff }[check.visibility]
    return (
        <div className="flex max-h-[calc(var(--safe-height,100dvh)_-_2rem)] flex-col">
            <header className="shrink-0 px-6 pt-6 text-center">
                <p className="flex items-center justify-center gap-2 text-xs font-semibold uppercase tracking-wide text-amber-300">
                    O mestre pediu
                    {total > 1 && (
                        <span className="rounded-full border border-amber-300/40 px-2 py-0.5 normal-case tracking-normal tabular-nums">
                            {index} de {total}
                        </span>
                    )}
                </p>
                <GlassAlertDialogTitle className="mt-1 break-words text-2xl">{requestTitle(check)}</GlassAlertDialogTitle>
            </header>
            <GlassAlertDialogDescription asChild>
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-6 py-4 text-center text-white">
                    <p className="break-words text-base">
                        <strong>{target.name}</strong>
                        {ability && <span className="text-white/70"> · {ability}</span>}
                    </p>
                    {check.reason && <p className="break-words text-base text-white/90">“{check.reason}”</p>}
                    <div className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-3">
                        <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-lg font-bold tabular-nums">
                            <span>{requestFormula(target)}</span>
                            {check.mode !== "normal" && (
                                <span className={check.mode === "advantage" ? "text-emerald-300" : "text-red-300"}>{modeLabels[check.mode]}</span>
                            )}
                            {check.dc !== undefined && <span>CD {check.dc}</span>}
                        </p>
                        {!!parts.length && (
                            <div className="flex flex-wrap justify-center gap-1">
                                <CheckModifierChips parts={parts} />
                            </div>
                        )}
                    </div>
                    <p className="flex items-center justify-center gap-1.5 text-sm text-white/70">
                        <Audience className="size-4 shrink-0" aria-hidden />
                        {check.kind === "initiative" ? "A mesa inteira verá o resultado, que entra na ordem do combate." : audience[check.visibility]}
                    </p>
                </div>
            </GlassAlertDialogDescription>
            <ActionFooter {...(open ? actionOf(row, checks) : closing)} />
        </div>
    )
}

/** Entrada na mesa: até a primeira consulta terminar bem, não se sabe se há pedido, e a mesa espera. Sair dela continua possível. */
function Checking({ checks, back }: { checks: TableChecks; back: string }) {
    const failed = checks.reviewed === "failed"
    return (
        <div className="flex max-h-[calc(var(--safe-height,100dvh)_-_2rem)] flex-col">
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-6 py-6 text-center">
                <GlassAlertDialogTitle className="text-2xl">Pedidos do mestre</GlassAlertDialogTitle>
                <GlassAlertDialogDescription className="text-base text-white/80">Antes de entrar, a mesa confere se há um teste para você.</GlassAlertDialogDescription>
            </div>
            <ActionFooter
                {...(failed
                    ? { label: "Tentar novamente", again: true, run: checks.recheck, message: messages.entry }
                    : { label: "Conferindo os pedidos…" })}
            >
                {/* Também durante a consulta: cada tentativa pode levar o prazo inteiro. */}
                <Button asChild variant="ghost" className="w-full">
                    <Link data-touch-link href={back}>
                        <ArrowLeft aria-hidden /> Voltar à campanha
                    </Link>
                </Button>
            </ActionFooter>
        </div>
    )
}

function ActionFooter({ label, run, again, message, children }: Action & { children?: ReactNode }) {
    const press = useDeliberatePress(run && label, () => run?.())
    const Icon = !run ? Loader2 : again ? RotateCw : Dices
    return (
        <footer className="shrink-0 space-y-3 px-6 pb-6 pt-2">
            {message && (
                <p role="alert" className="flex items-start gap-2 rounded-xl border border-amber-300/40 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {message}
                </p>
            )}
            {/* `aria-disabled` no lugar de `disabled`: o botão travado mantém o foco, e as teclas não escapam para a mesa. */}
            <button
                type="button"
                aria-disabled={!run}
                aria-busy={!run}
                className={cn(
                    "block w-full overflow-hidden rounded-2xl bg-gradient-to-r from-amber-500 via-blue-500 to-emerald-500 bg-[length:200%_auto] p-[2px] shadow-2xl outline-none transition-transform focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950",
                    run ? "animate-gradient motion-reduce:animate-none motion-safe:hover:scale-[1.02] motion-safe:active:scale-[0.98]" : "cursor-default opacity-70",
                )}
                {...press}
            >
                <span className="flex min-h-14 items-center justify-center gap-3 rounded-[14px] bg-slate-950/85 px-4 py-3 text-lg font-bold">
                    <Icon
                        data-roll-icon={run && !again ? "" : undefined}
                        className={cn("size-6 shrink-0 text-amber-300", !run && "motion-safe:animate-spin")}
                        aria-hidden
                    />
                    <span aria-live="polite">{label}</span>
                </span>
            </button>
            {children}
        </footer>
    )
}
