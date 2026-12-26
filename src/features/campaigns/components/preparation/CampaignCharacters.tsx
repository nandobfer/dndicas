"use client"
import { useEffect, useRef, useState } from "react"
import { randomId } from "@/lib/random-id"
import { GlassButton } from "@/components/ui/glass-button"
import { GlassModal, GlassModalContent, GlassModalTitle, GlassModalDescription } from "@/components/ui/glass-modal"
import {
    GlassDropdownMenu,
    GlassDropdownMenuContent,
    GlassDropdownMenuItem,
    GlassDropdownMenuTrigger,
} from "@/components/ui/glass-dropdown-menu"
import { AssistedSheetCreationModal } from "@/features/character-sheets/components/assisted-sheet-creation-modal"
import { SheetsList } from "@/features/character-sheets/components/sheets-list"
import type { CharacterSheet } from "@/features/character-sheets/types/character-sheet.types"
import { characterOptionsOf } from "../../character-options"
import { usePreparation } from "../../hooks/usePreparation"
import { usePregenClaim } from "../../hooks/usePregens"
import type { Campaign } from "../../types"
import type { CharacterRequest } from "../lobby/character-request"
import { CampaignSheetEditor } from "./CampaignSheetEditor"
import { ImageSourcePicker } from "../media/ImageSourcePicker"
import { ChevronDown, UserPlus, Users } from "lucide-react"
import { PreparationToolbar } from "./PreparationToolbar"
import { PreparationState, preparationStatus } from "./PreparationState"
import { CharactersSkeleton } from "./PreparationSkeletons"
import { usePreparationNavigation } from "./preparation-navigation"
import { SheetWorldButton } from "./world/SheetWorldButton"
import { SheetSourcePicker } from "./SheetSourcePicker"
import { PregenBank } from "./pregens/PregenBank"
import { PregenPicker } from "./pregens/PregenPicker"

export type Card = CharacterSheet & { revision: number; memberId: string; /** Veio do banco de personagens preparados. */ pregenId?: string | null }

