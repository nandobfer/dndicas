import { useState, useEffect } from "react"
import { useForm, useWatch } from "react-hook-form"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Checkbox } from "@/core/ui/checkbox"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { battlemapHooks, useAiProviderStatuses } from "../../hooks/useAi"
import { defaults, battlemapSettings } from "../../battlemaps"
import { ProviderModelCard } from "./ProviderModelCard"

export function BattlemapTab({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
    const q = battlemapHooks.useSettings(),
        save = battlemapHooks.useSave(),
        { providers } = useAiProviderStatuses()
    const [mode, switchTo] = useState("plan"),
        [error, fail] = useState("")
    const p = useForm({ defaultValues: defaults.plan }),
        v = useForm({ defaultValues: defaults.vision }),
        limits = useForm({ defaultValues: { campaign: 20, user: 20 } })
    const dirty = [p.formState.isDirty, v.formState.isDirty, limits.formState.isDirty].some(Boolean)
    const planEnabled = useWatch({ control: p.control, name: "enabled" }),
        visionEnabled = useWatch({ control: v.control, name: "enabled" })
    useEffect(() => {
        onDirtyChange(dirty)
        return () => onDirtyChange(false)
    }, [dirty, onDirtyChange])
    const reset = (s: typeof defaults) => {
        p.reset(s.plan)
        v.reset(s.vision)
        limits.reset({ campaign: s.campaign, user: s.user })
        fail("")
    }
    useEffect(() => {
        if (q.data && !dirty) {
            const { plan, vision, campaign, user } = q.data.settings
            p.reset(plan)
            v.reset(vision)
            limits.reset({ campaign, user })
        }
    }, [q.data, dirty, p, v, limits])
    if (!q.data) return <p>{q.isError ? "Falha ao carregar Battlemaps." : "Carregando…"}</p>
    const f = mode === "plan" ? p : v
    return (
        <section className="space-y-4">
            <OptionTabs
                value={mode}
                onChange={switchTo}
                options={[
                    { value: "plan", label: "Planta" },
                    { value: "vision", label: "Detecção e conferência" },
                ]}
            />
            <p>
                {mode === "plan" ? "A arte usa o Gerador de imagens com referência." : "Escolha um modelo multimodal que aceite imagens."}
            </p>
            <label className="flex gap-2">
                <Checkbox
                    checked={mode === "plan" ? planEnabled : visionEnabled}
                    onCheckedChange={(b) => f.setValue("enabled", !!b, { shouldDirty: true })}
                />
                Ativar esta etapa
            </label>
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
            <label>
                Instruções complementares
                <textarea key={mode} className="block w-full rounded border bg-transparent p-3" {...f.register("instructions")} />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
                {(["campaign", "user"] as const).map((k) => (
                    <label key={k}>
                        Análises por {k === "user" ? "pessoa" : "campanha"} em 24 h
                        <Input type="number" min={0} max={10000} {...limits.register(k, { valueAsNumber: true })} />
                    </label>
                ))}
            </div>
            {error && <p role="alert">{error}</p>}
            <Button
                disabled={!dirty || save.isPending}
                onClick={() => {
                    const r = battlemapSettings.safeParse({ plan: p.getValues(), vision: v.getValues(), ...limits.getValues() })
                    if (!r.success) return fail("Confira os modelos, as instruções e as cotas nas duas etapas.")
                    save.mutate(r.data, { onSuccess: (s) => reset(s.settings) })
                }}
            >
                Salvar configurações
            </Button>{" "}
            <Button variant="ghost" onClick={() => reset(q.data.settings)}>
                Desfazer
            </Button>
        </section>
    )
}
