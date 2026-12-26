"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion, MotionConfig } from "framer-motion"
import { ArrowLeft, ArrowRight, Check, Copy, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { COPY_LIMITS, type CopyTargetKind, type CopyVersion } from "../../adventures/constants"
import { hasPicks, type CopyRequest, type CopySelection, type CopyTarget, type ExpectedParty } from "../../adventures/schema"
import { copyTree, emptySelection, selectionOf, withExtras } from "../../adventures/tree"
import { draftOf, readDraft, type FormatDraft, type FormatErrors } from "../../format/view"
import { useCopyActions, useCopyContent, useCopyPreview, useCopySources } from "../../hooks/useAdventures"
import { ContentStep } from "./ContentStep"
import { DependenciesStep } from "./DependenciesStep"
import { FinishStep } from "./FinishStep"
import { DEFAULT_PARTY } from "./PartyFields"
import { SourceStep } from "./SourceStep"

const STEPS = ["Origem e versão", "Conteúdo", "Dependências", "Confirmação"] as const
const TEXTS: Record<CopyTargetKind, { title: string; description: string; submit: string }> = {
    adventure: { title: "Salvar como aventura", description: "Guarda a preparação, sem o que o grupo viveu, para começar outras campanhas.", submit: "Salvar aventura" },
    campaign: { title: "Nova campanha a partir de uma aventura", description: "A campanha nasce com a preparação pronta e segue sozinha: mudar uma não muda a outra.", submit: "Criar campanha" },
    existing: { title: "Trazer de outra campanha ou aventura", description: "Leva capítulos, sessões, encontros e registros para esta campanha, sem mexer no que já está nela.", submit: "Trazer para cá" },
}
type Ref = { id: string; name: string }

export interface CopyWizardProps {
    kind: CopyTargetKind
    /** Origem já decidida; sem ela, o mestre escolhe. */
    source?: Ref
    /** Campanha que recebe, quando ela já existe. */
    target?: Ref
    close: () => void
    /** Formato e previsto já escolhidos em "Começar do zero". */
    start?: FormatDraft
    /** Voltar a "Começar do zero", em Nova campanha. */
    blank?: (draft: FormatDraft) => void
}

/** Levar a preparação de um lugar para outro (DND-146): origem, conteúdo, o que ele precisa e a confirmação. */
export function CopyWizard({ kind, source, target, start, close, blank }: CopyWizardProps) {
    const [step, setStep] = useState(0)
    const [sourceId, setSourceId] = useState(source?.id ?? null)
    const [version, setVersion] = useState<CopyVersion>("prepared")
    const [whole, setWhole] = useState(kind !== "existing")
    const [marked, mark] = useState<ReadonlySet<string>>(new Set())
    const [without, setWithout] = useState<ReadonlySet<string>>(new Set())
    const [extras, setExtras] = useState<ReadonlySet<string>>(new Set())
    const [current, setCurrent] = useState<ReadonlySet<string>>(new Set())
    const [name, setName] = useState(kind === "adventure" ? (source?.name ?? "") : "")
    const [party, setParty] = useState<ExpectedParty | null>(null)
    const [draft, setDraft] = useState(() => start ?? draftOf())
    /** Até o mestre dizer a duração, vale a da origem escolhida. */
    const [timed, setTimed] = useState(draft.minutes !== null)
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
    const requestFor = (to: CopyTarget): CopyRequest | null => (sourceId ? { sourceId, version, selection, target: to, current: [...current] } : null)
    // O nome e o grupo não mudam o que vai: a prévia não é refeita a cada letra.
    const previewTarget: CopyTarget = kind === "existing" ? { kind, campaignId: target!.id } : kind === "campaign" ? { kind, name: "Prévia", party: null } : { kind, name: "Prévia" }
    const preview = useCopyPreview(step >= 2 && picked ? requestFor(previewTarget) : null)
    const checked = preview.data && !preview.isPlaceholderData && !preview.isError ? preview.data : null

    // Outra origem ou versão tem outros itens.
    const restart = () => {
        mark(new Set())
        setWithout(new Set())
        setExtras(new Set())
        setCurrent(new Set())
    }
    const planned = readDraft({ ...draft, pending: false }).value?.defaults
    const chosenParty = party ?? { ...DEFAULT_PARTY, size: planned?.players ?? DEFAULT_PARTY.size, level: planned?.level ?? content.data?.level ?? DEFAULT_PARTY.level }
    const format = timed ? draft : { ...draft, minutes: content.data?.minutes ?? null }
    const changeFormat = (next: FormatDraft) => {
        if (next.minutes !== format.minutes) setTimed(true)
        setDraft(next)
        setFormatErrors(null)
    }
    const title = name.trim()
    const nameError = kind !== "existing" && title.length > COPY_LIMITS.name ? `Use até ${COPY_LIMITS.name} caracteres.` : undefined
    const ready = [Boolean(content.data && !content.isError && items.length), picked, Boolean(checked && !checked.issue), Boolean(checked && !checked.issue && (kind === "existing" || (title && !nameError)))][step]!

    const heading = useRef<HTMLHeadingElement>(null)
    const moved = useRef(false)
    useEffect(() => {
        if (moved.current) heading.current?.focus()
    }, [step])
    const go = (next: number) => {
        moved.current = true
        // A duração pela metade fica no campo que saiu da tela.
        setDraft({ ...draft, pending: false })
        setStep(next)
    }
    const submit = async () => {
        // O grupo previsto já diz jogadores e nível.
        const plan = readDraft({ ...format, players: String(chosenParty.size), level: String(chosenParty.level) })
        if (kind === "campaign" && plan.errors) return setFormatErrors(plan.errors)
        const request = requestFor(kind === "existing" ? { kind, campaignId: target!.id } : kind === "campaign" ? { kind, name: title, party: chosenParty, ...plan.value } : { kind, name: title })
        if (!request || !(await actions.start(request))) return
        toast.success("A cópia começou. Acompanhe o andamento aqui.")
        close()
    }
    const toggle = (set: ReadonlySet<string>, save: (next: ReadonlySet<string>) => void) => (id: string, on: boolean) => {
        const next = new Set(set)
        if (on) next.add(id)
        else next.delete(id)
        save(next)
    }
    const { title: heading1, description, submit: submitLabel } = TEXTS[kind]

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
                            if (step < STEPS.length - 1) go(step + 1)
                            else void submit()
                        }}
                    >
                        <GlassModalHeader>
                            <GlassModalTitle className="flex items-center gap-2">
                                <Copy className="size-5 shrink-0 text-primary" aria-hidden /> {heading1}
                            </GlassModalTitle>
                            <GlassModalDescription>{description}</GlassModalDescription>
                        </GlassModalHeader>

                        <ol aria-label="Passos" className="grid grid-cols-4 gap-2 text-xs">
                            {STEPS.map((label, i) => (
                                <li key={label} aria-current={i === step ? "step" : undefined} className={cn("space-y-1.5 border-t-2 pt-2 transition-colors", i < step ? "border-primary/60 text-white/80" : i === step ? "border-primary font-semibold text-white" : "border-white/10 text-white/45")}>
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
                                    {STEPS[step]}
                                </h3>
                                {step === 0 && (
                                    <SourceStep
                                        fixed={source}
                                        sources={sources}
                                        exclude={target?.id}
                                        sourceId={sourceId}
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
                                        blank={blank && (() => blank(draft))}
                                        format={blank && draft.format}
                                        onFormat={(value) => setDraft({ ...draft, format: value })}
                                    />
                                )}
                                {step === 1 && (
                                    <ContentStep
                                        tree={tree}
                                        items={items}
                                        whole={whole}
                                        onWhole={(next) => {
                                            setWhole(next)
                                            setWithout(new Set())
                                            setExtras(new Set())
                                        }}
                                        marked={marked}
                                        onMarked={mark}
                                        extras={extras}
                                        onExtra={toggle(extras, setExtras)}
                                    />
                                )}
                                {step === 2 && (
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
                                {step === 3 && <FinishStep kind={kind} preview={checked} source={content.data?.source.name ?? ""} target={target?.name} version={content.data?.version ?? version} name={name} onName={setName} nameError={nameError} party={chosenParty} onParty={setParty} format={format} onFormat={changeFormat} formatErrors={formatErrors} inherited={!timed && format.minutes !== null} />}
                            </motion.section>
                        </AnimatePresence>

                        {step >= 2 && (checked?.issue || preview.isError) && (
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
                                {step < STEPS.length - 1 ? (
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
