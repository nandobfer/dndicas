const root = "/campanhas"
const detail = (id: string) => `${root}/${encodeURIComponent(id)}`
export const campaignRoutes = {
    list: () => root,
    detail,
    recording:(id:string,rid:string)=>`${detail(id)}/sessoes/${encodeURIComponent(rid)}`,
    analysis: (id: string, rid: string) => `${detail(id)}/sessoes/${encodeURIComponent(rid)}/analise`,
    journal: (id: string) => `${detail(id)}/diario`,
    conclusion: (id: string) => `${detail(id)}/final`,
    preparation: (id: string) => `${detail(id)}/preparacao`,
    table: (id:string) => `${detail(id)}?mesa=1`,
    invite: (token: string) => `${root}/convite/${encodeURIComponent(token)}`,
}
