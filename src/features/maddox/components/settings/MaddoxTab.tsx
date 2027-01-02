"use client"

import { useEffect, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"
import { Bot, ImageIcon, Info, Loader2, MapPinned, RotateCcw, Save, ScanEye, Server, Settings2, Undo2, UserRound } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { GlassCard as Card, GlassCardContent as CardContent, GlassCardDescription as CardDescription, GlassCardHeader as CardHeader, GlassCardTitle as CardTitle } from "@/components/ui/glass-card"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { Textarea } from "@/components/ui/opex/textarea"
import { FormToggleCard } from "@/components/ui/opex/toggle-card"
import { ErrorState } from "@/components/feedback/ErrorState"
import { useAiProviderStatuses, useImageGeneratorSettings } from "@/features/ai/hooks/useAi"
import { AgentSettingsTabs } from "@/features/ai/components/AgentSettingsTabs"
import type { IntegrationTabDef } from "@/features/integrations/components/tabs/IntegrationTabs"
import { apiErrorMessage } from "@/lib/api"
import { DEFAULT_MADDOX_COMBAT_ADJUST_INSTRUCTIONS, DEFAULT_MADDOX_COMBAT_PREP_INSTRUCTIONS, DEFAULT_MADDOX_INSTRUCTIONS, DEFAULT_MADDOX_INTERVIEWER_INSTRUCTIONS, DEFAULT_MADDOX_OPEX_CHARACTER_INSTRUCTIONS, MADDOX_OPEX_NPC_LIMIT_MAX, MADDOX_SCRIPT_KINDS, type MaddoxScriptKind } from "../../constants"
import { DEFAULT_MADDOX_SETTINGS, maddoxSettingsSchema, type MaddoxSettings } from "../../schemas"
import { firstHiddenFormError } from "../../form-errors"
import { draftFromScript, isScriptDraftDirty, isScriptDraftValid, type MaddoxScriptDraft } from "../../script-draft"
import type { MaddoxScriptVersionDto } from "../../types"
import { useMaddoxSettings, useSaveMaddoxScript, useSaveMaddoxSettings } from "../../hooks/useMaddoxSettings"
import { MaddoxAvatarCard } from "./MaddoxAvatarCard"
import { MaddoxJevCard } from "./MaddoxJevCard"
import { AgentMemoriesLink } from "@/features/engramind/components/AgentMemoriesLink"
import { MaddoxModelCard } from "./MaddoxModelCard"
import { MaddoxPreparationCard } from "./MaddoxPreparationCard"
import { MaddoxOpencodeMcpCard, MaddoxOpencodePolicyCard, MaddoxOpencodeSessionsCard } from "./MaddoxOpencodeCard"
import { MaddoxSceneImagesCard } from "./MaddoxSceneImagesCard"
import { MaddoxScriptCard } from "./MaddoxScriptCard"
import { MaddoxOpexMemoriesCard, NPC_OPEX_MEMORIES_COPY } from "./MaddoxOpexMemoriesCard"
import { useUpdateHold } from "@/features/desktop/update-activity"

type MaddoxSection = "geral" | "entrevista-cenario" | "entrevista-personagem" | "personagem-opex" | "imagens" | "jev" | "opencode"
const SECTIONS: IntegrationTabDef<MaddoxSection>[] = [
    { id: "geral", label: "Geral", icon: Settings2 },
    { id: "entrevista-cenario", label: "Entrevista: cenário", icon: MapPinned },
    { id: "entrevista-personagem", label: "Entrevista: personagem", icon: UserRound },
    { id: "personagem-opex", label: "Personagem Opex", icon: Bot },
    { id: "imagens", label: "Imagens", icon: ImageIcon },
    { id: "jev", label: "JEV", icon: ScanEye },
    { id: "opencode", label: "OpenCode", icon: Server },
]
const SCRIPT_SECTION: Record<MaddoxScriptKind, MaddoxSection> = { scenario: "entrevista-cenario", character: "entrevista-personagem" }

const noticeMotion = { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" }, exit: { opacity: 0, height: 0 }, transition: { duration: 0.2 } }

type ScriptDrafts = Record<MaddoxScriptKind, { draft: MaddoxScriptDraft; baseline: MaddoxScriptVersionDto }>

/**
 * Aba "Agente Maddox" de `/integracoes/ia`, em seções: Geral (ativo, avatar, modelos do Maddox e do
 * entrevistador, instruções), Entrevista: cenário e Entrevista: personagem (roteiros versionados,
 * salvos à parte), Imagens (situações e frequência das imagens nas cenas), JEV (chaves por decisão), OpenCode (política e sessões) e Memórias. Um único
 * formulário para Geral, Imagens, JEV e OpenCode: trocar de seção mantém o rascunho.
 */
export function MaddoxTab({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
    const query = useMaddoxSettings()
    const save = useSaveMaddoxSettings()
    const saveScenario = useSaveMaddoxScript("scenario")
    const saveCharacter = useSaveMaddoxScript("character")
    const scriptSavers = { scenario: saveScenario, character: saveCharacter }
    const imageGenerator = useImageGeneratorSettings()
    // `true`: inclui o JEV, que não gera texto e fica fora da lista padrão.
    const { providers } = useAiProviderStatuses(true)
    const form = useForm<MaddoxSettings>({ resolver: zodResolver(maddoxSettingsSchema), mode: "onChange", defaultValues: DEFAULT_MADDOX_SETTINGS })
    const [scripts, setScripts] = useState<ScriptDrafts | null>(null)
    // O rascunho dos roteiros nasce uma vez, durante a renderização (um refetch não sobrescreve o que está sendo editado).
    if (query.data && !scripts) {
        const loaded = query.data
        setScripts(Object.fromEntries(MADDOX_SCRIPT_KINDS.map((kind) => [kind, { draft: draftFromScript(loaded.scripts[kind].current), baseline: loaded.scripts[kind].current }])) as ScriptDrafts)
    }
    const formDirty = form.formState.isDirty
    const scriptsDirty = scripts ? MADDOX_SCRIPT_KINDS.some((kind) => isScriptDraftDirty(scripts[kind].draft, scripts[kind].baseline)) : false
    const dirty = formDirty || scriptsDirty
    useUpdateHold("editing", dirty)

    useEffect(() => {
        if (query.data) form.reset(query.data.settings)
    }, [query.data?.settings, form]) // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        onDirtyChange(dirty)
        return () => onDirtyChange(false)
    }, [dirty, onDirtyChange])

    if (query.isLoading || (query.data && !scripts)) return <Skeleton className="h-96 w-full" />
    if (query.isError || !query.data || !scripts) return <ErrorState title="Não foi possível carregar a configuração" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />

    const data = query.data
    const availability = data.availability
    const errors = form.formState.errors
    const jevStatus = providers.find((item) => item.id === "jev")

    const resetScript = (kind: MaddoxScriptKind, script: MaddoxScriptVersionDto) => setScripts((current) => (current ? { ...current, [kind]: { draft: draftFromScript(script), baseline: script } } : current))

    const footer = (go: (section: MaddoxSection) => void) => {
        // Os campos com validação na tela ficam em Geral: com erro, volta para lá.
        const submit = form.handleSubmit(
            async (values) => {
                const saved = await save.mutateAsync(values).catch(() => null)
                if (saved) form.reset(saved.settings)
            },
            (fieldErrors) => {
                go(fieldErrors.opencode ? "opencode" : fieldErrors.sceneImages ? "imagens" : fieldErrors.opexCharacter || fieldErrors.opexCharacterInstructions || fieldErrors.opexNpcLimit || fieldErrors.rigorModels?.opexCharacter ? "personagem-opex" : "geral")
                // Campos sem mensagem própria na tela (ex.: URL do avatar) não podem falhar em silêncio.
                const hidden = firstHiddenFormError(fieldErrors)
                if (hidden) toast.error(`Não foi possível salvar: ${hidden}`)
            },
        )
        return (
            <div className="flex flex-wrap justify-end gap-2 border-t pt-6">
                <Button type="button" variant="outline" className="gap-1.5" disabled={!formDirty || save.isPending} onClick={() => form.reset(data.settings)}>
                    <Undo2 className="h-4 w-4" aria-hidden /> Desfazer
                </Button>
                <Button type="button" data-ctrl-enter-submit className="gap-1.5" disabled={(!formDirty && !data.isDefault) || save.isPending} onClick={() => void submit()}>
                    {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                    Salvar
                </Button>
            </div>
        )
    }

    const scriptSection = (kind: MaddoxScriptKind) => {
        const { draft, baseline } = scripts[kind]
        const current = data.scripts[kind].current
        const outdated = draft.version !== current.version
        const scriptDirty = isScriptDraftDirty(draft, baseline)
        const saver = scriptSavers[kind]
        const submit = async () => {
            const state = await saver.mutateAsync({ guide: draft.guide, topics: draft.topics, notes: draft.notes, version: draft.version }).catch(() => null)
            if (state) resetScript(kind, state.current)
        }
        return (
            <>
                <MaddoxScriptCard kind={kind} state={data.scripts[kind]} draft={draft} onChange={(next) => setScripts((value) => (value ? { ...value, [kind]: { ...value[kind], draft: next } } : value))} />
                {outdated && <p className="text-xs text-warning">Outra pessoa salvou a versão v{current.version} do roteiro. Desfaça para carregá-la; salvar este rascunho será recusado.</p>}
                <div className="flex flex-wrap justify-end gap-2 border-t pt-6">
                    <Button type="button" variant="outline" className="gap-1.5" disabled={(!scriptDirty && !outdated) || saver.isPending} onClick={() => resetScript(kind, current)}>
                        <Undo2 className="h-4 w-4" aria-hidden /> Desfazer roteiro
                    </Button>
                    <Button type="button" className="gap-1.5" disabled={!scriptDirty || !isScriptDraftValid(draft) || saver.isPending} onClick={() => void submit()}>
                        {saver.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                        Salvar nova versão do roteiro
                    </Button>
                </div>
            </>
        )
    }

    return (
        <AgentSettingsTabs<MaddoxSection> tabs={SECTIONS} fallback="geral" label="Seções do Agente Maddox">
            {(section, go) => (
                <>
                    {section === "geral" && (
                        <>
                            <Card>
                                <CardContent className="space-y-3 pt-6">
                                    <FormToggleCard<MaddoxSettings>
                                        control={form.control}
                                        name="enabled"
                                        id="maddox-enabled"
                                        label="Agente Maddox"
                                        description="Mestre e narrador das Campanhas Maddox: conduz as entrevistas de cenário e de personagem e narra as campanhas por turnos, com o grau de rigor escolhido em cada campanha"
                                    />
                                    <AnimatePresence initial={false}>
                                        {!formDirty && !availability.available && availability.reason && (
                                            <motion.p key="availability" {...noticeMotion} className="flex items-start gap-2 overflow-hidden text-xs text-muted-foreground">
                                                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {availability.reason}
                                            </motion.p>
                                        )}
                                    </AnimatePresence>
                                </CardContent>
                            </Card>

                            <MaddoxAvatarCard form={form} imageGenerator={imageGenerator.data?.availability} />
                            <MaddoxModelCard form={form} target="main" providers={providers} title="Maddox (narrador)" description="Modelo que narra as campanhas como mestre. Inclui o OpenCode, com sessões próprias por campanha." />
                            <MaddoxModelCard form={form} target="interviewer" providers={providers} title="Entrevistador" description="Modelo que conduz as entrevistas de cenário e de personagem. Sem provedor próprio, usa o do Maddox." />
                            <MaddoxPreparationCard form={form} providers={providers} reason={data.preparationAvailability?.reason} />

                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-base">Instruções</CardTitle>
                                    <CardDescription>Prompt de sistema do Maddox e do entrevistador. O grau de rigor da campanha, o roteiro da entrevista e as memórias entram sozinhos. As instruções do entrevistador valem para as duas entrevistas; o guia de cada uma fica nas abas de entrevista.</CardDescription>
                                </CardHeader>
                                <CardContent className="space-y-5">
                                    <Field id="maddox-instructions" label="Maddox (narrador)" error={errors.instructions?.message}>
                                        <Textarea id="maddox-instructions" rows={10} className="font-mono text-xs" {...form.register("instructions")} />
                                        <div className="flex justify-end">
                                            <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => form.setValue("instructions", DEFAULT_MADDOX_INSTRUCTIONS, { shouldDirty: true, shouldValidate: true })}>
                                                <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Restaurar padrão
                                            </Button>
                                        </div>
                                    </Field>
                                    <Field id="maddox-interviewer-instructions" label="Entrevistador (instruções gerais)" error={errors.interviewerInstructions?.message}>
                                        <p id="maddox-interviewer-instructions-help" className="text-xs text-muted-foreground">
                                            Valem para as duas entrevistas (cenário e personagem). Regras de ritmo, como quantas perguntas por mensagem, podem ser escritas aqui ou no guia de cada entrevista; sem regra escrita, o Maddox não segue um número fixo.
                                        </p>
                                        <Textarea id="maddox-interviewer-instructions" aria-describedby="maddox-interviewer-instructions-help" rows={8} className="font-mono text-xs" {...form.register("interviewerInstructions")} />
                                        <div className="flex justify-end">
                                            <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => form.setValue("interviewerInstructions", DEFAULT_MADDOX_INTERVIEWER_INSTRUCTIONS, { shouldDirty: true, shouldValidate: true })}>
                                                <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Restaurar padrão
                                            </Button>
                                        </div>
                                    </Field>
                                </CardContent>
                            </Card>
                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-base">Combate tático</CardTitle>
                                    <CardDescription>
                                        Critério do Maddox ao preparar a mesa de cada personagem durante a iniciativa e ao examinar os pedidos de ajuste de uma opção na vez do jogador. Usa o mesmo modelo do narrador; o grau de rigor, a ficha inteira e o formato da resposta entram sozinhos.
                                    </CardDescription>
                                </CardHeader>
                                <CardContent className="space-y-5">
                                    <Field id="maddox-combat-prep-instructions" label="Preparação do combate" error={errors.combatPrepInstructions?.message}>
                                        <Textarea id="maddox-combat-prep-instructions" rows={7} className="font-mono text-xs" {...form.register("combatPrepInstructions")} />
                                        <div className="flex justify-end">
                                            <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => form.setValue("combatPrepInstructions", DEFAULT_MADDOX_COMBAT_PREP_INSTRUCTIONS, { shouldDirty: true, shouldValidate: true })}>
                                                <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Restaurar padrão
                                            </Button>
                                        </div>
                                    </Field>
                                    <Field id="maddox-combat-adjust-instructions" label="Pedidos de ajuste no combate" error={errors.combatAdjustInstructions?.message}>
                                        <Textarea id="maddox-combat-adjust-instructions" rows={6} className="font-mono text-xs" {...form.register("combatAdjustInstructions")} />
                                        <div className="flex justify-end">
                                            <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => form.setValue("combatAdjustInstructions", DEFAULT_MADDOX_COMBAT_ADJUST_INSTRUCTIONS, { shouldDirty: true, shouldValidate: true })}>
                                                <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Restaurar padrão
                                            </Button>
                                        </div>
                                    </Field>
                                </CardContent>
                            </Card>
                            {footer(go)}
                        </>
                    )}
                    {section === SCRIPT_SECTION.scenario && scriptSection("scenario")}
                    {section === SCRIPT_SECTION.character && scriptSection("character")}
                    {section === "personagem-opex" && (
                        <>
                            <MaddoxModelCard
                                form={form}
                                target="opexCharacter"
                                providers={providers}
                                title="Personagem Opex"
                                description="Modelo dos personagens controlados por IA que o dono adiciona às campanhas: respondem à entrevista, declaram, perguntam ao mestre e agem no combate. Sem provedor próprio, usa o do Maddox."
                            />
                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-base">Instruções do Personagem Opex</CardTitle>
                                    <CardDescription>Como todo Personagem Opex joga. A campanha, o personagem, o prompt base do dono e as memórias entram sozinhos.</CardDescription>
                                </CardHeader>
                                <CardContent>
                                    <Field id="maddox-opex-instructions" label="Instruções" error={errors.opexCharacterInstructions?.message}>
                                        <Textarea id="maddox-opex-instructions" rows={8} className="font-mono text-xs" {...form.register("opexCharacterInstructions")} />
                                        <div className="flex justify-end">
                                            <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => form.setValue("opexCharacterInstructions", DEFAULT_MADDOX_OPEX_CHARACTER_INSTRUCTIONS, { shouldDirty: true, shouldValidate: true })}>
                                                <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Restaurar padrão
                                            </Button>
                                        </div>
                                    </Field>
                                </CardContent>
                            </Card>
                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-base">NPCs Opex</CardTitle>
                                    <CardDescription>
                                        O Maddox (ou o dono da campanha) pode promover um NPC importante a NPC Opex: ele ganha um agente próprio, com o modelo e as instruções acima, que decide o que o NPC fala e faz em cena.
                                    </CardDescription>
                                </CardHeader>
                                <CardContent>
                                    <Field
                                        id="maddox-opex-npc-limit"
                                        label="Limite de NPCs Opex por campanha"
                                        error={errors.opexNpcLimit?.message}
                                    >
                                        <Controller
                                            control={form.control}
                                            name="opexNpcLimit"
                                            render={({ field }) => (
                                                <Input
                                                    id="maddox-opex-npc-limit"
                                                    type="number"
                                                    min={0}
                                                    max={MADDOX_OPEX_NPC_LIMIT_MAX}
                                                    step={1}
                                                    placeholder="Sem limite"
                                                    className="max-w-40"
                                                    value={field.value ?? ""}
                                                    onChange={(event) => field.onChange(event.target.value.trim() === "" ? null : Number(event.target.value))}
                                                />
                                            )}
                                        />
                                        <p className="text-xs text-white/60">Vazio = sem limite; 0 desliga a promoção. Baixar o limite não desfaz ninguém: só bloqueia novas promoções.</p>
                                    </Field>
                                </CardContent>
                            </Card>
                            {footer(go)}
                            <MaddoxOpexMemoriesCard />
                            <MaddoxOpexMemoriesCard copy={NPC_OPEX_MEMORIES_COPY} />
                        </>
                    )}
                    {section === "imagens" && (
                        <>
                            <MaddoxSceneImagesCard form={form} generator={imageGenerator.data} />
                            {footer(go)}
                        </>
                    )}
                    {section === "jev" && (
                        <>
                            <MaddoxJevCard form={form} jev={jevStatus} />
                            {footer(go)}
                        </>
                    )}
                    {section === "opencode" && (
                        <>
                            <MaddoxOpencodePolicyCard form={form} />
                            {footer(go)}
                            <MaddoxOpencodeMcpCard />
                            <MaddoxOpencodeSessionsCard />
                        </>
                    )}
                    <AgentMemoriesLink />
                </>
            )}
        </AgentSettingsTabs>
    )
}
