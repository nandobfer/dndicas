"use client"

import { useState } from "react"
import Link from "next/link"
import { AnimatePresence, motion, MotionConfig } from "framer-motion"
import { AlertTriangle, ArrowRight, Check, CircleCheck, Loader2, RotateCcw, Square, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { cn } from "@/lib/utils"
import { COPY_STAGE_LABELS, COPY_STAGES, FINAL_COPY_FAILURES } from "../../adventures/constants"
import { copyTitle, countTexts, lostText, unplacedText } from "../../adventures/labels"
import type { CopyDto } from "../../adventures/types"
import { useCopies, useCopyActions, type CopyActions } from "../../hooks/useAdventures"
import { campaignRoutes } from "../../routes"
import { preparationHref } from "../../world/links"
import { ProgressBar } from "../preparation/materials/materials-ui"
import { MissingList } from "./MissingFiles"
import { PendingReview } from "./PendingReview"

/** As cópias prontas que o mestre já dispensou neste navegador. */
const SEEN = "campaign-copies-seen"
function readSeen(): string[] {
    try {
        const saved: unknown = JSON.parse(window.localStorage.getItem(SEEN) ?? "[]")
        return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []
    } catch {
        return []
    }
}

/** Andamento das cópias de preparação (DND-146). Com `campaignId`, só as que saem dela ou chegam nela. */
export function CopiesPanel({ campaignId }: { campaignId?: string }) {
    const { data } = useCopies()
    const actions = useCopyActions()
    const [seen, setSeen] = useState(readSeen)
    const rows = (data ?? []).filter((copy) => (!campaignId || copy.source.id === campaignId || copy.target.id === campaignId) && !(copy.state === "ready" && seen.includes(copy.id)))
    const dismiss = (id: string) => {
        const next = [id, ...seen].slice(0, 50)
        setSeen(next)
        try {
            window.localStorage.setItem(SEEN, JSON.stringify(next))
        } catch {
            // Sem armazenamento no navegador, o aviso volta na próxima visita.
        }
    }
    return (
        <MotionConfig reducedMotion="user">
            <ul aria-label="Cópias de preparação" className="space-y-3 empty:hidden">
                <AnimatePresence initial={false}>
                    {rows.map((copy) => (
                        <motion.li key={copy.id} layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
                            <CopyRow copy={copy} actions={actions} here={copy.target.id === campaignId} dismiss={() => dismiss(copy.id)} />
                        </motion.li>
                    ))}
                </AnimatePresence>
            </ul>
        </MotionConfig>
    )
}

const TONES = { running: "border-primary/40 bg-primary/10", ready: "border-emerald-400/30 bg-emerald-500/10", failed: "border-amber-400/25 bg-amber-500/10", canceled: "border-white/10" }

function CopyRow({ copy, actions, here, dismiss }: { copy: CopyDto; actions: CopyActions; here: boolean; dismiss: () => void }) {
    const [stopping, stop] = useState(false)
    const { state, stage, progress, failure, target } = copy
    const at = COPY_STAGES.indexOf(stage)
    const label = COPY_STAGE_LABELS[stage]
    const title = copyTitle(copy)
    const { missing = [], without = [], unplaced = 0 } = copy
    const reviewing = state === "failed" && failure?.code === "review"
    return (
        <section aria-label={title} data-testid="copy-progress" data-state={state} className={cn("space-y-3 rounded-2xl border p-4 text-sm", TONES[state])}>
            <div className="flex flex-wrap items-center gap-3">
                {state === "running" ? <Loader2 className="size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden /> : state === "ready" ? <CircleCheck className="size-5 shrink-0 text-emerald-300" aria-hidden /> : <AlertTriangle className="size-5 shrink-0 text-amber-200" aria-hidden />}
                <div className="min-w-0 flex-1 basis-56">
                    <p className="break-words font-medium text-white">{title}</p>
                    {state === "failed" ? (
                        <p role="alert" className="text-amber-100">
                            {failure?.message} Nada apareceu no destino.
                        </p>
                    ) : (
                        <p role="status" className="text-white/70">
                            {state === "ready" ? ["Pronta", countTexts(copy.counts).join(", ")].filter(Boolean).join(": ") : `${label}${progress.total > 1 ? ` · ${Math.min(progress.done, progress.total)} de ${progress.total}` : ""}`}
                        </p>
                    )}
                    {state === "ready" && copy.lost > 0 && <p className="text-amber-200">{lostText(copy.lost)}</p>}
                    {state === "ready" && unplaced > 0 && <p className="text-amber-200">{unplacedText(unplaced)}</p>}
                    {state === "ready" && !!copy.counts.pregens && (
                        <p className="text-white/70">
                            Os personagens preparados chegaram ocultos dos jogadores.{" "}
                            {copy.target.kind !== "adventure" && (
                                <Link href={preparationHref(target.id, { area: "personagens" })} className="text-white underline underline-offset-2">
                                    Escolher quais mostrar
                                </Link>
                            )}
                        </p>
                    )}
                </div>
                {state === "running" && (
                    <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => stop(true)}>
                        <Square aria-hidden /> Parar
                    </Button>
                )}
                {state === "failed" && (
                    <>
                        <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => void actions.cancel(copy.id)}>
                            Descartar
                        </Button>
                        {!reviewing && (
                            <Button size="sm" variant={failure && FINAL_COPY_FAILURES.includes(failure.code) ? "outline" : "default"} disabled={actions.busy} onClick={() => void actions.retry(copy.id)}>
                                <RotateCcw aria-hidden /> Tentar de novo
                            </Button>
                        )}
                        {missing.length > 0 && (
                            <Button size="sm" disabled={actions.busy} onClick={() => void actions.retry(copy.id, { accepted: missing.map((file) => file.id) })}>
                                Continuar sem estes <ArrowRight aria-hidden />
                            </Button>
                        )}
                    </>
                )}
                {state === "ready" && (
                    <>
                        {!here && (
                            <Button asChild size="sm">
                                <Link href={campaignRoutes.preparation(target.id)}>
                                    Abrir a preparação <ArrowRight aria-hidden />
                                </Link>
                            </Button>
                        )}
                        <Button size="icon" variant="ghost" className="size-8" aria-label={`Dispensar o aviso: ${title}`} onClick={dismiss}>
                            <X aria-hidden />
                        </Button>
                    </>
                )}
            </div>
            {reviewing && <PendingReview copy={copy} actions={actions} />}
            {missing.length > 0 && <MissingList title="Arquivos que não existem mais" files={missing} />}
            {state === "ready" && without.length > 0 && <MissingList title="Foi sem estes arquivos" files={without} />}
            {state === "running" && (
                <>
                    {progress.total > 1 && <ProgressBar value={Math.round((Math.min(progress.done, progress.total) / progress.total) * 100)} label={label} />}
                    <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                        {COPY_STAGES.map((step, i) => (
                            <li key={step} aria-current={i === at ? "step" : undefined} className={cn("flex items-center gap-1", i < at ? "text-emerald-200" : i === at ? "font-medium text-white" : "text-white/45")}>
                                {i < at && <Check className="size-3" aria-hidden />} {COPY_STAGE_LABELS[step]}
                            </li>
                        ))}
                    </ol>
                    <p className="text-xs text-white/60">Você pode sair desta tela: a cópia continua. Ela só aparece no destino quando estiver inteira.</p>
                </>
            )}
            <ConfirmDialog
                open={stopping && state === "running"}
                onOpenChange={stop}
                title="Parar a cópia?"
                description="O que já foi copiado é apagado. A origem e o destino continuam como estão."
                confirmLabel="Parar a cópia"
                cancelLabel="Continuar copiando"
                variant="destructive"
                pending={actions.busy}
                onConfirm={() => void actions.cancel(copy.id).then(() => stop(false))}
            />
        </section>
    )
}
