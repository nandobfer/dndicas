import { layers, type View } from "../../tokens/schema"
export const titles = { decoration: "Decoração", objects: "Objetos", creatures: "Criaturas", master: "Mestre" }
export function TokenLayers({ items, owner, select }: { items: View[]; owner: boolean; select: (id: string) => void }) {
    return (
        <>
            {[...layers]
                .reverse()
                .filter((l) => owner || l !== "master")
                .map((l) => (
                    <section className="mb-3" key={l}>
                        <strong className="text-primary">{titles[l]}</strong>
                        {items
                            .filter((t) => t.layer === l)
                            .reverse()
                            .map((t) => (
                                <button
                                    key={t.id}
                                    className="block w-full rounded-lg p-2 text-left hover:bg-white/10"
                                    onClick={() => select(t.id)}
                                >
                                    {t.name}
                                    {t.hidden ? " · Oculto" : ""}
                                    {t.locked ? " · Bloqueado" : ""}
                                    {t.missing ? " · Sem vínculo" : ""}
                                </button>
                            ))}
                    </section>
                ))}
        </>
    )
}
