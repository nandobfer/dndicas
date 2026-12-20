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
import { MemberPortraitAvatar } from "@/features/campaign-shared/components/portrait"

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
export function CampaignCharacters({ campaign, paused }: { campaign: Campaign; paused?: boolean }) {
    const { query, rows, save, pending } = usePreparation<Card>(campaign, "characters", paused)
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
    return (
        <div className="space-y-4 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3>Personagens vinculados à campanha</h3>
                {editable && (
                    <GlassDropdownMenu>
                        <GlassDropdownMenuTrigger asChild>
                            <GlassButton>Adicionar personagem</GlassButton>
                        </GlassDropdownMenuTrigger>
                        <GlassDropdownMenuContent align="end">
                            <GlassDropdownMenuItem onSelect={() => begin("create")}>Criar personagem</GlassDropdownMenuItem>
                            <GlassDropdownMenuItem onSelect={() => begin("pick")}>Vincular ficha existente</GlassDropdownMenuItem>
                        </GlassDropdownMenuContent>
                    </GlassDropdownMenu>
                )}
            </div>
            {query.isLoading ? (
                <p>Carregando personagens…</p>
            ) : query.isError ? (
                <p role="alert">
                    Não foi possível carregar os personagens. <button onClick={() => void query.refetch()}>Tentar novamente</button>
                </p>
            ) : (
                !rows.length && <p className="text-muted-foreground">Nenhum personagem vinculado.</p>
            )}
            {Array.from(new Set(rows.map((s) => s.memberId))).map((id) => {
                const member = campaign.members.find((m) => m.id === id)
                return (
                    <section className="space-y-2" key={id}>
                        <h4 className="flex items-center gap-2 font-semibold" style={{ color: member?.primaryColor }}>
                            {member?.avatarUrl && <img alt="" src={member.avatarUrl} className="size-8 rounded-full" />}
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
                            actions={(sheet) => {
                                const s = rows.find((r) => r._id === sheet._id)!
                                return (
                                    <div className="flex flex-wrap items-center gap-2">
                                        <MemberPortraitAvatar name={s.name} imageUrl={s.photo ?? null} color={member?.primaryColor} />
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
                                    </div>
                                )
                            }}
                        />
                    </section>
                )
            })}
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
