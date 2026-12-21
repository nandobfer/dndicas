import Link from "next/link"
import { AnimatePresence, motion } from "framer-motion"
import { AlertTriangle, Info, Loader2, Settings2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { fadeUp } from "@/components/motion/presets"
import { cn } from "@/lib/utils"
import { settingsTab, type Action, type Flow, type Notice } from "../../battlemaps/flow"
import { ActionsSkeleton } from "./BattlemapSkeletons"

const tones: Record<Notice["tone"], string> = {
    info: "border-primary/30 bg-primary/10",
    warning: "border-amber-500/40 bg-amber-500/10 text-amber-200",
    error: "border-destructive/40 bg-destructive/10 text-destructive",
}
const configure = (stage: "plan" | "image" | "vision") => (
    <Link href={settingsTab(stage)} className="ml-1 inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline">
        <Settings2 className="h-3 w-3" aria-hidden /> Abrir configuração
    </Link>
)

/** Avisos da etapa, junto do controle (DND-115). */
export function BattlemapNotices({ flow, configurable, stage }: { flow: Flow; configurable: boolean; stage?: "plan" | "image" | "vision" }) {
    return (
        <AnimatePresence initial={false}>
            {flow.notices.map((n) => (
                <motion.p
                    key={n.id}
                    layout
                    variants={fadeUp}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    role={n.tone === "error" ? "alert" : "status"}
                    className={cn("flex items-start gap-2 rounded-xl border p-2.5 text-xs", tones[n.tone])}
                >
                    {n.tone === "info" ? (
                        n.id === "running" ? <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden /> : <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    ) : (
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    )}
                    <span>
                        {n.text}
                        {n.link && configurable && stage && configure(stage)}
                    </span>
                </motion.p>
            ))}
        </AnimatePresence>
    )
}

/**
 * Rodapé de ações: destrutivas à esquerda e afastadas, secundárias ao centro e a principal à direita. Ações que
 * dependem de uma etapa de IA indisponível mostram o motivo logo abaixo (e o caminho da configuração para quem pode).
 */
export function BattlemapActions({
    flow,
    busy,
    loading,
    configurable,
    act,
}: {
    flow: Flow
    busy: boolean
    loading: boolean
    configurable: boolean
    act: (a: Action) => void
}) {
    const button = (a: Action, variant: "default" | "outline" | "ghost") => (
        <Button key={a.id + a.label} variant={variant} disabled={busy || !!a.disabled} title={a.disabled} onClick={() => act(a)}>
            {a.label}
        </Button>
    )
    const reasons = [flow.primary, ...flow.secondary].filter((a): a is Action => !!a?.disabled)
    return (
        <footer className="sticky bottom-0 z-10 space-y-2 rounded-xl border bg-background/80 p-3 backdrop-blur" data-testid="battlemap-actions">
            {loading ? (
                <ActionsSkeleton />
            ) : (
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap gap-2">{flow.destructive.map((a) => button(a, "ghost"))}</div>
                    <div className="mx-auto flex flex-wrap gap-2">{flow.secondary.map((a) => button(a, "outline"))}</div>
                    {flow.primary && <div className="ml-auto">{button(flow.primary, "default")}</div>}
                </div>
            )}
            {!loading && reasons.length > 0 && (
                <ul className="space-y-1 text-xs text-muted-foreground">
                    {reasons.map((a) => (
                        <li key={"reason" + a.id + a.label} className="flex flex-wrap items-center gap-1">
                            <Info className="h-3 w-3 shrink-0" aria-hidden />
                            <span>{a.disabled}</span>
                            {a.stage && configurable && configure(a.stage)}
                        </li>
                    ))}
                </ul>
            )}
            {!loading && flow.primary?.charge && !flow.primary.disabled && (
                <p className="text-xs text-muted-foreground">{flow.primary.label}: pode gerar cobrança no provedor de IA.</p>
            )}
        </footer>
    )
}
