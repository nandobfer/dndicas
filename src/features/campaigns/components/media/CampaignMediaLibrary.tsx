import { Activity, useId, useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import {
    ArrowDownUp,
    ChevronLeft,
    ChevronRight,
    FileText,
    History,
    Images,
    Library as LibraryIcon,
    Loader2,
    Maximize2,
    Pencil,
    SearchX,
    Share2,
    Sparkles,
    Trash2,
    Upload,
    X,
} from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalTitle } from "@/components/ui/glass-modal"
import { GlassSelector } from "@/components/ui/glass-selector"
import { SearchInput } from "@/components/ui/search-input"
import { Checkbox } from "@/core/ui/checkbox"
import { cn } from "@/core/utils"
import { MemberPortraitAvatar } from "@/features/campaign-shared/components/portrait"
import type { Campaign } from "../../types"
import type { Availability, Job, Material, Selection } from "../../media/schema"
import { base, readMedia, useMedia, writeMedia, useMediaEvent } from "../../hooks/useCampaignMedia"
import type { useCampaignPresence } from "../../hooks/useCampaignRealtime"
import { initialFrame } from "../../tokens/schema"
import { TokenFramingEditor } from "../tokens/TokenFramingEditor"
import { ImageGenerationDialog, generationText } from "./ImageGenerationDialog"
import type { Destination } from "./ImageSourcePicker"
import { ImageExposure } from "../preparation/scene-prep/ImageExposure"
import { MediaShareDialog } from "./MediaShareDialog"
import { MediaViewer } from "./MediaViewer"
import { usePreparation } from "../../hooks/usePreparation"
import { pendingImageRequest } from "../../hooks/useCampaignImageGeneration"
import type { Card } from "../preparation/CampaignCharacters"
import { PreparationState, preparationStatus, type PreparationMessage } from "../preparation/PreparationState"
import { PreparationThumbnail } from "../preparation/PreparationThumbnail"
import { JobsSkeleton, LIBRARY_GRID, LibraryGridSkeleton, PreparationLoading } from "../preparation/PreparationSkeletons"
type Props = {
    campaign: Campaign
    destination?: Destination
    close?: () => void
    place?: Destination["token"]
    presence?: ReturnType<typeof useCampaignPresence>
    /** `false` quando a aba da Preparação está oculta: pausa as leituras periódicas. */
    visible?: boolean
}
function Options({ value, options, set, label }: { value: string; options: Record<string, string>; set: (v: string) => void; label?: string }) {
    return (
        <div role="group" aria-label={label} className="max-w-full">
            <GlassSelector
                layoutId={useId()}
                className="max-w-full flex-wrap gap-1 [&>button]:px-2 [&>button]:text-xs"
                allowDeselect={false}
                value={value}
                options={Object.entries(options).map(([value, label]) => ({ value, label, activeColor: "bg-primary" }))}
                onChange={(v) => {
                    if (v && !Array.isArray(v)) set(v)
                }}
            />
        </div>
    )
}
function Characters({ campaign, choose }: { campaign: Campaign; choose: (to: Destination) => void }) {
    const { rows, save } = usePreparation<Card>(campaign, "characters")
    return (
        <div className="flex flex-wrap items-center gap-2">
            {rows.map((c) => (
                <Button
                    key={c._id}
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                        choose({
                            kind: "characters",
                            target: c._id,
                            current: c.photo,
                            description: [c.name, c.race, c.class].filter(Boolean).join(", "),
                            apply: (body) => save({ suffix: `/${c._id}/portrait`, body, revision: c.revision }),
                        })
                    }
                >
                    <Sparkles />
                    Retrato · {c.name}
                </Button>
            ))}
            {!rows.length && <p className="text-xs text-white/60">Vincule um personagem para criar seu retrato.</p>}
        </div>
    )
}
function DialogError({ message }: { message: string }) {
    return message ? (
        <p role="alert" className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
            {message}
        </p>
    ) : null
}
function Rename({
    item,
    save,
    close,
    busy,
    error,
}: {
    item: Material
    save: (name: string) => void
    close: () => void
    busy: boolean
    error: string
}) {
    const [name, setName] = useState(item.name)
    const value = name.trim()
    return (
        <GlassModal
            open
            onOpenChange={(open) => {
                if (!open && !busy) close()
            }}
        >
            <GlassModalContent size="sm" className="space-y-4">
                <GlassModalTitle>Renomear material</GlassModalTitle>
                <GlassModalDescription>O novo nome aparece na biblioteca e nas apresentações.</GlassModalDescription>
                <form
                    className="space-y-4"
                    onSubmit={(e) => {
                        e.preventDefault()
                        if (value && value !== item.name) save(value)
                    }}
                >
                    <label className="block space-y-1.5 text-sm">
                        <span>Nome do material</span>
                        <Input autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
                    </label>
                    <DialogError message={error} />
                    <div className="flex justify-end gap-2">
                        <Button type="button" variant="ghost" disabled={busy} onClick={close}>
                            Voltar
                        </Button>
                        <Button type="submit" disabled={busy || !value || value === item.name}>
                            {busy && <Loader2 className="animate-spin" />}
                            Salvar nome
                        </Button>
                    </div>
                </form>
            </GlassModalContent>
        </GlassModal>
    )
}
export default function CampaignMediaLibrary({ campaign, destination, close, place, presence, visible = true }: Props) {
    const owner = campaign.me.role === "owner",
        active = campaign.status === "active",
        root = base(campaign)
    // A Biblioteca também é montada fora da Preparação (MediaWindow da mesa), sem o MotionConfig dela: com movimento
    // reduzido, os cards só esmaecem, sem deslocamento, escala ou animação de posição.
    const reduceMotion = useReducedMotion() ?? false
    const [to, dest] = useState(destination),
        [section, tab] = useState(destination ? "all" : owner ? "preparation" : "portraits"),
        [q, search] = useState(""),
        [searchKey, resetSearch] = useState(0),
        [kind, filter] = useState("all"),
        [origin, source] = useState("all"),
        [sort, order] = useState("desc"),
        [page, go] = useState(1)
    const [initialRequest] = useState(() => destination && pendingImageRequest(campaign, destination))
    const [selected, select] = useState<Material>(),
        [viewer, view] = useState<Material>(),
        [grant, share] = useState<Material>(),
        [error, fail] = useState(""),
        [busy, wait] = useState(false),
        [generating, generate] = useState(!!initialRequest),
        [refs, change] = useState<string[]>(initialRequest?.references ?? []),
        [renaming, rename] = useState<Material>(),
        [removing, remove] = useState<Material>()
    const shared = section === "shared",
        jobs = section === "jobs",
        portrait = to && to.kind !== "token"
    const portraitUpload = !!portrait || section === "portraits" || !owner
    const params = new URLSearchParams({ section: shared ? "all" : section, q, kind: to ? "image" : kind, origin, sort, page: String(page) })
    const list = useMedia<{ items: Material[]; more: boolean }>(campaign, jobs ? null : (shared ? "/shares" : "") + "?" + params, 30000, {
        active: visible,
        // Dados anteriores só servem para busca, filtro e página da mesma seção e do mesmo modo de seleção.
        keep: `${section}:${to ? to.kind : ""}`,
    })
    const attempts = useMedia<Job[]>(campaign, jobs ? "/generations" : null, 4000, { active: visible })
    const canReference = useMedia<Availability>(campaign, generating ? "/generator" : null).data?.references
    useMediaEvent(campaign, (e) => {
        if (e.revoked) {
            select(undefined)
            share(undefined)
        }
    })
    function reset() {
        select(undefined)
        share(undefined)
        fail("")
        go(1)
    }
    function cancel() {
        reset()
        if (destination) close?.()
        else {
            generate(false)
            change([])
            dest(undefined)
            tab(owner ? "preparation" : "portraits")
        }
    }
    async function act(run: () => Promise<void>) {
        wait(true)
        fail("")
        try {
            await run()
            list.reload()
        } catch (e) {
            fail(e instanceof Error ? e.message : "Falha ao salvar. Tente novamente.")
        } finally {
            wait(false)
        }
    }
    const file = (m: Material) => `${root}/${m.id}/file`
    function pick(id: string) {
        void act(async () => {
            const item = await readMedia<Material>(`${root}/${id}`)
            select(item)
            if (jobs) tab(to ? "all" : item.portrait ? "portraits" : "preparation")
        })
    }
    async function token(m: Material, frame: Selection["framing"]) {
        const { id } = await writeMedia<{ id: string }>(root + "/" + m.id + "/token-asset")
        ;(to?.token ?? place)?.(id, m.name, file(m), frame)
        cancel()
    }
    function apply(frame: Selection["framing"]) {
        if (selected && to?.apply)
            void act(async () => {
                await to.apply!({ assetId: selected.id, framing: frame })
                cancel()
            })
    }
    function start(d: Destination) {
        change(pendingImageRequest(campaign, d)?.references ?? [])
        dest(d)
        tab("all")
        go(1)
        generate(true)
        if (selected && !selected.mime.startsWith("image/")) select(undefined)
    }
    function clearFilters() {
        search("")
        resetSearch((k) => k + 1)
        filter("all")
        source("all")
        go(1)
    }
    const items = list.data?.items ?? []
    const filtered = !!q || (!to && kind !== "all") || origin !== "all" || page > 1
    const status = preparationStatus({ loading: !list.data && !list.error, error: !!list.error, count: items.length, filtered })
    const canUpload = active && !shared && !jobs
    const empty: PreparationMessage = shared
        ? {
              icon: Share2,
              title: owner ? "Nenhum material apresentado." : "Nada compartilhado com você ainda.",
              description: owner
                  ? "Os materiais que você apresentar aos jogadores aparecem aqui."
                  : "Quando o mestre apresentar um material, ele aparece aqui.",
          }
        : section === "portraits" || portraitUpload
          ? {
                icon: Images,
                title: "Nenhum retrato ainda.",
                description: canUpload ? "Envie uma imagem ou gere um retrato com IA." : undefined,
            }
          : {
                icon: LibraryIcon,
                title: "Biblioteca vazia.",
                description: canUpload ? "Envie imagens e documentos para preparar a aventura, ou gere imagens com IA." : undefined,
            }
    return (
        <div className="@container h-full space-y-3 overflow-auto p-1 text-sm sm:p-3">
            {!to && (
                <Options
                    label="Seção da biblioteca"
                    value={section}
                    options={{
                        ...(owner ? { preparation: "Preparação" } : {}),
                        portraits: "Meus retratos",
                        shared: "Compartilhados",
                        jobs: "Gerações",
                    }}
                    set={(v) => {
                        reset()
                        tab(v)
                    }}
                />
            )}
            <fieldset disabled={busy} className="min-w-0 space-y-3">
                {canUpload && (
                    <>
                        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                            <label className={cn(buttonVariants(), "cursor-pointer focus-within:ring-2 focus-within:ring-primary")}>
                                <Upload />
                                {to || portraitUpload ? "Enviar imagem" : "Enviar arquivo"}
                                <input
                                    className="sr-only"
                                    type="file"
                                    accept={
                                        "image/png,image/jpeg,image/webp" +
                                        (portraitUpload ? "" : ",image/gif") +
                                        (to || portraitUpload ? "" : ",application/pdf,text/plain")
                                    }
                                    onChange={(e) => {
                                        const f = e.target.files?.[0]
                                        e.target.value = ""
                                        if (f)
                                            void act(async () => {
                                                const result = await writeMedia<{ id: string }>(
                                                    root +
                                                        "?" +
                                                        new URLSearchParams({
                                                            name: f.name.slice(0, 120),
                                                            portrait: portraitUpload ? "1" : "0",
                                                        }),
                                                    f,
                                                )
                                                share(undefined)
                                                select(await readMedia<Material>(root + "/" + result.id))
                                                go(1)
                                            })
                                    }}
                                />
                            </label>
                            {(to || (owner && section !== "portraits")) && (
                                <Button
                                    variant="outline"
                                    onClick={() => (to ? generate(!generating) : start({ kind: "token", description: "", token: place }))}
                                >
                                    <Sparkles />
                                    {generating ? "Ocultar gerador" : "Gerar com IA"}
                                </Button>
                            )}
                            {to && (
                                <div className="ml-auto flex flex-wrap gap-2">
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            generate(false)
                                            select(undefined)
                                        }}
                                    >
                                        <Images />
                                        Escolher da biblioteca
                                    </Button>
                                    <Button variant="ghost" onClick={cancel}>
                                        Cancelar
                                    </Button>
                                </div>
                            )}
                        </div>
                        {!to && section === "portraits" && <Characters campaign={campaign} choose={start} />}
                        {to && (
                            <Activity mode={generating ? "visible" : "hidden"}>
                                <ImageGenerationDialog campaign={campaign} to={to} refs={refs} change={change} done={pick} />
                            </Activity>
                        )}
                    </>
                )}
                <AnimatePresence initial={false}>
                    {selected && (
                        <motion.section
                            key={selected.id}
                            aria-label={`Prévia de ${selected.name}`}
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            transition={{ duration: 0.18, ease: "easeOut" }}
                            className="grid gap-4 rounded-2xl border border-primary/30 bg-white/[0.04] p-4 backdrop-blur-md @lg:grid-cols-2"
                        >
                            <div className="min-w-0 space-y-3">
                                <div className="flex items-start gap-2">
                                    <strong className="mr-auto line-clamp-2 break-words text-base" title={selected.name}>
                                        {selected.name}
                                    </strong>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => {
                                            select(undefined)
                                            share(undefined)
                                        }}
                                    >
                                        <X />
                                        Fechar prévia
                                    </Button>
                                </div>
                                {selected.mime.startsWith("image/") ? (
                                    <div className="flex flex-wrap gap-4 text-xs text-white/70">
                                        {to?.current && (
                                            <div className="grid justify-items-center gap-1">
                                                Atual
                                                <MemberPortraitAvatar name="Atual" imageUrl={to.current} className="size-24" />
                                            </div>
                                        )}
                                        <div className="grid justify-items-center gap-1">
                                            {to ? "Nova imagem" : "Prévia"}
                                            <MemberPortraitAvatar name={selected.name} imageUrl={file(selected)} className="size-24" />
                                        </div>
                                    </div>
                                ) : (
                                    <span className="inline-flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-2 text-xs">
                                        <FileText className="size-4" aria-hidden />
                                        {selected.mime === "application/pdf" ? "Documento PDF" : "Documento de texto"}
                                    </span>
                                )}
                                {!destination && (
                                    <Button variant="ghost" size="sm" onClick={() => view(selected)}>
                                        <Maximize2 />
                                        Ampliar
                                    </Button>
                                )}
                                {!destination && owner && !shared && selected.mime.startsWith("image/") && (
                                    <ImageExposure
                                        key={selected.id}
                                        campaignId={campaign.id}
                                        item={selected}
                                        disabled={!active}
                                        onSaved={(exposure) => {
                                            select({ ...selected, exposure })
                                            list.reload()
                                        }}
                                    />
                                )}
                            </div>
                            {active && (
                                <div className="flex flex-wrap content-start items-center gap-2">
                                    {portrait && selected.size <= 5242880 && selected.mime !== "image/gif" ? (
                                        <TokenFramingEditor
                                            key={selected.id}
                                            item={{
                                                image: file(selected),
                                                name: selected.name,
                                                rotation: 0,
                                                color: campaign.me.primaryColor,
                                                flipX: false,
                                                circle: true,
                                                size: { width: 1, height: 1 },
                                                framing: initialFrame,
                                            }}
                                            save={apply}
                                            label="Usar esta imagem"
                                        />
                                    ) : portrait ? (
                                        <p className="text-xs text-amber-200">Use PNG, JPEG ou WebP de até 5 MiB.</p>
                                    ) : null}
                                    {!shared && !portrait && (to?.token || place) && selected.mime.startsWith("image/") && (
                                        <TokenFramingEditor
                                            key={selected.id}
                                            item={{
                                                rotation: 0,
                                                color: campaign.me.primaryColor,
                                                flipX: false,
                                                circle: false,
                                                size: { width: 1, height: selected.ratio ?? 1 },
                                                framing: initialFrame,
                                                ...to?.replacement,
                                                image: file(selected),
                                                name: selected.name,
                                            }}
                                            save={(frame) => act(() => token(selected, frame))}
                                            label={to?.replacement ? "Usar esta imagem" : "Posicionar na mesa"}
                                        />
                                    )}
                                    {!to && owner && (
                                        <Button
                                            onClick={() =>
                                                act(async () =>
                                                    share(
                                                        selected.shareId
                                                            ? await readMedia<Material>(root + "/shares/" + selected.shareId)
                                                            : selected,
                                                    ),
                                                )
                                            }
                                        >
                                            <Share2 />
                                            {selected.shareId ? "Gerenciar acesso" : "Apresentar"}
                                        </Button>
                                    )}
                                    {!shared && !to && (
                                        <>
                                            <Button variant="secondary" onClick={() => {
                                                fail("")
                                                rename(selected)
                                            }}>
                                                <Pencil />
                                                Renomear
                                            </Button>
                                            <Button variant="destructive" onClick={() => {
                                                fail("")
                                                remove(selected)
                                            }}>
                                                <Trash2 />
                                                Excluir
                                            </Button>
                                        </>
                                    )}
                                </div>
                            )}
                        </motion.section>
                    )}
                </AnimatePresence>
                {grant && (
                    <MediaShareDialog
                        key={grant.id}
                        campaign={campaign}
                        presence={presence}
                        item={grant}
                        close={() => share(undefined)}
                        changed={() => {
                            reset()
                            list.reload()
                        }}
                    />
                )}
                {busy && (
                    <p role="status" className="inline-flex items-center gap-2 text-xs text-white/70">
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                        Processando…
                    </p>
                )}
                {!renaming && !removing && <DialogError message={error} />}
                {jobs ? (
                    <PreparationState
                        status={preparationStatus({
                            loading: !attempts.data && !attempts.error,
                            error: !!attempts.error,
                            count: attempts.data?.length ?? 0,
                            filtered: false,
                        })}
                        loading={<JobsSkeleton />}
                        error={{ title: "Falha ao recuperar tentativas.", onRetry: () => attempts.reload() }}
                        empty={{ icon: History, title: "Nenhuma geração.", description: "As imagens geradas com IA aparecem aqui." }}
                    >
                        <ul className="space-y-2">
                            {attempts.data?.map((j) => (
                                <li key={j.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-3">
                                    <span className="tabular-nums text-white/70">{new Date(j.createdAt).toLocaleString("pt-BR")}</span>
                                    <span className="font-medium">{generationText(j)}</span>
                                    {j.assetId && (
                                        <Button size="sm" variant="secondary" className="ml-auto" onClick={() => pick(j.assetId!)}>
                                            Ver resultado
                                        </Button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </PreparationState>
                ) : (
                    <>
                        <div className="flex flex-wrap items-center gap-2">
                            <div className="w-full min-w-44 @lg:w-64">
                                <SearchInput key={searchKey} placeholder="Buscar por nome" aria-label="Buscar material" value={q} debounceMs={300} onChange={(v) => {
                                    search(v)
                                    go(1)
                                }} />
                            </div>
                            {!to && (
                                <Options
                                    label="Tipo de material"
                                    value={kind}
                                    options={{ all: "Tudo", image: "Imagens", documents: "Documentos" }}
                                    set={(v) => {
                                        filter(v)
                                        go(1)
                                    }}
                                />
                            )}
                            <Options
                                label="Origem"
                                value={origin}
                                options={{ all: "Todas as origens", ai: "IA", upload: "Envio" }}
                                set={(v) => {
                                    source(v)
                                    go(1)
                                }}
                            />
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                    order(sort === "asc" ? "desc" : "asc")
                                    go(1)
                                }}
                            >
                                <ArrowDownUp />
                                {sort === "asc" ? "Mais antigos" : "Mais recentes"}
                            </Button>
                        </div>
                        <PreparationState
                            status={status}
                            loading={
                                <PreparationLoading label="Carregando materiais">
                                    <LibraryGridSkeleton />
                                </PreparationLoading>
                            }
                            error={{
                                title: "Falha ao carregar.",
                                description: "Não foi possível consultar a biblioteca. Tente de novo.",
                                onRetry: () => list.reload(),
                            }}
                            empty={empty}
                            noResults={{
                                icon: SearchX,
                                title: "Nenhum material encontrado.",
                                description: "Nenhum material corresponde à busca e aos filtros.",
                                action: { label: "Limpar filtros", onClick: clearFilters, variant: "outline" },
                            }}
                        >
                            <div
                                aria-busy={list.stale || undefined}
                                className={cn("space-y-3 transition-opacity duration-200", list.stale && "opacity-60")}
                            >
                                <div className={LIBRARY_GRID}>
                                    <AnimatePresence initial={false} mode="popLayout">
                                    {items.map((m) => (
                                        <motion.article
                                            key={m.id}
                                            layout={!reduceMotion}
                                            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
                                            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                                            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
                                            transition={{ duration: 0.18, ease: "easeOut" }}
                                            className={cn(
                                                "min-w-0 rounded-xl border bg-white/5 p-2 backdrop-blur transition-colors hover:border-primary/50",
                                                selected?.id === m.id ? "border-primary/70" : "border-white/10",
                                            )}
                                        >
                                            <button
                                                className="block w-full space-y-1.5 rounded-lg text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                                onClick={() => {
                                                    share(undefined)
                                                    if (shared && !owner) view(m)
                                                    else select(m)
                                                }}
                                            >
                                                {m.mime.startsWith("image/") ? (
                                                    <PreparationThumbnail
                                                        aspect="square"
                                                        fit="cover"
                                                        className="rounded-lg"
                                                        src={`${root}/${m.id}/thumbnail`}
                                                        alt=""
                                                    />
                                                ) : (
                                                    <span className="grid aspect-square place-items-center rounded-lg bg-primary/10 text-xl font-bold">
                                                        {m.mime === "application/pdf" ? "PDF" : "TXT"}
                                                    </span>
                                                )}
                                                <strong className="block truncate">{m.name}</strong>
                                                <span className="block truncate text-xs text-muted-foreground">
                                                    {shared ? "Compartilhado pelo mestre" : m.origin === "ai" ? "Gerada com IA" : "Envio"}
                                                    {m.inUse ? " · Em uso" : ""}
                                                </span>
                                            </button>
                                            {canReference && generating && m.size <= 5242880 && m.mime !== "image/gif" && (
                                                <label className="mt-2 flex items-center gap-2 text-xs">
                                                    <Checkbox
                                                        checked={refs.includes(m.id)}
                                                        disabled={refs.length >= 6 && !refs.includes(m.id)}
                                                        onCheckedChange={(v) => change(v ? [...refs, m.id] : refs.filter((id) => id !== m.id))}
                                                    />
                                                    Referência
                                                </label>
                                            )}
                                        </motion.article>
                                    ))}
                                    </AnimatePresence>
                                </div>
                            </div>
                        </PreparationState>
                        {(page > 1 || list.data?.more) && (
                            <nav aria-label="Páginas da biblioteca" className="flex items-center justify-center gap-3">
                                <Button variant="outline" size="sm" disabled={page === 1} onClick={() => go(page - 1)}>
                                    <ChevronLeft />
                                    Anterior
                                </Button>
                                <span className="text-sm tabular-nums text-white/70" aria-live="polite">
                                    Página {page}
                                </span>
                                <Button variant="outline" size="sm" disabled={!list.data?.more} onClick={() => go(page + 1)}>
                                    Próxima
                                    <ChevronRight />
                                </Button>
                            </nav>
                        )}
                    </>
                )}
            </fieldset>
            {renaming && (
                <Rename
                    key={renaming.id}
                    item={renaming}
                    busy={busy}
                    error={error}
                    close={() => {
                        rename(undefined)
                        fail("")
                    }}
                    save={(name) =>
                        void act(async () => {
                            await writeMedia(root + "/" + renaming.id, { name }, renaming.revision, "PATCH")
                            rename(undefined)
                            reset()
                        })
                    }
                />
            )}
            {removing && (
                <ConfirmDialog
                    open
                    variant="destructive"
                    pending={busy}
                    title={`Excluir ${removing.name}?`}
                    description="O material será excluído definitivamente da biblioteca."
                    confirmLabel="Excluir"
                    onOpenChange={(open) => {
                        if (open) return
                        remove(undefined)
                        fail("")
                    }}
                    onConfirm={() =>
                        void act(async () => {
                            await writeMedia(root + "/" + removing.id, undefined, removing.revision, "DELETE")
                            remove(undefined)
                            reset()
                        })
                    }
                >
                    <DialogError message={error} />
                </ConfirmDialog>
            )}
            {viewer && <MediaViewer campaign={campaign} item={viewer} close={() => view(undefined)} />}
        </div>
    )
}
