const root = "/campanhas"
const detail = (id: string) => `${root}/${encodeURIComponent(id)}`
export const campaignRoutes = {
    list: () => root,
    detail,
    recording:(id:string,rid:string)=>`${detail(id)}/sessoes/${encodeURIComponent(rid)}`,
    table: (id:string) => `${detail(id)}?mesa=1`,
    invite: (token: string) => `${root}/convite/${encodeURIComponent(token)}`,
}