export function CampaignCharacters({ campaign, paused, active = true, request }: { campaign: Campaign; paused?: boolean; active?: boolean; request?: CharacterRequest }) {
    const { query, rows, save, pending } = usePreparation<Card>(campaign, "characters", paused, { active })
    const central = usePreparationNavigation() !== null
    const [modal, setModal] = useState<"create" | "pick">(),
        [operation, setOperation] = useState(""),
        [open, setOpen] = useState<string>(),
        [remove, setRemove] = useState<Card>()
    const { claim, pending: claiming, opened, abandon } = usePregenClaim(campaign)
    const select = (s: CharacterSheet) => {
        setModal(undefined)
        setOpen(s._id)
    }
    function begin(mode: "create" | "pick") {
        setOperation(randomId())
        setModal(mode)
    }
    const editable = campaign.status === "active",
        current = rows.find((r) => r._id === open)
    const status = preparationStatus({ loading: query.isLoading, error: query.isError, count: rows.length, filtered: false })
    const owner = campaign.me.role === "owner",
        options = characterOptionsOf(campaign.characterOptions),
        mine = rows.filter((r) => r.memberId === campaign.me.id),
        held = mine.find((r) => r.pregenId)
    const can = { create: owner || options.create, link: owner || options.link }
    const addable = editable && (can.create || can.link)
    // Sem personagem, o que o mestre preparou vem primeiro. As chaves mantêm as duas partes montadas quando a ordem muda.
    const pregensFirst = !owner && status !== "loading" && !mine.length
    const [asked, answer] = useState<CharacterRequest>()
    if (request && request !== asked) {
        answer(request)
        if (request.action === "open") setOpen(request.sheet)
        else if (request.action !== "pregens" && editable && (request.action === "create" ? can.create : can.link)) {
            setOperation(request.operation)
            setModal(request.action)
        }
    }
    const root = useRef<HTMLDivElement>(null)
    useEffect(() => {
        if (request?.action !== "pregens") return
        const list = root.current?.querySelector<HTMLElement>("[data-pregens]") ?? root.current
        list?.focus({ preventScroll: true })
        list?.scrollIntoView({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
    }, [request])
    const members = Array.from(new Set(rows.map((s) => s.memberId)))
    const add = (label = "Adicionar personagem") => (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>
                <GlassButton size="sm">
                    <UserPlus className="size-4" aria-hidden />
                    {label}
                    <ChevronDown className="size-3.5 opacity-70" aria-hidden />
                </GlassButton>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end">
                {can.create && <GlassDropdownMenuItem onSelect={() => begin("create")}>Criar personagem</GlassDropdownMenuItem>}
                {can.link && <GlassDropdownMenuItem onSelect={() => begin("pick")}>Vincular ficha existente</GlassDropdownMenuItem>}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
    const emptyText = !editable
        ? "A campanha está encerrada: não é possível vincular personagens."
        : can.create && can.link
          ? "Crie um personagem ou vincule uma ficha sua. A cópia da campanha não altera a ficha original."
          : can.create
            ? "Crie o personagem que você vai jogar nesta campanha."
            : can.link
              ? "Vincule uma ficha sua. A cópia da campanha não altera a ficha original."
              : options.pregens
                ? "Nesta campanha, você escolhe um dos personagens preparados pelo mestre. Eles aparecem aqui quando ficam disponíveis."
                : "O mestre ainda não abriu a entrada de personagens. Fale com ele."
    const giving = remove?.memberId === campaign.me.id,
        holder = campaign.members.find((m) => m.id === remove?.memberId)?.name ?? "quem escolheu"
    const removal =
        remove &&
        (remove.pregenId
            ? {
                  title: giving ? `Devolver ${remove.name}?` : `Liberar a vaga de ${remove.name}?`,
                  text: `O personagem volta a ficar livre para o grupo. ${giving ? "A sua ficha" : `A ficha de ${holder}`} fica guardada com a evolução e os itens recebidos, e volta se ${giving ? "você" : "essa pessoa"} escolher ${remove.name} de novo. Quem o escolher depois começa do modelo do mestre. Se ${remove.name} estiver em combate ou na mesa, sai de lá.`,
                  action: giving ? "Devolver" : "Liberar vaga",
              }
            : {
                  title: `Desvincular ${remove.name}?`,
                  text: "A ficha pessoal não será alterada. A evolução da cópia fica guardada na campanha.",
                  action: "Desvincular",
              })
    const createAction = editable && can.create ? { label: "Criar o primeiro personagem", onClick: () => begin("create") } : undefined,
        linkAction = editable && can.link ? { label: "Vincular uma ficha", onClick: () => begin("pick") } : undefined
    const linked = (
        <section key="linked" aria-label="Personagens vinculados" className="space-y-4">
            <PreparationToolbar
                icon={Users}
                title="Personagens vinculados à campanha"
                count={status === "ready" ? rows.length : undefined}
                refreshing={query.isFetching && !query.isLoading}
                actions={addable && add()}
            />
            <PreparationState
                status={status}
                loading={<CharactersSkeleton />}
                error={{
                    title: "Não foi possível carregar os personagens.",
                    description: "Verifique a conexão e tente de novo.",
                    onRetry: () => void query.refetch(),
                    retrying: query.isFetching,
                }}
                empty={{
                    icon: Users,
                    title: "Nenhum personagem vinculado.",
                    description: emptyText,
                    action: createAction ?? linkAction,
                    secondaryAction: createAction && linkAction,
                }}
            >
                <div className="space-y-6">
                    {members.map((id) => {
                        const member = campaign.members.find((m) => m.id === id)
                        return (
                            <section className="space-y-3" key={id} aria-label={`Personagens de ${member?.name ?? "participante ausente"}`}>
                                <h4 className="flex items-center gap-2 text-sm font-semibold" style={{ color: member?.primaryColor }}>
                                    {member?.avatarUrl ? (
                                        <img alt="" src={member.avatarUrl} className="size-8 rounded-full border border-white/10 object-cover" />
                                    ) : (
                                        <span className="grid size-8 place-items-center rounded-full border border-white/10 bg-white/5 text-xs" aria-hidden>
                                            {(member?.name ?? "?").charAt(0).toUpperCase()}
                                        </span>
                                    )}
                                    {member?.name ?? "Participante ausente"}
                                </h4>
                                <SheetsList
                                    actionLabel="Desvincular personagem"
                                    sheets={rows.filter((s) => s.memberId === id)}
                                    isLoading={false}
                                    hasNextPage={false}
                                    isFetchingNextPage={false}
                                    fetchNextPage={() => undefined}
                                    onSheetOpen={select}
                                    showDelete={(sheet) => editable && (owner || options.swap || !rows.find((r) => r._id === sheet._id)?.pregenId)}
                                    onRequestDelete={(s) => setRemove(rows.find((r) => r._id === s._id))}
                                    footer={
                                        editable || central
                                            ? (sheet) => {
                                                  const s = rows.find((r) => r._id === sheet._id)!
                                                  return (
                                                      <>
                                                          {editable && (
                                                              <ImageSourcePicker
                                                                  campaign={campaign}
                                                                  to={{
                                                                      kind: "characters",
                                                                      target: s._id,
                                                                      current: s.photo,
                                                                      description: [s.name, s.race, s.class].filter(Boolean).join(", "),
                                                                      apply: (body) => save({ suffix: `/${s._id}/portrait`, body, revision: s.revision }),
                                                                  }}
                                                              />
                                                          )}
                                                          <SheetWorldButton campaign={campaign} sheet={{ kind: "character", id: s._id, name: s.name ?? "" }} />
                                                      </>
                                                  )
                                              }
                                            : undefined
                                    }
                                />
                            </section>
                        )
                    })}
                </div>
            </PreparationState>
        </section>
    )
    const pregens = owner ? (
        <PregenBank
            key="pregens"
            campaign={campaign}
            paused={!!paused}
            active={active}
            release={(characterId) => {
                const card = rows.find((r) => r._id === characterId)
                return card && (() => setRemove(card))
            }}
        />
    ) : (
        <PregenPicker
            key="pregens"
            campaign={campaign}
            paused={!!paused || query.isError}
            active={active}
            held={held}
            claim={claim}
            claiming={claiming}
            abandon={abandon}
            claimed={(sheet) => setOpen(sheet._id)}
            giveBack={() => setRemove(held)}
        />
    )
    return (
        <div ref={root} tabIndex={-1} className="scroll-mt-24 space-y-6 pt-4 outline-none">
            {pregensFirst ? [pregens, linked] : [linked, pregens]}
            {modal === "create" && (
                <AssistedSheetCreationModal
                    open
                    onOpenChange={(v) => {
                        if (!v && !pending) setModal(undefined)
                    }}
                    save={(input) => save({ body: { operation, ...input } })}
                    onCreated={select}
                />
            )}
            {modal === "pick" && (
                <SheetSourcePicker
                    campaign={campaign}
                    title="Vincular ficha existente"
                    description="Uma cópia desta ficha será criada para a campanha. As alterações feitas aqui não modificarão sua ficha original. Se já existir uma cópia, ela será reaberta."
                    confirmLabel="Confirmar vínculo"
                    pending={pending}
                    close={() => setModal(undefined)}
                    choose={(s) =>
                        void save({ body: { operation, sourceSheetId: s._id } })
                            .then(select)
                            .catch(() => undefined)
                    }
                />
            )}
            {remove && removal && (
                <GlassModal open onOpenChange={() => setRemove(undefined)}>
                    <GlassModalContent>
                        <GlassModalTitle>{removal.title}</GlassModalTitle>
                        <GlassModalDescription>{removal.text}</GlassModalDescription>
                        <GlassButton variant="ghost" onClick={() => setRemove(undefined)}>
                            Cancelar
                        </GlassButton>
                        <GlassButton
                            variant="danger"
                            disabled={pending}
                            onClick={() =>
                                void save({ suffix: `/${remove._id}`, method: "DELETE", revision: remove.revision })
                                    .then(() => setRemove(undefined))
                                    .catch(() => undefined)
                            }
                        >
                            {removal.action}
                        </GlassButton>
                    </GlassModalContent>
                </GlassModal>
            )}
            {current && (
                <CampaignSheetEditor
                    key={current._id}
                    campaign={campaign}
                    card={current}
                    paused={paused || query.isError}
                    opened={opened}
                    close={() => setOpen(undefined)}
                />
            )}
        </div>
    )
}
