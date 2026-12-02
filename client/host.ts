/** Client context functions that screen props do not carry. index.client.tsx fills these in. */
export const host: { openSettings: (id?: string) => void; openScreen: (screenId: string, params?: Record<string, string>) => void } = {
  openSettings: () => {},
  openScreen: () => {},
};
