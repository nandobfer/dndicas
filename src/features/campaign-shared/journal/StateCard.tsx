"use client"

import type { ReactNode } from "react"
import { motion, useReducedMotion, type Variants } from "framer-motion"
import { Clapperboard, Compass, MapPin, ScrollText, Signpost, type LucideIcon } from "lucide-react"
import { GlassCard as Card, GlassCardContent as CardContent, GlassCardHeader as CardHeader, GlassCardTitle as CardTitle } from "@/components/ui/glass-card"
import { Markdown } from "@/components/ui/opex/markdown"
import { cn } from "@/lib/utils"
import { AnimatedExpand } from "@/features/maddox/components/AnimatedExpand"

/** Campos públicos da situação atual de uma campanha (Maddox e campanhas com mestre humano). */
export interface JournalStateFieldsValue {
    scene: string
    location: string
    situation: string
    pendingDecision: string
}

type StateField = keyof JournalStateFieldsValue

export const JOURNAL_STATE_FIELDS: readonly { key: StateField; label: string; icon: LucideIcon }[] = [
    { key: "scene", label: "Cena", icon: Clapperboard },
    { key: "location", label: "Local", icon: MapPin },
    { key: "situation", label: "Situação", icon: ScrollText },
    { key: "pendingDecision", label: "Decisão aguardada", icon: Signpost },
]

export const hasStateFields = (state: JournalStateFieldsValue) => JOURNAL_STATE_FIELDS.some((field) => (state[field.key] ?? "").trim().length > 0)

const listVariants: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.07, delayChildren: 0.05 } } }

/** Variantes de cada item do card (os itens extras do diário usam as mesmas para entrar na mesma cascata). */
export function useStateItemVariants(): Variants {
    const reduceMotion = useReducedMotion()
    return reduceMotion
        ? { hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0 } } }
        : { hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.22, 1, 0.36, 1] } } }
}

interface Props {
    state: JournalStateFieldsValue
    color: string
    /** Texto quando não há nenhum campo preenchido. */
    emptyText: string
    /** Chip ao lado do título (ex.: "atualizada no turno N"), só com algum campo preenchido. */
    badge?: ReactNode
    /** Itens depois dos campos (avisos, missões ativas): `motion` com `useStateItemVariants`. */
    extra?: ReactNode
    /** Corta o conteúdo longo com o "ver mais" animado (página da campanha). */
    collapsible?: boolean
    footer?: ReactNode
    className?: string
    headerActions?: ReactNode
    /** Texto dos campos com recursos próprios da campanha (menções, blocos); sem ele, Markdown comum. */
    renderText?: (text: string) => ReactNode
}

const plainMarkdown = (text: string) => <Markdown lineAction={null}>{text}</Markdown>

/** Card "Situação atual": cena, local, situação e a decisão aguardada em destaque. */
export function StateCard({ state, color, emptyText, badge, extra, collapsible = false, footer, className, headerActions, renderText = plainMarkdown }: Props) {
    const itemVariants = useStateItemVariants()
    const filled = JOURNAL_STATE_FIELDS.filter((field) => state[field.key].trim())
    const byKey = (key: StateField) => filled.find((field) => field.key === key)

    const body = (
        <motion.div className="space-y-4" variants={listVariants} initial="hidden" animate="show">
            {filled.length === 0 ? (
                <motion.p variants={itemVariants} className="text-sm text-white/60">
                    {emptyText}
                </motion.p>
            ) : (
                <dl className="space-y-3">
                    {(["scene", "location", "situation"] as const).map((key) => {
                        const field = byKey(key)
                        if (!field) return null
                        const Icon = field.icon
                        return (
                            <motion.div key={key} variants={itemVariants} className={cn("flex gap-3", key === "location" && "items-center")} data-testid={`journal-state-${key}`}>
                                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border" style={{ color, borderColor: `${color}44`, backgroundColor: `${color}14` }} aria-hidden>
                                    <Icon className="h-4 w-4" />
                                </span>
                                <div className="min-w-0 flex-1 space-y-0.5">
                                    <dt className="text-[11px] font-semibold uppercase tracking-wider" style={{ color }}>
                                        {field.label}
                                    </dt>
                                    <dd className={cn("text-sm leading-relaxed text-white/90", key === "location" && "font-medium text-white")}>
                                        {renderText(state[key])}
                                    </dd>
                                </div>
                            </motion.div>
                        )
                    })}
                    {byKey("pendingDecision") && (
                        <motion.div
                            variants={itemVariants}
                            className="relative overflow-hidden rounded-xl border p-3 pl-4"
                            style={{ borderColor: `${color}55`, background: `linear-gradient(135deg, ${color}26, transparent 70%)`, boxShadow: `inset 3px 0 0 ${color}` }}
                            data-testid="journal-state-pendingDecision"
                        >
                            <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color }}>
                                <Signpost className="h-3.5 w-3.5" aria-hidden /> Decisão aguardada
                            </dt>
                            <dd className="mt-1 text-sm font-medium leading-relaxed text-white">
                                {renderText(state.pendingDecision)}
                            </dd>
                        </motion.div>
                    )}
                </dl>
            )}
            {extra}
        </motion.div>
    )

    return (
        <Card animate={false} className={cn("relative h-fit overflow-hidden", className)} data-testid="journal-state">
            <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(circle at 0% 0%, ${color}2e, transparent 55%)` }} aria-hidden />
            <CardHeader className="relative">
                <CardTitle className="flex flex-wrap items-center gap-2.5 text-base">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full border" style={{ color, borderColor: `${color}66`, backgroundColor: `${color}1f`, boxShadow: `0 0 18px ${color}33` }} aria-hidden>
                        <Compass className="h-4 w-4" />
                    </span>
                    Situação atual
                    {filled.length > 0 && badge}
                    {headerActions && <span className="ml-auto flex items-center gap-1.5">{headerActions}</span>}
                </CardTitle>
            </CardHeader>
            <CardContent className="relative space-y-3">
                {collapsible ? (
                    <AnimatedExpand collapsedHeight={240} expandLabel="Ver mais" collapseLabel="Mostrar menos" data-testid="journal-state-expand">
                        {body}
                    </AnimatedExpand>
                ) : (
                    body
                )}
                {footer}
            </CardContent>
        </Card>
    )
}
