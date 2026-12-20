import { Activity, useId, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Checkbox } from "@/core/ui/checkbox"
import { MemberPortraitAvatar } from "@/features/campaign-shared/components/portrait"
import type { Campaign } from "../../types"
import type { Availability, Job, Material, Selection } from "../../media/schema"
import { base, readMedia, useMedia, writeMedia, useMediaEvent } from "../../hooks/useCampaignMedia"
import type { useCampaignPresence } from "../../hooks/useCampaignRealtime"
import { initialFrame } from "../../tokens/schema"
import { TokenFramingEditor } from "../tokens/TokenFramingEditor"
import { ImageGenerationDialog, stages } from "./ImageGenerationDialog"
import type { Destination } from "./ImageSourcePicker"
import { MediaShareDialog } from "./MediaShareDialog"
import { MediaViewer } from "./MediaViewer"
import { usePreparation } from "../../hooks/usePreparation"
import { pendingImageRequest } from "../../hooks/useCampaignImageGeneration"
import type { Card } from "../preparation/CampaignCharacters"
type Props = {
    campaign: Campaign
    destination?: Destination
    close?: () => void
    place?: Destination["token"]
    presence?: ReturnType<typeof useCampaignPresence>
}
function Options({ value, options, set }: { value: string; options: Record<string, string>; set: (v: string) => void }) {
    return (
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
    )
}
function Characters({ campaign, choose }: { campaign: Campaign; choose: (to: Destination) => void }) {
    const { rows, save } = usePreparation<Card>(campaign, "characters")
    return (
        <div className="flex flex-wrap gap-2">
            {rows.map((c) => (
                <Button
                    key={c._id}
                    variant="secondary"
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
                    Retrato · {c.name}
                </Button>
            ))}
            {!rows.length && <p>Vincule um personagem para criar seu retrato.</p>}
        </div>
    )
}
export default function CampaignMediaLibrary({ campaign, destination, close, place, presence }: Props) {
    const owner = campaign.me.role === "owner",
        active = campaign.status === "active",
        root = base(campaign)
    const [to, dest] = useState(destination),
        [section, tab] = useState(destination ? "all" : owner ? "preparation" : "portraits"),
        [q, search] = useState(""),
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
        [refs, change] = useState<string[]>(initialRequest?.references ?? [])
    const shared = section === "shared",
        jobs = section === "jobs",
        portrait = to && to.kind !== "token"
    const portraitUpload = !!portrait || section === "portraits" || !owner
    const params = new URLSearchParams({ section: shared ? "all" : section, q, kind: to ? "image" : kind, origin, sort, page: String(page) })
    const list = useMedia<{ items: Material[]; more: boolean }>(campaign, jobs ? null : (shared ? "/shares" : "") + "?" + params)
    const attempts = useMedia<Job[]>(campaign, jobs ? "/generations" : null, 4000)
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
    return (
        <div className="h-full space-y-3 overflow-auto p-3 text-sm">
            {!to && (
                <Options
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
            <fieldset disabled={busy} className="space-y-3">
                {active && !shared && !jobs && (
                    <>
                        <div className="flex flex-wrap items-center gap-2">
                            <label className="cursor-pointer rounded-lg border border-primary/40 px-3 py-2 hover:bg-primary/10 focus-within:ring">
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
                                <Button onClick={() => (to ? generate(!generating) : start({ kind: "token", description: "", token: place }))}>
                                    {generating ? "Ocultar gerador" : "Gerar com IA"}
                                </Button>
                            )}
                            {to && (
                                <>
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            generate(false)
                                            select(undefined)
                                        }}
                                    >
                                        Escolher da biblioteca
                                    </Button>
                                    <Button variant="ghost" onClick={cancel}>
                                        Cancelar
                                    </Button>
                                </>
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
                {selected && (
                    <div className="grid gap-3 rounded-xl border border-primary/30 p-3 sm:grid-cols-2">
                        <div className="min-w-0 space-y-2">
                            <strong className="block truncate">{selected.name}</strong>
                            {selected.mime.startsWith("image/") ? (
                                <div className="flex flex-wrap gap-3">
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
                            ) : null}
                            {!destination && (
                                <Button variant="ghost" onClick={() => view(selected)}>
                                    Ampliar
                                </Button>
                            )}
                            <Button
                                variant="ghost"
                                onClick={() => {
                                    select(undefined)
                                    share(undefined)
                                }}
                            >
                                Fechar prévia
                            </Button>
                        </div>
                        {active && (
                            <div className="flex flex-wrap items-center gap-2">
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
                                    <p>Use PNG, JPEG ou WebP de até 5 MiB.</p>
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
                                        {selected.shareId ? "Gerenciar acesso" : "Apresentar"}
                                    </Button>
                                )}
                                {!shared && !to && (
                                    <>
                                        <Button
                                            variant="secondary"
                                            onClick={() => {
                                                const name = window.prompt("Nome do material", selected.name)
                                                if (name)
                                                    void act(async () => {
                                                        await writeMedia(root + "/" + selected.id, { name }, selected.revision, "PATCH")
                                                        reset()
                                                    })
                                            }}
                                        >
                                            Renomear
                                        </Button>
                                        <Button
                                            variant="destructive"
                                            onClick={() => {
                                                if (window.confirm("Excluir este material definitivamente?"))
                                                    void act(async () => {
                                                        await writeMedia(root + "/" + selected.id, undefined, selected.revision, "DELETE")
                                                        reset()
                                                    })
                                            }}
                                        >
                                            Excluir
                                        </Button>
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                )}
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
                {busy && <p role="status">Processando…</p>}
                {error && <p role="alert">{error}</p>}
                {jobs ? (
                    <div className="space-y-2">
                        {attempts.error
                            ? "Falha ao recuperar tentativas."
                            : !attempts.data
                              ? "Carregando…"
                              : !attempts.data.length
                                ? "Nenhuma geração."
                                : attempts.data.map((j) => (
                                      <div key={j.id}>
                                          {new Date(j.createdAt).toLocaleString("pt-BR")} · {stages[j.status]}{" "}
                                          {j.assetId && <Button onClick={() => pick(j.assetId!)}>Ver resultado</Button>}
                                      </div>
                                  ))}
                    </div>
                ) : (
                    <>
                        <Input
                            placeholder="Buscar por nome"
                            value={q}
                            onChange={(e) => {
                                search(e.target.value)
                                go(1)
                            }}
                        />
                        <div className="flex flex-wrap gap-2">
                            {!to && (
                                <Options
                                    value={kind}
                                    options={{ all: "Tudo", image: "Imagens", documents: "Documentos" }}
                                    set={(v) => {
                                        filter(v)
                                        go(1)
                                    }}
                                />
                            )}
                            <Options
                                value={origin}
                                options={{ all: "Todas as origens", ai: "IA", upload: "Envio" }}
                                set={(v) => {
                                    source(v)
                                    go(1)
                                }}
                            />
                            <Button
                                variant="ghost"
                                onClick={() => {
                                    order(sort === "asc" ? "desc" : "asc")
                                    go(1)
                                }}
                            >
                                {sort === "asc" ? "Mais antigos" : "Mais recentes"}
                            </Button>
                        </div>
                        {list.error ? (
                            <p role="alert">
                                Falha ao carregar. <Button onClick={() => list.reload()}>Tentar novamente</Button>
                            </p>
                        ) : !list.data ? (
                            "Carregando materiais…"
                        ) : !list.data.items.length ? (
                            "Nenhum material encontrado."
                        ) : (
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                                {list.data.items.map((m) => (
                                    <article key={m.id} className="min-w-0 rounded-xl border border-white/10 bg-white/5 p-2 backdrop-blur">
                                        <button
                                            className="block w-full text-left hover:text-primary"
                                            onClick={() => {
                                                share(undefined)
                                                if (shared && !owner) view(m)
                                                else select(m)
                                            }}
                                        >
                                            {m.mime.startsWith("image/") ? (
                                                <img
                                                    loading="lazy"
                                                    className="aspect-square w-full rounded-lg object-cover"
                                                    src={`${root}/${m.id}/thumbnail`}
                                                    alt=""
                                                />
                                            ) : (
                                                <span className="grid aspect-square place-items-center rounded-lg bg-primary/10 text-xl font-bold">
                                                    {m.mime === "application/pdf" ? "PDF" : "TXT"}
                                                </span>
                                            )}
                                            <strong className="block truncate">{m.name}</strong>
                                            <span className="text-xs text-muted-foreground">
                                                {shared ? "Compartilhado pelo mestre" : m.origin === "ai" ? "Gerada com IA" : "Envio"}
                                                {m.inUse ? " · Em uso" : ""}
                                            </span>
                                        </button>
                                        {canReference && generating && m.size <= 5242880 && m.mime !== "image/gif" && (
                                            <label>
                                                <Checkbox
                                                    checked={refs.includes(m.id)}
                                                    disabled={refs.length >= 6 && !refs.includes(m.id)}
                                                    onCheckedChange={(v) => change(v ? [...refs, m.id] : refs.filter((id) => id !== m.id))}
                                                />{" "}
                                                Referência
                                            </label>
                                        )}
                                    </article>
                                ))}
                            </div>
                        )}
                        {(page > 1 || list.data?.more) && (
                            <div>
                                <Button disabled={page === 1} onClick={() => go(page - 1)}>
                                    Anterior
                                </Button>{" "}
                                {page}{" "}
                                <Button disabled={!list.data?.more} onClick={() => go(page + 1)}>
                                    Próxima
                                </Button>
                            </div>
                        )}
                    </>
                )}
            </fieldset>
            {viewer && <MediaViewer campaign={campaign} item={viewer} close={() => view(undefined)} />}
        </div>
    )
}
