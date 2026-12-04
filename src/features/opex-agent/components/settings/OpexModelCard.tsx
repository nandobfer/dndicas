"use client"

import { AnimatePresence, motion } from "framer-motion"
import { Controller, useWatch, type UseFormReturn } from "react-hook-form"
import { GlassCard as Card, GlassCardContent as CardContent, GlassCardDescription as CardDescription, GlassCardHeader as CardHeader, GlassCardTitle as CardTitle } from "@/components/ui/glass-card"
import { Field } from "@/components/ui/opex/field"
import { FieldTrigger } from "@/components/ui/opex/field-trigger"
import { FORM_GRID_WIDE } from "@/components/ui/opex/form-grid"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { SearchPicker } from "@/components/ui/opex/search-picker"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/opex/select"
import { apiErrorMessage } from "@/lib/api"
import { getAiProvider, type AiModelDto, type AiProviderStatusDto } from "@/lib/ai/providers"
import { useAiModels } from "@/features/ai/hooks/useAi"
import { anyTextProviderConnected, textProviderOptions } from "@/features/ai/provider-options"
import { OPEX_PROVIDER_RESTRICTIONS, type OpexProviderId } from "../../constants"
import type { OpexAgentSettings } from "../../schemas"

const DEFAULT_OPTION = "__default__"
const SAME_AS_MAIN = "__same__"
const toNumberOrNull = (value: string) => (value.trim() === "" ? null : Number(value))

interface OpexModelCardProps {
    form: UseFormReturn<OpexAgentSettings>
    target: "main" | "title"
    providers: AiProviderStatusDto[]
    title: string
    description: string
}

/**
 * Provedor (a lista completa de texto, com os restritos do agente desabilitados e o motivo), modelo, variante e, no
 * principal, a amostragem.
 */
export function OpexModelCard({ form, target, providers, title, description }: OpexModelCardProps) {
    const errors = form.formState.errors[target]
    const provider = useWatch({ control: form.control, name: `${target}.provider` })
    const modelId = useWatch({ control: form.control, name: `${target}.model` })
    const models = useAiModels(provider)
    const model = models.data?.find((item) => item.id === modelId)
    const def = provider ? getAiProvider(provider) : null
    const anyConnected = anyTextProviderConnected(providers, OPEX_PROVIDER_RESTRICTIONS)
    const id = (field: string) => `opex-${target}-${field}`

    const changeProvider = (next: string) => {
        const value = next === SAME_AS_MAIN ? null : (next as OpexProviderId)
        if (value === provider) return
        form.setValue(`${target}.provider`, value, { shouldDirty: true, shouldValidate: true })
        form.setValue(`${target}.model`, null, { shouldDirty: true, shouldValidate: true })
        form.setValue(`${target}.variant`, null, { shouldDirty: true })
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5 p-6 pt-0">
                <Field id={id("provider")} label="Provedor" error={errors?.provider?.message}>
                    {!anyConnected && target === "main" ? (
                        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">Nenhum provedor conectado que execute as ferramentas do app: configure e teste um provedor na aba Provedores.</p>
                    ) : (
                        <OptionTabs<string>
                            id={id("provider")}
                            options={[
                                ...(target === "title" ? [{ value: SAME_AS_MAIN, label: "Mesmo do agente" }] : []),
                                ...textProviderOptions(providers, OPEX_PROVIDER_RESTRICTIONS),
                            ]}
                            value={provider ?? (target === "title" ? SAME_AS_MAIN : "")}
                            onChange={changeProvider}
                            className="w-full flex-wrap"
                        />
                    )}
                    <p className="text-xs text-muted-foreground">O OpenCode fica desabilitado: ele {OPEX_PROVIDER_RESTRICTIONS.opencode}.</p>
                </Field>

                <AnimatePresence initial={false}>
                    {provider && (
                        <motion.div key="model" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                            <div className={FORM_GRID_WIDE}>
                                <Field id={id("model")} label="Modelo" error={errors?.model?.message ?? (models.isError ? apiErrorMessage(models.error, "Não foi possível listar os modelos") : undefined)}>
                                    <SearchPicker<AiModelDto>
                                        trigger={<FieldTrigger id={id("model")} placeholder="Escolha o modelo" invalid={Boolean(errors?.model)} value={model ? model.name : modelId || undefined} />}
                                        items={models.data ?? []}
                                        getKey={(item) => item.id}
                                        searchKeys={["name", "id", "group"]}
                                        renderItem={(item) => (
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate font-medium">{item.name}</span>
                                                <span className="block truncate font-mono text-[11px] text-muted-foreground">{item.id}</span>
                                            </span>
                                        )}
                                        onPick={(item) => {
                                            form.setValue(`${target}.model`, item.id, { shouldDirty: true, shouldValidate: true })
                                            form.setValue(`${target}.variant`, null, { shouldDirty: true })
                                        }}
                                        loading={models.isLoading}
                                        matchTriggerWidth
                                        placeholder="Buscar modelo"
                                        searchLabel="Buscar modelo"
                                        listLabel="Modelos"
                                        emptyText={models.isError ? "Não foi possível listar os modelos" : "Nenhum modelo disponível"}
                                        emptySearchText="Nenhum modelo encontrado"
                                    />
                                </Field>
                                {def && model && model.variants.length > 0 && (
                                    <Field id={id("variant")} label={def.variantLabel}>
                                        <Controller
                                            control={form.control}
                                            name={`${target}.variant`}
                                            render={({ field }) => (
                                                <Select value={field.value ?? DEFAULT_OPTION} onValueChange={(value) => field.onChange(value === DEFAULT_OPTION ? null : value)}>
                                                    <SelectTrigger id={id("variant")} className="w-full">
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value={DEFAULT_OPTION}>Padrão do modelo</SelectItem>
                                                        {model.variants.map((variant) => (
                                                            <SelectItem key={variant} value={variant}>
                                                                {variant}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            )}
                                        />
                                    </Field>
                                )}
                                {target === "main" && def?.supportsSampling && (
                                    <>
                                        <Field id={id("temperature")} label="Temperatura" error={form.formState.errors.main?.temperature?.message}>
                                            <Controller
                                                control={form.control}
                                                name="main.temperature"
                                                render={({ field }) => <Input id={id("temperature")} type="number" step="0.1" min={0} max={2} placeholder="Padrão do modelo" value={field.value ?? ""} onChange={(event) => field.onChange(toNumberOrNull(event.target.value))} />}
                                            />
                                        </Field>
                                        <Field id={id("max-tokens")} label="Máximo de tokens por resposta" error={form.formState.errors.main?.maxOutputTokens?.message}>
                                            <Controller
                                                control={form.control}
                                                name="main.maxOutputTokens"
                                                render={({ field }) => <Input id={id("max-tokens")} type="number" step="256" min={256} placeholder="Padrão do modelo" value={field.value ?? ""} onChange={(event) => field.onChange(toNumberOrNull(event.target.value))} />}
                                            />
                                        </Field>
                                    </>
                                )}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </CardContent>
        </Card>
    )
}
