import { Check, Loader2 } from "lucide-react"
import { motion } from "framer-motion"
import { Badge } from "@/components/ui/opex/badge"
import { cn } from "@/lib/utils"
import type { Draft } from "../../battlemaps/schema"
import type { Flow, StepId } from "../../battlemaps/flow"

const status = {
    processing: { label: "Processando", variant: "info" },
    saved: { label: "Salvo", variant: "success" },
    approved: { label: "Aprovado", variant: "success" },
    draft: { label: "Rascunho", variant: "secondary" },
} as const

/** Nome, revisão, selos de estado e aprovação, e o stepper do fluxo. Clicar numa etapa só a consulta. */
export function BattlemapHeader({ d, flow, view, inspect }: { d: Draft; flow: Flow; view: StepId; inspect: (step: StepId) => void }) {
    const s = status[flow.status]
    return (
        <header className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold">
                    {d.settings.name} · v{d.revision}
                </h2>
                <Badge variant={s.variant} data-testid="battlemap-status">
                    {s.label}
                </Badge>
                {flow.approval && (
                    <Badge variant="outline">{flow.approval === "ai" ? "Aprovado com conferência por IA" : "Aprovado manualmente"}</Badge>
                )}
                {d.upload && <Badge variant="outline">Imagem enviada</Badge>}
            </div>
            <ol className="flex flex-wrap gap-1.5" aria-label="Etapas do battlemap">
                {flow.steps.map((step, n) => (
                    <li key={step.id} className="min-w-0 flex-1">
                        <button
                            type="button"
                            aria-current={view === step.id ? "step" : undefined}
                            onClick={() => inspect(step.id)}
                            className={cn(
                                "relative flex w-full items-center gap-2 rounded-full border px-3 py-1.5 text-left text-xs transition-colors",
                                step.state === "done" && "border-emerald-500/40 text-emerald-300",
                                (step.state === "current" || step.state === "running") && "border-primary bg-primary/15 text-foreground",
                                step.state === "upcoming" && "text-muted-foreground opacity-70",
                                view === step.id && "ring-2 ring-primary/60",
                            )}
                        >
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px]">
                                {step.state === "done" ? (
                                    <Check className="h-3 w-3" aria-hidden />
                                ) : step.state === "running" ? (
                                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                                ) : (
                                    n + 1
                                )}
                            </span>
                            <span className="truncate">{step.label}</span>
                            <span className="sr-only">
                                {step.state === "done" ? " (concluída)" : step.state === "running" ? " (em andamento)" : step.state === "current" ? " (atual)" : ""}
                            </span>
                            {step.state === "current" && (
                                <motion.span layoutId="battlemap-step" className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-primary" />
                            )}
                        </button>
                    </li>
                ))}
            </ol>
        </header>
    )
}
