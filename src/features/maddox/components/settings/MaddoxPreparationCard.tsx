"use client"

import { useEffect } from "react"
import { useForm, type UseFormReturn } from "react-hook-form"
import { ToggleCard } from "@/components/ui/opex/toggle-card"
import { Input } from "@/core/ui/input"
import { Textarea } from "@/core/ui/textarea"
import { defaults } from "@/features/ai/campaign-structurer"
import { ProviderModelCard } from "@/features/ai/components/agents/ProviderModelCard"
import type { AiProviderStatusDto } from "@/lib/ai/providers"
import type { MaddoxSettings } from "../../schemas"

export function MaddoxPreparationCard({ form, providers, reason }: { form: UseFormReturn<MaddoxSettings>; providers: AiProviderStatusDto[]; reason?: string | null }) {
    const custom = form.watch("preparation")
    const model = useForm({ values: custom?.structurer ?? defaults.structurer })
    useEffect(() => {
        const subscription = model.watch((_, { name }) => {
            const current = form.getValues("preparation")
            if (name && current) form.setValue("preparation", { ...current, structurer: model.getValues() }, { shouldDirty: true, shouldValidate: true })
        })
        return () => subscription.unsubscribe()
    }, [form, model])
    return <section className="space-y-3">
        <h3 className="font-semibold">Preparação da aventura</h3>
        <ToggleCard id="maddox-plan" label="Personalizar para o Maddox" description="Desligue para usar as configurações do Estruturador de campanhas." checked={!!custom}
            onCheckedChange={checked => form.setValue("preparation", checked ? { ...defaults, structurer: { ...defaults.structurer, enabled: true } } : null, { shouldDirty: true, shouldValidate: true })} />
        <p className="text-sm text-muted-foreground">Configuração salva: {reason ?? "Estruturador disponível"}</p>
        {custom && <ProviderModelCard form={model} providers={providers.filter(p => p.id !== "opencode")} onProviderChange={provider => {
            if (provider === "jev") return
            model.setValue("provider", provider)
            for (const field of ["model","agent","variant"] as const) model.setValue(field, null)
        }} />}
        {custom && <>
            <div className="grid gap-3 sm:grid-cols-3">
                <label>Tentativas por etapa<Input type="number" min={1} max={5} {...form.register("preparation.attempts", { valueAsNumber: true })} /></label>
                <label>Etapas em paralelo<Input type="number" min={1} max={4} {...form.register("preparation.concurrency", { valueAsNumber: true })} /></label>
                <label>Tempo-limite por etapa (s)<Input type="number" min={30} max={900} {...form.register("preparation.timeoutSeconds", { valueAsNumber: true })} /></label>
            </div>
            <label>Instruções da preparação<Textarea {...model.register("instructions")} /></label>
        </>}
        {form.formState.errors.preparation && <p role="alert">Confira o provedor e o modelo da preparação.</p>}
    </section>
}
