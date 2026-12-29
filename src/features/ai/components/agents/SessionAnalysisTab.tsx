import { useEffect, useState } from "react"
import { useForm, useWatch } from "react-hook-form"
import { Info, Loader2, Save, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { ToggleCard } from "@/components/ui/opex/toggle-card"
import { Input } from "@/core/ui/input"
import { Textarea } from "@/core/ui/textarea"
import { GlassCard as Card, GlassCardContent as CardContent } from "@/components/ui/glass-card"
import { sessionAnalysisHooks, useAiProviderStatuses } from "../../hooks/useAi"
import { defaults, sessionAnalysisSettings, type SessionAnalysisSettings } from "../../session-analysis"
import { ProviderModelCard } from "./ProviderModelCard"
import { useUpdateHold } from "@/features/desktop/update-activity"

const limits = [
    { name: "automaticImages", label: "Ilustrações automáticas por sessão", min: 0, max: 10 },
    { name: "attempts", label: "Tentativas por etapa", min: 1, max: 5 },
    { name: "concurrency", label: "Sessões em paralelo", min: 1, max: 4 },
    { name: "timeoutSeconds", label: "Tempo-limite por etapa (s)", min: 30, max: 600 },
] as const

/** Integrações → Agentes → Análise de sessões (DND-103): resumo, feitos, destaques e propostas para o diário. */
export function SessionAnalysisTab({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
    const q = sessionAnalysisHooks.useSettings(),
        save = sessionAnalysisHooks.useSave(),
        { providers } = useAiProviderStatuses()
    const [error, fail] = useState("")
    const { analysis, ...rest } = defaults
    const model = useForm({ defaultValues: analysis }),
        options = useForm({ defaultValues: rest })
    const dirty = model.formState.isDirty || options.formState.isDirty
    useUpdateHold("editing", dirty)
    const enabled = useWatch({ control: model.control, name: "enabled" }),
        automatic = useWatch({ control: options.control, name: "automatic" })
    useEffect(() => {
        onDirtyChange(dirty)
        return () => onDirtyChange(false)
    }, [dirty, onDirtyChange])
    const reset = ({ analysis, ...rest }: SessionAnalysisSettings) => {
        model.reset(analysis)
        options.reset(rest)
        fail("")
    }
    useEffect(() => {
        if (!q.data || dirty) return
        const { analysis, ...rest } = q.data.settings
        model.reset(analysis)
        options.reset(rest)
    }, [q.data, dirty, model, options])
    if (!q.data)
        return q.isError ? (
            <p role="alert">Falha ao carregar Análise de sessões.</p>
        ) : (
            <div className="space-y-4" aria-busy="true" aria-label="Carregando Análise de sessões">
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-40 w-full" />
            </div>
        )
    const reason = q.data.availability
    return (
        <section className="space-y-4">
            <Card>
                <CardContent className="space-y-3 p-6">
                    <ToggleCard
                        id="session-analysis-enabled"
                        label="Analisar sessões transcritas"
                        description="Gera resumo, análise, feitos, destaques e propostas para o diário. Tudo nasce como rascunho para o mestre revisar."
                        checked={!!enabled}
                        onCheckedChange={(b) => model.setValue("enabled", b, { shouldDirty: true })}
                        onLabel="Ligado"
                        offLabel="Desligado"
                    />
                    <ToggleCard
                        id="session-analysis-automatic"
                        label="Iniciar ao terminar a transcrição"
                        description="Desligado, o mestre inicia a análise na página da sessão."
                        checked={!!automatic}
                        onCheckedChange={(b) => options.setValue("automatic", b, { shouldDirty: true })}
                        onLabel="Ligado"
                        offLabel="Desligado"
                    />
                    {!dirty && !reason.available && reason.reason && (
                        <p className="flex items-start gap-2 text-xs text-muted-foreground">
                            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {reason.reason}
                        </p>
                    )}
                </CardContent>
            </Card>
            <ProviderModelCard
                providers={providers}
                form={model}
                onProviderChange={(provider) => {
                    if (provider === "jev") return
                    model.setValue("provider", provider, { shouldDirty: true })
                    for (const k of ["model", "agent", "variant"] as const) model.setValue(k, null, { shouldDirty: true })
                }}
            />
            <Card>
                <CardContent className="space-y-3 p-6">
                    <div className="grid gap-3 sm:grid-cols-2">
                        {limits.map((l) => (
                            <label key={l.name} className="space-y-1 text-sm font-medium">
                                {l.label}
                                <Input type="number" min={l.min} max={l.max} {...options.register(l.name, { valueAsNumber: true })} />
                            </label>
                        ))}
                    </div>
                    <p className="text-xs text-muted-foreground">As ilustrações usam o Gerador de imagens.</p>
                </CardContent>
            </Card>
            <label className="block space-y-1 text-sm font-medium">
                Instruções
                <Textarea className="min-h-28 font-normal" {...model.register("instructions")} />
            </label>
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
            <div className="flex flex-wrap justify-end gap-2 border-t pt-6">
                <Button type="button" variant="outline" className="gap-1.5" disabled={!dirty || save.isPending} onClick={() => reset(q.data.settings)}>
                    <Undo2 className="h-4 w-4" aria-hidden /> Desfazer
                </Button>
                <Button
                    type="button"
                    className="gap-1.5"
                    disabled={!dirty || save.isPending}
                    onClick={() => {
                        const r = sessionAnalysisSettings.safeParse({ ...options.getValues(), analysis: model.getValues() })
                        if (!r.success) return fail(`Confira a configuração: ${r.error.issues[0]?.message ?? "há campos inválidos"}.`)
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
