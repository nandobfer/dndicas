import { useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import type { Campaign } from "../../types"
import type { Origin } from "../../tokens/schema"
import { usePreparation } from "../../hooks/usePreparation"
import { ImageSourcePicker } from "../media/ImageSourcePicker"
import { TokenUploadDialog } from "./TokenUploadDialog"
export function TokenLibrary({ campaign, choose }: { campaign: Campaign; choose: (o: Origin, image?: string) => void }) {
    const [tab, pick] = useState(0),
        [q, search] = useState("")
    const chars = usePreparation<{ _id: string; name: string; photo?: string; memberId: string }>(campaign, "characters"),
        npcs = usePreparation<{
            id: string
            source: { name: string; image?: string }
            instanceNumber: number
            controllerMemberId?: string
        }>(campaign, "npcs")
    const entries =
        tab === 0
            ? chars.rows.map((t) => ({
                  origin: { kind: "character", characterId: t._id, name: t.name } as const,
                  img: t.photo,
                  member: t.memberId,
              }))
            : npcs.rows.map((t) => ({
                  origin: { kind: "npc", npcId: t.id, name: `${t.source.name} #${t.instanceNumber}` } as const,
                  img: t.source.image,
                  member: t.controllerMemberId,
              }))
    const list = entries.filter((t) => t.origin.name.toLowerCase().includes(q.toLowerCase())),
        query = tab === 0 ? chars.query : npcs.query
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap gap-1">
                {["Personagens", "NPCs e monstros", "Imagem", "Pseudo-token"].map((label, i) => (
                    <Button size="sm" key={label} variant={tab === i ? "default" : "ghost"} onClick={() => pick(i)}>
                        {label}
                    </Button>
                ))}
            </div>
            {tab === 2 ? (
                <>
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
                </>
            ) : tab === 3 ? (
                <Button onClick={() => choose({ kind: "pseudo", name: "Marcador privado" })}>Posicionar marcador privado</Button>
            ) : (
                <>
                    <Input placeholder="Buscar pelo nome" value={q} onChange={(e) => search(e.target.value)} />
                    {query.isLoading
                        ? "Carregando…"
                        : query.isError
                          ? "Não foi possível carregar. Reabra a biblioteca."
                          : !list.length
                            ? "Nenhum resultado. Confira a preparação da campanha."
                            : list.map(({ origin, img, member }) => {
                                  const responsible = campaign.members.find((m) => m.id === member) ?? campaign.me
                                  return (
                                      <button
                                          key={origin.kind === "npc" ? origin.npcId : origin.characterId}
                                          draggable
                                          onDragStart={(e) => e.dataTransfer.setData("application/x-campaign-token", JSON.stringify(origin))}
                                          className="flex w-full items-center gap-3 rounded-xl border border-white/10 p-2 text-left hover:bg-primary/15"
                                          onClick={() => (img ? choose(origin, img) : choose(origin))}
                                      >
                                          <StaticMemberAvatar imageUrl={img ?? null} color={responsible.primaryColor} name={origin.name} />
                                          <span>
                                              {origin.name}
                                              <small className="block text-muted-foreground">{responsible.name}</small>
                                          </span>
                                      </button>
                                  )
                              })}
                </>
            )}
        </div>
    )
}
