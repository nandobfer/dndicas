import { Button } from "./opex/button"

export function CatalogSearchError({ retry }: { retry: () => void }) {
    return <div className="p-2 text-sm" role="alert">Catálogo indisponível <Button size="sm" variant="ghost" onClick={retry}>Tentar de novo</Button></div>
}
