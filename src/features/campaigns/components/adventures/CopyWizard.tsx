"use client"

import { useCallback, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion, MotionConfig } from "framer-motion"
import { ArrowLeft, ArrowRight, Check, Copy, ListChecks, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { leafKeys } from "@/lib/check-tree"
import { cn } from "@/lib/utils"
import { COPY_LIMITS, type CopyTargetKind, type CopyVersion, type TextUse } from "../../adventures/constants"
import { hasPicks, type CopyRequest, type CopySelection, type CopyTarget, type ExpectedParty } from "../../adventures/schema"
import { decisionsOf, printsOf } from "../../adventures/labels"
import { copyTree, emptySelection, selectionOf, withExtras } from "../../adventures/tree"
import { CAMPAIGN_FORMAT_TEXTS, type CampaignFormat } from "../../format/constants"
import { applyChoice, choose, draftGroup, draftOf, keptFields, noChoice, readDraft, withParty, type FormatChoice, type FormatDraft, type FormatErrors, type FormatField } from "../../format/view"
import { useCopyActions, useCopyContent, useCopyFiles, useCopyPreview, useCopySources } from "../../hooks/useAdventures"
import { ContentStep } from "./ContentStep"
import { DependenciesStep } from "./DependenciesStep"
import { FinishStep } from "./FinishStep"
import { FilesCheck } from "./MissingFiles"
import { ReviewList } from "./ReviewList"
import { SourceStep } from "./SourceStep"

type Step = "source" | "content" | "check" | "finish"
interface StepInfo {
    id: Step
    label: string
}
const STEPS: readonly StepInfo[] = [
    { id: "source", label: "Origem e versão" },
    { id: "content", label: "Conteúdo" },
    { id: "check", label: "Dependências" },
    { id: "finish", label: "Confirmação" },
]
/** Jogar novamente (DND-179) leva tudo, e a escolha item por item fica à mão no segundo passo. */
const replaySteps = (format: CampaignFormat): readonly StepInfo[] => [
    { id: "source", label: "Versão" },
    { id: "check", label: "O que vai junto" },
    { id: "finish", label: CAMPAIGN_FORMAT_TEXTS[format].fresh },
]
/** O que nasce daqui, no formato que a mesa nova vai ter (DND-182). */
const newTexts = (format: CampaignFormat, replay: boolean) => {
    const { create, fresh, noun } = CAMPAIGN_FORMAT_TEXTS[format]
    return replay
        ? { title: "Jogar novamente com outro grupo", description: `Uma ${noun} nova, com a mesma preparação e sem a história do primeiro grupo.`, submit: create }
        : { title: `${fresh} a partir de uma aventura`, description: `A ${noun} nasce com a preparação pronta e segue sozinha: mudar uma não muda a outra.`, submit: create }
}
const TEXTS: Record<Exclude<CopyTargetKind, "campaign">, { title: string; description: string; submit: string }> = {
    adventure: { title: "Salvar como aventura", description: "Guarda a preparação, sem o que o grupo viveu, para começar outras campanhas.", submit: "Salvar aventura" },
    existing: { title: "Trazer de outra campanha ou aventura", description: "Leva capítulos, sessões, encontros e registros para esta campanha, sem mexer no que já está nela.", submit: "Trazer para cá" },
}
type Ref = { id: string; name: string; /** O da origem, para a janela já abrir com os textos certos. */ format?: CampaignFormat | null }

export interface CopyWizardProps {
    kind: CopyTargetKind
    /** Origem já decidida; sem ela, o mestre escolhe. */
    source?: Ref
    /** Campanha que recebe, quando ela já existe. */
    target?: Ref
    close: () => void
    /** Formato e previsto já escolhidos em "Começar do zero". */
    start?: FormatChoice
    /** Voltar a "Começar do zero", em Nova campanha. */
    blank?: (choice: FormatChoice) => void
    /** Jogar novamente com outro grupo, a partir de `source`. */
    replay?: boolean
}

/** Levar a preparação de um lugar para outro (DND-146): origem, conteúdo, o que ele precisa e a confirmação. */
export function CopyWizard({ kind, source, target, start, close, blank, replay = false }: CopyWizardProps) {
    const [step, setStep] = useState(0)
    const [sourceId, setSourceId] = useState(source?.id ?? null)
    const [version, setVersion] = useState<CopyVersion>("prepared")
    const [whole, setWhole] = useState(kind !== "existing")
    const [marked, mark] = useState<ReadonlySet<string>>(new Set())
    const [without, setWithout] = useState<ReadonlySet<string>>(new Set())
    const [extras, setExtras] = useState<ReadonlySet<string>>(new Set())
    const [current, setCurrent] = useState<ReadonlySet<string>>(new Set())
    const [name, setName] = useState(kind === "adventure" || replay ? (source?.name.slice(0, COPY_LIMITS.name) ?? "") : "")
    /** Nulo: cada encontro fica com a dele. Ausente: o mestre ainda não mexeu. */
    const [chosen, setDifficulty] = useState<ExpectedParty["difficulty"] | null>()
    /** O que o mestre escolheu. Cada campo em que ele não mexeu segue a origem, mesmo que ela mude. */
    const [choice, setChoice] = useState<FormatChoice>(() => start ?? noChoice())
    const [picking, pick] = useState(false)
    const [uses, setUses] = useState<ReadonlyMap<string, TextUse>>(new Map())
    /** O que estava na tela quando o mestre confirmou: se mudar, ele confere de novo. */
    const [reviewed, setReviewed] = useState<string | null>(null)
    const [accepted, setAccepted] = useState<string | null>(null)
    const [formatErrors, setFormatErrors] = useState<FormatErrors | null>(null)
    const actions = useCopyActions()

    const sources = useCopySources(!source)
    const content = useCopyContent(sourceId, version)
    const items = useMemo(() => content.data?.items ?? [], [content.data])
    const tree = useMemo(() => copyTree(items), [items])
    const selection = useMemo<CopySelection>(
        () => ({ ...withExtras(whole ? { ...emptySelection(), all: true } : selectionOf(tree, items, marked), items, extras), without: [...without] }),
        [whole, tree, items, marked, extras, without],
    )
    const picked = items.length > 0 && hasPicks(whole ? selection : selectionOf(tree, items, marked))
    const requestFor = (to: CopyTarget): CopyRequest | null => (sourceId ? { sourceId, version, selection, target: to, current: [...current], ...(replay ? { replay } : {}) } : null)
    // O nome e o grupo não mudam o que vai: a prévia não é refeita a cada letra.
    const previewTarget: CopyTarget = kind === "existing" ? { kind, campaignId: target!.id } : kind === "campaign" ? { kind, name: "Prévia", party: null } : { kind, name: "Prévia" }
    const origin = content.data
    const picks = choice.touched.includes("format")
    /** Nulo: nem o mestre nem a origem disseram. Até ela carregar, vale o que quem abriu a janela já sabia. */
    const known = picks ? choice.draft.format : ((origin ? origin.format : sourceId === source?.id ? source?.format : sources.data?.find((row) => row.id === sourceId)?.format) ?? null)
    const named = known ?? "campaign"
    const steps = replay ? replaySteps(named) : STEPS
    const at = steps[step]!.id
    const checking = (at === "check" || at === "finish") && picked ? requestFor(previewTarget) : null
    const preview = useCopyPreview(checking)
    const checked = checking && preview.data && !preview.isPlaceholderData && !preview.isError ? preview.data : null
    const files = useCopyFiles(replay ? checking : null)
    const texts = replay ? (checked?.texts ?? []) : []
    const textsKey = printsOf(texts)
    const lacking = files.data?.missing ?? []
    const lackingKey = JSON.stringify(lacking)
    const withoutFiles = lacking.length > 0 && accepted === lackingKey
    /** Conferidos agora, com o aceite do que falta. Sem resposta do armazenamento também vale: a cópia para se algum faltar. */
    const filesSettled = !replay || (!files.isFetching && (files.isSuccess || files.isError) && (!lacking.length || withoutFiles))

    // Outra origem ou versão tem outros itens.
    const restart = () => {
        mark(new Set())
        setWithout(new Set())
        setExtras(new Set())
        setCurrent(new Set())
        setUses(new Map())
        setReviewed(null)
        setAccepted(null)
        pick(false)
        setWhole(kind !== "existing")
    }
    /** O grupo esperado vale no lugar do previsto, como na origem. */
    const planned = origin && withParty(origin.defaults, origin.expected)
    const base = draftOf(origin && planned && { format: origin.format ?? undefined, defaults: { ...planned, minutes: origin.minutes } })
    const format = applyChoice(base, choice)
    const kept = origin ? keptFields(base, choice.touched).filter((key) => key !== "format" || origin.format) : []
    const inherited = !kept.length ? null : kept.length === 1 && kept[0] === "minutes" ? "minutes" : choice.touched.length ? "rest" : "all"
    /** Uma aventura antiga não diz se era campanha ou one-shot. */
    const askFormat = kind === "campaign" && !!origin && !known
    const difficulty = chosen === undefined ? (replay ? (origin?.expected?.difficulty ?? null) : null) : chosen
    const changeFormat = (next: FormatDraft, fields: readonly FormatField[]) => {
        setChoice(choose(choice, next, fields))
        setFormatErrors(null)
    }
    const title = name.trim()
    const nameError = kind !== "existing" && title.length > COPY_LIMITS.name ? `Use até ${COPY_LIMITS.name} caracteres.` : undefined
    const sound = Boolean(checked && !checked.issue)
    const ready = {
        source: Boolean(content.data && !content.isError && items.length),
        content: picked,
        check: sound && (!texts.length || reviewed === textsKey) && filesSettled,
        finish: sound && filesSettled && !askFormat && (!texts.length || reviewed === textsKey) && (kind === "existing" || Boolean(title && !nameError)),
    }[at]

    const moved = useRef(false)
    // O título só entra na tela depois que o passo anterior sai dela: o foco vai para ele nessa hora.
    const heading = useCallback((title: HTMLHeadingElement | null) => {
        if (moved.current) title?.focus()
    }, [])
    const go = (next: number) => {
        moved.current = true
        // A duração pela metade fica no campo que saiu da tela.
        setChoice({ ...choice, draft: { ...choice.draft, pending: false } })
        setStep(next)
    }
    const submit = async () => {
        const plan = readDraft(format)
        if (kind === "campaign" && plan.errors) return setFormatErrors(plan.errors)
        // O grupo previsto só é gravado completo; jogadores e nível sozinhos ficam no previsto da campanha.
        const { players, level } = draftGroup(format)
        const party = players !== null && level !== null && difficulty ? { size: players, level, difficulty } : null
        const request = requestFor(kind === "existing" ? { kind, campaignId: target!.id } : kind === "campaign" ? { kind, name: title, party, ...plan.value } : { kind, name: title })
        if (!request || !(await actions.start(replay ? { ...request, review: decisionsOf(texts, uses), ...(withoutFiles ? { accepted: lacking.map((file) => file.id) } : {}) } : request))) return
        const { noun } = CAMPAIGN_FORMAT_TEXTS[format.format]
        toast.success(replay ? `A ${noun} nova está sendo criada. Acompanhe em Campanhas.` : kind === "campaign" ? `A ${noun} está sendo criada. Acompanhe o andamento aqui.` : "A cópia começou. Acompanhe o andamento aqui.")
        close()
    }
    const toggle = (set: ReadonlySet<string>, save: (next: ReadonlySet<string>) => void) => (id: string, on: boolean) => {
        const next = new Set(set)
        if (on) next.add(id)
        else next.delete(id)
        save(next)
    }
    const { title: heading1, description, submit: submitLabel } = kind === "campaign" ? newTexts(named, replay) : TEXTS[kind]
    const changeWhole = (next: boolean) => {
        setWhole(next)
        setWithout(new Set())
        setExtras(new Set())
    }
    const filesCheck = <FilesCheck query={files} accepted={withoutFiles} onAccept={(on) => setAccepted(on ? lackingKey : null)} />
    const contentStep = <ContentStep tree={tree} items={items} whole={whole} onWhole={changeWhole} marked={marked} onMarked={mark} extras={extras} onExtra={toggle(extras, setExtras)} />

    return (
        <MotionConfig reducedMotion="user">
            <GlassModal open onOpenChange={(open) => !open && !actions.busy && close()}>
                <GlassModalContent size="full">
                    <form
                        noValidate
                        className="space-y-5"
                        onSubmit={(event) => {
                            event.preventDefault()
                            if (!ready || actions.busy) return
                            if (step < steps.length - 1) go(step + 1)
                            else void submit()
                        }}
                    >
                        <GlassModalHeader>
                            <GlassModalTitle className="flex items-center gap-2">
                                <Copy className="size-5 shrink-0 text-primary" aria-hidden /> {heading1}
                            </GlassModalTitle>
                            <GlassModalDescription>{description}</GlassModalDescription>
                        </GlassModalHeader>

                        <ol aria-label="Passos" className={cn("grid gap-2 text-xs", replay ? "grid-cols-3" : "grid-cols-4")}>
                            {steps.map(({ id, label }, i) => (
                                <li key={id} aria-current={i === step ? "step" : undefined} className={cn("space-y-1.5 border-t-2 pt-2 transition-colors", i < step ? "border-primary/60 text-white/80" : i === step ? "border-primary font-semibold text-white" : "border-white/10 text-white/45")}>
                                    <span className="flex items-center gap-1">
                                        {i < step ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : <span className="tabular-nums">{i + 1}.</span>}
                                        <span className="hidden sm:inline">{label}</span>
                                    </span>
                                </li>
                            ))}
                        </ol>

                        <AnimatePresence mode="wait" initial={false}>
                            <motion.section key={step} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} aria-labelledby="copy-step" className="min-h-64 space-y-4">
                                <h3 id="copy-step" ref={heading} tabIndex={-1} className="text-base font-semibold text-white outline-none">
                                    {steps[step]!.label}
                                </h3>
                                {at === "source" && (
                                    <SourceStep
                                        fixed={source}
                                        sources={sources}
                                        exclude={target?.id}
                                        sourceId={sourceId}
                                        replay={replay}
                                        onSource={(id) => {
                                            setSourceId(id)
                                            setVersion("prepared")
                                            restart()
                                        }}
                                        version={version}
                                        onVersion={(next) => {
                                            setVersion(next)
                                            restart()
                                        }}
                                        content={content}
                                        blank={blank && (() => blank(choice))}
                                        format={blank && known}
                                        chosen={picks}
                                        onFormat={(value) => changeFormat({ ...format, format: value }, ["format"])}
                                    />
                                )}
                                {at === "content" && contentStep}
                                {at === "check" && replay && (
                                    <>
                                        {picking ? (
                                            contentStep
                                        ) : (
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                onClick={() => {
                                                    pick(true)
                                                    // Já com tudo marcado: aqui se tira o que não serve, em vez de remontar a aventura.
                                                    mark(new Set(tree.flatMap(leafKeys).filter((id) => !items.find((item) => item.id === id)?.born)))
                                                    changeWhole(false)
                                                }}
                                            >
                                                <ListChecks aria-hidden /> Escolher item por item
                                            </Button>
                                        )}
                                        {picked ? filesCheck : <p className="text-sm text-amber-200">Escolha ao menos um item.</p>}
                                        {texts.length > 0 && (
                                            <ReviewList
                                                texts={texts}
                                                more={checked?.moreTexts ?? 0}
                                                uses={uses}
                                                onUse={(keys, use) => setUses(new Map([...uses, ...keys.map((key) => [key, use] as const)]))}
                                                reviewed={reviewed === textsKey}
                                                onReviewed={(on) => setReviewed(on ? textsKey : null)}
                                            />
                                        )}
                                    </>
                                )}
                                {at === "check" && picked && (
                                    <DependenciesStep
                                        preview={preview}
                                        items={items}
                                        without={without}
                                        onWithout={toggle(without, setWithout)}
                                        extras={extras}
                                        onExtra={toggle(extras, setExtras)}
                                        current={current}
                                        onCurrent={toggle(current, setCurrent)}
                                    />
                                )}
                                {at === "finish" && !filesSettled && filesCheck}
                                {at === "finish" && <FinishStep kind={kind} preview={checked} source={content.data?.source.name ?? ""} target={target?.name} version={content.data?.version ?? version} name={name} onName={setName} nameError={nameError} difficulty={difficulty} onDifficulty={setDifficulty} format={format} onFormat={changeFormat} formatErrors={formatErrors} inherited={inherited} named={named} base={planned?.level ?? null} askFormat={askFormat} />}
                            </motion.section>
                        </AnimatePresence>

                        {checking && (checked?.issue || preview.isError) && (
                            <p role="alert" className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                                {checked?.issue ?? apiErrorMessage(preview.error, "Não foi possível conferir a cópia. Tente de novo.")}
                            </p>
                        )}
                        <div className="flex flex-wrap justify-end gap-2">
                            {step > 0 && (
                                <Button type="button" variant="ghost" className="mr-auto" disabled={actions.busy} onClick={() => go(step - 1)}>
                                    <ArrowLeft aria-hidden /> Voltar
                                </Button>
                            )}
                            <Button type="button" variant="outline" disabled={actions.busy} onClick={close}>
                                Cancelar
                            </Button>
                            <Button type="submit" disabled={!ready || actions.busy}>
                                {actions.busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
                                {step < steps.length - 1 ? (
                                    <>
                                        Continuar <ArrowRight aria-hidden />
                                    </>
                                ) : (
                                    submitLabel
                                )}
                            </Button>
                        </div>
                    </form>
                </GlassModalContent>
            </GlassModal>
        </MotionConfig>
    )
}
