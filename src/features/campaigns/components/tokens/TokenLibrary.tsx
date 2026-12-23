import { useState } from "react"
import { EyeOff, ImageIcon, SearchX, Skull, UserRound } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import type { Campaign } from "../../types"
import type { Origin } from "../../tokens/schema"
import { usePreparation } from "../../hooks/usePreparation"
import { ImageSourcePicker } from "../media/ImageSourcePicker"
import { SearchField, WindowSection, WindowSkeleton, WindowState, WindowTabs } from "../window"
import { TokenUploadDialog } from "./TokenUploadDialog"
type Entry = { id: string; origin: Origin & { kind: "character" | "npc" }; img?: string; member?: string }

function Sheets({
    campaign,
    entries,
    query,
    choose,
}: {
    campaign: Campaign
    entries: Entry[]
    query: Pick<ReturnType<typeof usePreparation>["query"], "isLoading" | "isError" | "refetch">
    choose: (o: Origin, image?: string) => void
}) {
    const [q, search] = useState("")
    const list = entries.filter((t) => t.origin.name.toLowerCase().includes(q.trim().toLowerCase()))
    return (
        <>
            <SearchField label="Buscar pelo nome" value={q} set={search} />
            <WindowState
                loading={query.isLoading}
                skeleton={<WindowSkeleton label="Carregando fichas…" />}
                error={query.isError && "Não foi possível carregar as fichas."}
                retry={() => void query.refetch()}
                empty={
                    !list.length &&
                    (entries.length
                        ? { icon: SearchX, title: "Nenhum resultado", action: { label: "Limpar busca", variant: "outline", onClick: () => search("") } }
                        : { icon: UserRound, title: "Nenhuma ficha aqui", description: "Confira a preparação da campanha." })
                }
            >
                <ul className="space-y-1.5">
                    {list.map(({ id, origin, img, member }) => {
                        const responsible = campaign.members.find((m) => m.id === member) ?? campaign.me
                        return (
                            <li key={id}>
                                <button
                                    type="button"
                                    draggable
                                    onDragStart={(e) => e.dataTransfer.setData("application/x-campaign-token", JSON.stringify(origin))}
                                    className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-2 text-left outline-none transition-colors hover:border-primary/60 hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring"
                                    onClick={() => (img ? choose(origin, img) : choose(origin))}
                                >
                                    <StaticMemberAvatar imageUrl={img ?? null} color={responsible.primaryColor} name={origin.name} />
                                    <span className="min-w-0">
                                        <span className="block truncate font-medium" title={origin.name}>
                                            {origin.name}
                                        </span>
                                        <span className="block truncate text-xs text-muted-foreground">{responsible.name}</span>
                                    </span>
                                </button>
                            </li>
                        )
                    })}
                </ul>
            </WindowState>
        </>
    )
}

export function TokenLibrary({ campaign, choose }: { campaign: Campaign; choose: (o: Origin, image?: string) => void }) {
    const [tab, pick] = useState<"characters" | "npcs" | "image" | "pseudo">("characters")
    const chars = usePreparation<{ _id: string; name: string; photo?: string; memberId: string }>(campaign, "characters"),
        npcs = usePreparation<{
            id: string
            source: { name: string; image?: string }
            instanceNumber: number
            controllerMemberId?: string
        }>(campaign, "npcs")
    return (
        <WindowTabs
            label="Origem do token"
            wrap
            active={tab}
            onSelect={pick}
            tabs={[
                {
                    id: "characters",
                    label: "Personagens",
                    Icon: UserRound,
                    content: (
                        <Sheets
                            campaign={campaign}
                            choose={choose}
                            query={chars.query}
                            entries={chars.rows.map((t) => ({
                                id: t._id,
                                origin: { kind: "character", characterId: t._id, name: t.name },
                                img: t.photo,
                                member: t.memberId,
                            }))}
                        />
                    ),
                },
                {
                    id: "npcs",
                    label: "NPCs e monstros",
                    Icon: Skull,
                    content: (
                        <Sheets
                            campaign={campaign}
                            choose={choose}
                            query={npcs.query}
                            entries={npcs.rows.map((t) => ({
                                id: t.id,
                                origin: { kind: "npc", npcId: t.id, name: `${t.source.name} #${t.instanceNumber}` },
                                img: t.source.image,
                                member: t.controllerMemberId,
                            }))}
                        />
                    ),
                },
                {
                    id: "image",
                    label: "Imagem",
                    Icon: ImageIcon,
                    content: (
                        <WindowSection title="Imagem do token" Icon={ImageIcon}>
                            <TokenUploadDialog campaignId={campaign.id} choose={choose} />
                            <ImageSourcePicker
                                label="Gerar com IA ou escolher da biblioteca"
                                campaign={campaign}
                                to={{
                                    kind: "token",
                                    description: "",
                                    token: (assetId, name, image, framing) => choose({ kind: "image", assetId, name, framing }, image),
                                }}
                            />
                        </WindowSection>
                    ),
                },
                {
                    id: "pseudo",
                    label: "Pseudo-token",
                    Icon: EyeOff,
                    content: (
                        <WindowSection title="Marcador privado" Icon={EyeOff}>
                            <p className="text-xs text-muted-foreground">Só você vê este marcador no mapa.</p>
                            <Button type="button" size="sm" className="w-full" onClick={() => choose({ kind: "pseudo", name: "Marcador privado" })}>
                                Posicionar marcador privado
                            </Button>
                        </WindowSection>
                    ),
                },
            ]}
        />
    )
}
