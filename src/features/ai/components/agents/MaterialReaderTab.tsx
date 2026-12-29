import { useEffect, useState } from "react"
import { useForm, useWatch } from "react-hook-form"
import { Info, Loader2, Save, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { ToggleCard } from "@/components/ui/opex/toggle-card"
import { Input } from "@/core/ui/input"
import { Textarea } from "@/core/ui/textarea"
import { GlassCard as Card, GlassCardContent as CardContent } from "@/components/ui/glass-card"
import { materialReaderHooks, useAiProviderStatuses } from "../../hooks/useAi"
import { defaults, materialReaderSettings, type MaterialReaderSettings } from "../../material-reader"
import { ProviderModelCard } from "./ProviderModelCard"
import { useUpdateHold } from "@/features/desktop/update-activity"

const limits = [
    { name: "automaticPages", label: "Páginas lidas sem confirmação, por lote", min: 0, max: 200 },
    { name: "automaticMinutes", label: "Minutos de áudio sem confirmação, por lote", min: 0, max: 240 },
    { name: "attempts", label: "Tentativas por página", min: 1, max: 5 },
    { name: "concurrency", label: "Páginas em paralelo", min: 1, max: 4 },
    { name: "timeoutSeconds", label: "Tempo-limite por página (s)", min: 30, max: 600 },
] as const

/** Integrações → Agentes → Leitor de materiais (DND-127): páginas digitalizadas, imagens, categoria e conflitos. */
export function MaterialReaderTab({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
    const q = materialReaderHooks.useSettings()
    const save = materialReaderHooks.useSave()
    const { providers } = useAiProviderStatuses()
    const [error, fail] = useState("")
    const { reader, ...rest } = defaults
    const model = useForm({ defaultValues: reader })
    const options = useForm({ defaultValues: rest })
    const dirty = model.formState.isDirty || options.formState.isDirty
    useUpdateHold("editing", dirty)
    const enabled = useWatch({ control: model.control, name: "enabled" })
    useEffect(() => {
        onDirtyChange(dirty)
        return () => onDirtyChange(false)
    }, [dirty, onDirtyChange])
    const reset = ({ reader, ...rest }: MaterialReaderSettings) => {
        model.reset(reader)
        options.reset(rest)
        fail("")
    }
    useEffect(() => {
        if (!q.data || dirty) return
        const { reader, ...rest } = q.data.settings
        model.reset(reader)
        options.reset(rest)
    }, [q.data, dirty, model, options])
    if (!q.data)
        return q.isError ? (
            <p role="alert">Falha ao carregar o Leitor de materiais.</p>
        ) : (
            <div className="space-y-4" aria-busy="true" aria-label="Carregando o Leitor de materiais">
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
                        id="material-reader-enabled"
                        label="Ler materiais com IA"
                        description="Lê páginas digitalizadas, mapas e imagens que o mestre envia. Textos, planilhas e PDFs com texto são lidos sem IA e sem custo."
                        checked={!!enabled}
                        onCheckedChange={(b) => model.setValue("enabled", b, { shouldDirty: true })}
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
                // O agente do OpenCode tem ferramentas próprias; o material enviado não pode chegar até elas.
                providers={providers.filter(({ id }) => id !== "opencode")}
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
                    <p className="text-xs text-muted-foreground">Acima do limite, o mestre vê a quantidade e a estimativa antes de confirmar. O modelo precisa aceitar imagens. O áudio usa o agente Transcrição de sessões.</p>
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
                        const r = materialReaderSettings.safeParse({ ...options.getValues(), reader: model.getValues() })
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
