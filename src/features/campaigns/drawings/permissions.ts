export const canEdit = (item: { author: string }, member: string, owner: boolean) => owner || item.author === member
