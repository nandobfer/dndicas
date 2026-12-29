import { useState, useEffect } from "react"
import { useForm, useWatch } from "react-hook-form"
import { AnimatePresence, motion } from "framer-motion"
import { Info, Loader2, Save, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { ToggleCard } from "@/components/ui/opex/toggle-card"
import { GlassCard as Card, GlassCardContent as CardContent } from "@/components/ui/glass-card"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { battlemapHooks, useAiProviderStatuses } from "../../hooks/useAi"
import { defaults, battlemapSettings, type BattlemapSettings } from "../../battlemaps"
import { ProviderModelCard } from "./ProviderModelCard"
import { useUpdateHold } from "@/features/desktop/update-activity"

const stages = {
    plan: {
        label: "Planta",
        toggle: "Planta por IA",
        description: "Gera a planta (salas, paredes e portas) a partir da descrição. A arte usa o Gerador de imagens com referência.",
    },
    vision: {
        label: "Detecção e conferência",
        toggle: "Detecção e conferência por IA",
        description: "Análise visual opcional da arte. Desligada, o mestre aprova o mapa manualmente. Escolha um modelo multimodal.",
    },
} as const
const notice = { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" }, exit: { opacity: 0, height: 0 } }

/** Integrações → Agentes → Battlemaps (DND-115): uma chave por etapa, sem cotas internas. */
export function BattlemapTab({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
    const q = battlemapHooks.useSettings(),
        save = battlemapHooks.useSave(),
        { providers } = useAiProviderStatuses()
    const [mode, switchTo] = useState<"plan" | "vision">("plan"),
        [error, fail] = useState("")
    const p = useForm({ defaultValues: defaults.plan }),
        v = useForm({ defaultValues: defaults.vision })
    const dirty = p.formState.isDirty || v.formState.isDirty
    useUpdateHold("editing", dirty)
    const enabled = {
        plan: useWatch({ control: p.control, name: "enabled" }),
        vision: useWatch({ control: v.control, name: "enabled" }),
    }
    useEffect(() => {
        onDirtyChange(dirty)
        return () => onDirtyChange(false)
    }, [dirty, onDirtyChange])
    const reset = (s: BattlemapSettings) => {
        p.reset(s.plan)
        v.reset(s.vision)
        fail("")
    }
    useEffect(() => {
        if (q.data && !dirty) {
            p.reset(q.data.settings.plan)
            v.reset(q.data.settings.vision)
        }
    }, [q.data, dirty, p, v])
    if (!q.data)
        return q.isError ? (
            <p role="alert">Falha ao carregar Battlemaps.</p>
        ) : (
            <div className="space-y-4" aria-busy="true" aria-label="Carregando Battlemaps">
                <Skeleton className="h-10 w-72" />
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-40 w-full" />
            </div>
        )
    const f = mode === "plan" ? p : v,
        reason = q.data.availability?.[mode]
    return (
        <section className="space-y-4">
            <OptionTabs value={mode} onChange={switchTo} options={(["plan", "vision"] as const).map((value) => ({ value, label: stages[value].label }))} />
            <Card>
                <CardContent className="space-y-3 p-6">
                    {(["plan", "vision"] as const).map((k) => (
                        <ToggleCard
                            key={k}
                            id={`battlemap-${k}-enabled`}
                            label={stages[k].toggle}
                            description={stages[k].description}
                            checked={!!enabled[k]}
                            onCheckedChange={(b) => (k === "plan" ? p : v).setValue("enabled", b, { shouldDirty: true })}
                            onLabel="Ligado"
                            offLabel="Desligado"
                        />
                    ))}
                    <AnimatePresence initial={false}>
                        {!dirty && reason && !reason.available && reason.reason && (
                            <motion.p key={mode} {...notice} className="flex items-start gap-2 overflow-hidden text-xs text-muted-foreground">
                                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {stages[mode].label}: {reason.reason}
                            </motion.p>
                        )}
                    </AnimatePresence>
                </CardContent>
            </Card>
            <ProviderModelCard
                key={mode}
                providers={providers}
                form={f}
                onProviderChange={(provider) => {
                    if (provider === "jev") return
                    f.setValue("provider", provider, { shouldDirty: true })
                    for (const k of ["model", "agent", "variant"] as const) f.setValue(k, null, { shouldDirty: true })
                }}
            />
            <label className="block space-y-1 text-sm font-medium">
                Instruções complementares · {stages[mode].label}
                <textarea key={mode} className="block min-h-28 w-full rounded-xl border bg-transparent p-3 font-normal" {...f.register("instructions")} />
            </label>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2 border-t pt-6">
                <Button type="button" variant="outline" className="gap-1.5" disabled={!dirty || save.isPending} onClick={() => reset(q.data.settings)}>
                    <Undo2 className="h-4 w-4" aria-hidden /> Desfazer
                </Button>
                <Button
                    type="button"
                    className="gap-1.5"
                    disabled={!dirty || save.isPending}
                    onClick={() => {
                        const r = battlemapSettings.safeParse({ plan: p.getValues(), vision: v.getValues() })
                        if (!r.success) return fail("Confira os modelos e as instruções nas duas etapas.")
                        save.mutate(r.data, { onSuccess: (s) => reset(s.settings) })
                    }}
                >
                    {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                    Salvar
                </Button>
            </div>
        </section>
    )
}
