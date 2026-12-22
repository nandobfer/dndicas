"use client"
import { useState } from "react"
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
import { SheetsSearch } from "@/features/character-sheets/components/sheets-search"
import { useInfiniteSheets } from "@/features/character-sheets/api/character-sheets-queries"
import { CharacterSheetClientProvider } from "@/features/character-sheets/api/character-sheet-client-config"
import type { CharacterSheet } from "@/features/character-sheets/types/character-sheet.types"
import { usePreparation } from "../../hooks/usePreparation"
import type { Campaign } from "../../types"
import { CampaignSheetEditor } from "./CampaignSheetEditor"
import { ImageSourcePicker } from "../media/ImageSourcePicker"
import { ChevronDown, UserPlus, Users } from "lucide-react"
import { PreparationToolbar } from "./PreparationToolbar"
import { PreparationState, preparationStatus } from "./PreparationState"
import { CharactersSkeleton } from "./PreparationSkeletons"
import { usePreparationNavigation } from "./preparation-navigation"
import { SheetWorldButton } from "./world/SheetWorldButton"

export type Card = CharacterSheet & { revision: number; memberId: string }
function Picker({ choose, pending }: { choose: (sheet: CharacterSheet) => void; pending: boolean }) {
    const [search, setSearch] = useState(""),
        query = useInfiniteSheets(search)
    const [choice, select] = useState<CharacterSheet>()
    return (
        <GlassModalContent size="full" className="space-y-4">
            <GlassModalTitle>Vincular ficha existente</GlassModalTitle>
            <GlassModalDescription>
                Uma cópia desta ficha será criada para a campanha. As alterações feitas aqui não modificarão sua ficha original. Se já existir
                uma cópia, ela será reaberta.
            </GlassModalDescription>
            {choice ? (
                <div className="flex flex-wrap items-center gap-2">
                    <strong>{choice.name}</strong>
                    <GlassButton disabled={pending} onClick={() => select(undefined)}>
                        Voltar
                    </GlassButton>
                    <GlassButton disabled={pending} onClick={() => choose(choice)}>
                        Confirmar vínculo
                    </GlassButton>
                </div>
            ) : (
                <>
                    <SheetsSearch value={search} onChange={setSearch} />
                    {query.isError ? (
                        <p role="alert">Não foi possível consultar suas fichas.</p>
                    ) : (
                        <SheetsList
                            {...query}
                            sheets={query.data?.pages.flatMap((p) => p.sheets) ?? []}
                            onSheetOpen={select}
                            showDelete={false}
                        />
                    )}
                </>
            )}
        </GlassModalContent>
    )
}
export function CampaignCharacters({ campaign, paused, active = true }: { campaign: Campaign; paused?: boolean; active?: boolean }) {
    const { query, rows, save, pending } = usePreparation<Card>(campaign, "characters", paused, { active })
    const central = usePreparationNavigation() !== null
    const [modal, setModal] = useState<"create" | "pick">(),
        [operation, setOperation] = useState(""),
        [open, setOpen] = useState<string>(),
        [remove, setRemove] = useState<Card>()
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
                <GlassDropdownMenuItem onSelect={() => begin("create")}>Criar personagem</GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => begin("pick")}>Vincular ficha existente</GlassDropdownMenuItem>
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
    return (
        <div className="space-y-4 pt-4">
            <PreparationToolbar
                icon={Users}
                title="Personagens vinculados à campanha"
                count={status === "ready" ? rows.length : undefined}
                refreshing={query.isFetching && !query.isLoading}
                actions={editable && add()}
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
                    description: editable
                        ? "Crie um personagem ou vincule uma ficha sua. A cópia da campanha não altera a ficha original."
                        : "A campanha está encerrada: não é possível vincular personagens.",
                    action: editable ? { label: "Criar o primeiro personagem", onClick: () => begin("create") } : undefined,
                    secondaryAction: editable ? { label: "Vincular uma ficha", onClick: () => begin("pick") } : undefined,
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
                                    showDelete={editable}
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
                <GlassModal open onOpenChange={() => !pending && setModal(undefined)}>
                    <CharacterSheetClientProvider
                        config={{ apiBase: "/api/character-sheets", scope: ["personal", campaign.me.userId, campaign.id] }}
                    >
                        <Picker
                            pending={pending}
                            choose={(s) =>
                                void save({ body: { operation, sourceSheetId: s._id } })
                                    .then(select)
                                    .catch(() => undefined)
                            }
                        />
                    </CharacterSheetClientProvider>
                </GlassModal>
            )}
            {remove && (
                <GlassModal open onOpenChange={() => setRemove(undefined)}>
                    <GlassModalContent>
                        <GlassModalTitle>Desvincular {remove.name}?</GlassModalTitle>
                        <GlassModalDescription>
                            A ficha pessoal não será alterada. A evolução da cópia fica guardada na campanha.
                        </GlassModalDescription>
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
                            Desvincular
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
                    close={() => setOpen(undefined)}
                />
            )}
        </div>
    )
}
