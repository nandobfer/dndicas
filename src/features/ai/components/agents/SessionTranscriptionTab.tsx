import { useEffect, useState } from "react"
import { useForm, useWatch, type UseFormReturn } from "react-hook-form"
import { Info, Loader2, Plus, Save, Trash2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { ToggleCard } from "@/components/ui/opex/toggle-card"
import { Input } from "@/core/ui/input"
import { Textarea } from "@/core/ui/textarea"
import { Field } from "@/components/ui/opex/field"
import { FORM_GRID_WIDE } from "@/components/ui/opex/form-grid"
import { GlassCard as Card, GlassCardContent as CardContent } from "@/components/ui/glass-card"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { getAiProvider, type AiProviderId, type AiProviderStatusDto } from "@/lib/ai/providers"
import { AI_TRANSCRIPTION_PROVIDER_IDS, transcriptionModelOptions, type AiTranscriptionMode, type TranscriptionModelOption } from "@/lib/ai/transcription-providers"
import { sessionTranscriptionHooks, useAiModels, useAiProviderStatuses } from "../../hooks/useAi"
import { defaults, sessionTranscriptionSettings, type SessionTranscriptionSettings, type TranscriptionSettings } from "../../session-transcription"
import { AiModelPicker } from "./AiModelPicker"
import { ProviderModelCard } from "./ProviderModelCard"
import { useUpdateHold } from "@/features/desktop/update-activity"

type Choice = { provider: TranscriptionSettings["provider"]; model: string | null; modo: AiTranscriptionMode }
const modeBadge = (o: TranscriptionModelOption) => (
    <span className="shrink-0 rounded bg-muted px-1.5 text-[10px] font-medium text-muted-foreground">{o.modo === "dedicado" ? "transcrição" : "ouve o áudio"}</span>
)
const stages = { transcription: "Transcrição", attribution: "Sugestão de personagem" } as const
const limits = [
    { name: "timeoutSeconds", label: "Tempo-limite por trecho (s)", min: 10, max: 300 },
    { name: "attempts", label: "Tentativas por trecho", min: 1, max: 5 },
    { name: "concurrency", label: "Trechos em paralelo", min: 1, max: 4 },
    { name: "maxMinutesPerSession", label: "Minutos de fala por sessão", min: 1, max: 1440 },
] as const

/** Provedor e modelo de uma escolha da corrente; o modo vem do grupo do modelo (dedicado ou que ouve áudio). */
function ChoiceFields({ value, onChange, providers, label }: { value: Choice; onChange: (next: Choice) => void; providers: AiProviderStatusDto[]; label: string }) {
    const connected = AI_TRANSCRIPTION_PROVIDER_IDS.filter((id) => providers.some((p) => p.id === id && p.connected))
    const models = useAiModels(value.provider)
    const options = value.provider ? transcriptionModelOptions(value.provider, models.data ?? []) : []
    const current = options.find((o) => o.id === value.model && o.modo === value.modo)
    const id = `session-transcription-${label.replace(/\s+/g, "-")}`
    return (
        <div className="space-y-3">
            <Field id={`${id}-provider`} label="Provedor">
                {connected.length ? (
                    <OptionTabs<AiProviderId>
                        id={`${id}-provider`}
                        aria-label={`Provedor · ${label}`}
                        value={value.provider ?? connected[0]!}
                        options={connected.map((p) => ({ value: p, label: getAiProvider(p).name }))}
                        onChange={(provider) => onChange({ provider: provider as Choice["provider"], model: null, modo: "dedicado" })}
                        className="w-full flex-wrap"
                    />
                ) : (
                    <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">Nenhum provedor com transcrição conectado: configure Gemini ou OpenAI na aba Provedores.</p>
                )}
            </Field>
            <div className={FORM_GRID_WIDE}>
                <Field id={`${id}-model`} label="Modelo">
                    <AiModelPicker<TranscriptionModelOption>
                        id={`${id}-model`}
                        aria-label={`Modelo · ${label}`}
                        models={options}
                        selected={current}
                        savedId={value.model}
                        getKey={(o) => `${o.modo}|${o.id}`}
                        badge={modeBadge}
                        onPick={(o) => onChange({ ...value, modo: o.modo, model: o.id })}
                        loading={models.isLoading}
                        loadError={models.isError}
                        disabled={!value.provider}
                        placeholder={value.provider ? "Escolha o modelo" : "Escolha o provedor primeiro"}
                    />
                </Field>
            </div>
        </div>
    )
}

function TranscriptionPanel({ form, providers }: { form: UseFormReturn<TranscriptionSettings>; providers: AiProviderStatusDto[] }) {
    const [provider, model, modo, fallbacks] = useWatch({ control: form.control, name: ["provider", "model", "modo", "fallbacks"] })
    const set = (choice: Choice) => {
        form.setValue("provider", choice.provider, { shouldDirty: true })
        form.setValue("model", choice.model, { shouldDirty: true })
        form.setValue("modo", choice.modo, { shouldDirty: true })
    }
    const setFallbacks = (next: Choice[]) => form.setValue("fallbacks", next, { shouldDirty: true })
    return (
        <>
            <Card>
                <CardContent className="space-y-3 p-6">
                    <h3 className="font-semibold">Modelo principal</h3>
                    <ChoiceFields label="principal" value={{ provider, model, modo }} onChange={set} providers={providers} />
                    <h3 className="pt-2 font-semibold">Reservas</h3>
                    <p className="text-xs text-muted-foreground">Usadas em ordem quando o provedor falha ou passa do tempo-limite. Resposta inválida não troca de modelo.</p>
                    {fallbacks.map((item, index) => (
                        <div key={index} className="flex items-start gap-2">
                            <div className="flex-1">
                                <ChoiceFields
                                    label={`reserva ${index + 1}`}
                                    value={item}
                                    providers={providers}
                                    onChange={(next) => setFallbacks(fallbacks.map((x, i) => (i === index ? next : x)))}
                                />
                            </div>
                            <Button type="button" variant="ghost" aria-label={`Remover reserva ${index + 1}`} onClick={() => setFallbacks(fallbacks.filter((_, i) => i !== index))}>
                                <Trash2 className="h-4 w-4" aria-hidden />
                            </Button>
                        </div>
                    ))}
                    {fallbacks.length < 5 && (
                        <Button type="button" variant="outline" className="gap-1.5" onClick={() => setFallbacks([...fallbacks, { provider: null, model: null, modo: "dedicado" }])}>
                            <Plus className="h-4 w-4" aria-hidden /> Adicionar reserva
                        </Button>
                    )}
                </CardContent>
            </Card>
            <Card>
                <CardContent className="grid gap-3 p-6 sm:grid-cols-2">
                    {limits.map((l) => (
                        <label key={l.name} className="space-y-1 text-sm font-medium">
                            {l.label}
                            <Input type="number" min={l.min} max={l.max} {...form.register(l.name, { valueAsNumber: true })} />
                        </label>
                    ))}
                </CardContent>
            </Card>
        </>
    )
}

/** Integrações → Agentes → Transcrição de sessões (DND-101): transcrição das faixas gravadas e sugestão de personagem. */
export function SessionTranscriptionTab({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
    const q = sessionTranscriptionHooks.useSettings(),
        save = sessionTranscriptionHooks.useSave(),
        { providers } = useAiProviderStatuses()
    const [mode, switchTo] = useState<keyof typeof stages>("transcription"),
        [error, fail] = useState("")
    const t = useForm({ defaultValues: defaults.transcription }),
        a = useForm({ defaultValues: defaults.attribution })
    const dirty = t.formState.isDirty || a.formState.isDirty
    useUpdateHold("editing", dirty)
    const enabled = {
        transcription: useWatch({ control: t.control, name: "enabled" }),
        attribution: useWatch({ control: a.control, name: "enabled" }),
    }
    useEffect(() => {
        onDirtyChange(dirty)
        return () => onDirtyChange(false)
    }, [dirty, onDirtyChange])
    const reset = (s: SessionTranscriptionSettings) => {
        t.reset(s.transcription)
        a.reset(s.attribution)
        fail("")
    }
    useEffect(() => {
        if (q.data && !dirty) {
            t.reset(q.data.settings.transcription)
            a.reset(q.data.settings.attribution)
        }
    }, [q.data, dirty, t, a])
    if (!q.data)
        return q.isError ? (
            <p role="alert">Falha ao carregar Transcrição de sessões.</p>
        ) : (
            <div className="space-y-4" aria-busy="true" aria-label="Carregando Transcrição de sessões">
                <Skeleton className="h-10 w-72" />
                <Skeleton className="h-40 w-full" />
            </div>
        )
    const reason = q.data.availability?.[mode]
    return (
        <section className="space-y-4">
            <OptionTabs value={mode} onChange={switchTo} options={(Object.keys(stages) as (keyof typeof stages)[]).map((value) => ({ value, label: stages[value] }))} />
            <Card>
                <CardContent className="space-y-3 p-6">
                    <ToggleCard
                        id="session-transcription-enabled"
                        label="Transcrever sessões gravadas"
                        description="Ao encerrar uma sessão, cada microfone é transcrito em português, por trechos de fala, no relógio comum da gravação."
                        checked={!!enabled.transcription}
                        onCheckedChange={(b) => t.setValue("enabled", b, { shouldDirty: true })}
                        onLabel="Ligado"
                        offLabel="Desligado"
                    />
                    <ToggleCard
                        id="session-attribution-enabled"
                        label="Sugerir personagem nas falas do mestre"
                        description="A IA recebe só o texto e os nomes dos personagens e NPCs. A sugestão aparece como incerta e só vale depois que o mestre confirmar."
                        checked={!!enabled.attribution}
                        onCheckedChange={(b) => a.setValue("enabled", b, { shouldDirty: true })}
                        onLabel="Ligado"
                        offLabel="Desligado"
                    />
                    {!dirty && reason && !reason.available && reason.reason && (
                        <p className="flex items-start gap-2 text-xs text-muted-foreground">
                            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {stages[mode]}: {reason.reason}
                        </p>
                    )}
                </CardContent>
            </Card>
            {mode === "transcription" ? (
                <TranscriptionPanel form={t} providers={providers} />
            ) : (
                <>
                    <ProviderModelCard
                        providers={providers}
                        form={a}
                        onProviderChange={(provider) => {
                            if (provider === "jev") return
                            a.setValue("provider", provider, { shouldDirty: true })
                            for (const k of ["model", "agent", "variant"] as const) a.setValue(k, null, { shouldDirty: true })
                        }}
                    />
                    <label className="block space-y-1 text-sm font-medium">
                        Instruções complementares · {stages.attribution}
                        <Textarea className="min-h-28 font-normal" {...a.register("instructions")} />
                    </label>
                </>
            )}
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
                        const r = sessionTranscriptionSettings.safeParse({ transcription: t.getValues(), attribution: a.getValues() })
                        if (!r.success) return fail(r.error.issues[0]?.message ? `Confira a configuração: ${r.error.issues[0].message}.` : "Confira a configuração das duas etapas.")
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
