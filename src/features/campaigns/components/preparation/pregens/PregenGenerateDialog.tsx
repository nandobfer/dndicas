"use client"

import { useId, useRef, useState } from "react"
import { Loader2, Sparkles } from "lucide-react"
import { randomId } from "@/lib/random-id"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Textarea } from "@/components/ui/opex/textarea"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { usePregenEstimate, type PregenDraftsState } from "../../../hooks/usePregenDrafts"
import { PREGEN_LIMITS as L } from "../../../pregens/constants"
import type { PregenDraftsDto } from "../../../pregens/dto"
import type { Campaign } from "../../../types"
import { DEFAULT_PARTY, NumberField } from "../../adventures/PartyFields"
import { CheckboxField } from "../../CheckboxField"
import { costText, plural } from "../materials/materials-ui"

/** O pedido do mestre, com o que a IA vai usar e quanto custa antes de qualquer gasto. */
export function PregenGenerateDialog({ campaign, dto: { ai, images, defaults }, generate, busy, onClose }: { campaign: Campaign; dto: PregenDraftsDto; generate: PregenDraftsState["generate"]; busy: boolean; onClose: () => void }) {
    const id = useId()
    const [count, setCount] = useState(defaults.count ?? DEFAULT_PARTY.size)
    const [level, setLevel] = useState(defaults.level ?? DEFAULT_PARTY.level)
    const [idea, setIdea] = useState("")
    const [ideas, setIdeas] = useState<string[]>([])
    const [wanted, setPortraits] = useState(true)
    const portraits = wanted && images
    const estimate = usePregenEstimate(campaign, { count, portraits })
    const { data } = estimate
    // Repetir o mesmo pedido depois de uma falha de rede não cria outro grupo; mudar o pedido, sim.
    const request = useRef({ operation: "", body: "" })
    const start = async () => {
        const input = { count, level, idea, ideas: Array.from({ length: count }, (_, i) => ideas[i] ?? ""), portraits }
        const body = JSON.stringify(input)
        if (request.current.body !== body) request.current = { operation: randomId(), body }
        if (await generate({ operation: request.current.operation, ...input })) onClose()
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !busy && onClose()}>
            <GlassModalContent size="lg" data-testid="pregen-generate">
                <GlassModalHeader>
                    <GlassModalTitle>Criar personagens com IA</GlassModalTitle>
                    <GlassModalDescription>A IA usa a aventura preparada e só escolhe opções do catálogo. Nada chega aos jogadores antes de você aprovar.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-4">
                    {!ai.available && (
                        <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
                            {ai.reason}
                        </p>
                    )}
                    <div className="grid gap-3 sm:grid-cols-2">
                        <NumberField label="Quantos personagens" max={L.count} value={count} onChange={setCount} />
                        <NumberField label="Nível" max={L.level} value={level} onChange={setLevel} />
                    </div>
                    <Field id={`${id}-idea`} label="Ideia para o grupo (opcional)">
                        <Textarea id={`${id}-idea`} rows={3} maxLength={L.idea} placeholder="Ex.: marinheiros que se conhecem há anos, um deles com magia." value={idea} onChange={(event) => setIdea(event.target.value)} />
                    </Field>
                    <details className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                        <summary className="cursor-pointer text-sm font-medium text-white">Pedir algo para cada personagem</summary>
                        <div className="mt-3 space-y-3">
                            {Array.from({ length: count }, (_, i) => (
                                <Field key={i} id={`${id}-${i}`} label={`Personagem ${i + 1}`}>
                                    <Textarea
                                        id={`${id}-${i}`}
                                        rows={2}
                                        maxLength={L.memberIdea}
                                        placeholder="Vazio: a IA decide."
                                        value={ideas[i] ?? ""}
                                        onChange={(event) => setIdeas(Array.from({ length: Math.max(ideas.length, i + 1) }, (_, at) => (at === i ? event.target.value : (ideas[at] ?? ""))))}
                                    />
                                </Field>
                            ))}
                        </div>
                    </details>
                    <p className="text-xs text-white/60">O que você pedir aqui pode aparecer nos textos que todos os jogadores leem. Não escreva segredos: a IA já lê a aventura para criar a parte privada.</p>
                    <CheckboxField checked={portraits} disabled={!images} onChange={setPortraits}>
                        Gerar os retratos
                    </CheckboxField>
                    {!images && <p className="text-xs text-white/60">A geração de imagens não está disponível agora. Você pode enviar um retrato ou gerar depois.</p>}
                    <div role="status" className="space-y-1 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white/80">
                        {estimate.isFetching ? (
                            <p>
                                <Loader2 className="mr-1 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Calculando o custo…
                            </p>
                        ) : !data ? (
                            <p>Não foi possível estimar o custo agora.</p>
                        ) : (
                            <>
                                <p>
                                    {plural(data.characters, ["personagem", "personagens"])}
                                    {data.images > 0 && ` e ${plural(data.images, ["retrato", "retratos"])}`}.{" "}
                                    {data.usd === null ? "Não há como estimar o custo com o modelo escolhido." : `Custo estimado dos textos: ${costText(data.usd)}. Fichas que precisem de correção custam mais.`}
                                    {data.images > 0 && " Cada retrato pode ser cobrado pelo provedor."}
                                </p>
                                <p className="text-white/60">{data.uses.length ? `A IA vai usar: ${data.uses.join(", ")}.` : "A aventura ainda não tem conteúdo preparado: a IA parte só da sua ideia."}</p>
                            </>
                        )}
                    </div>
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" disabled={busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={busy || !ai.available || estimate.isFetching} onClick={() => void start()}>
                        {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />} Criar {plural(count, ["personagem", "personagens"])}
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}
