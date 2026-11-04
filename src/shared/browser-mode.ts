export type BrowserMode = 'extension' | 'companion';
export function usesCompanion(serverLocal: boolean, mode: BrowserMode): boolean {
  return serverLocal && mode === 'companion';
}
export function extensionMatchesPanel(state: { connected?: boolean; endpoint?: string }, origin: string): boolean {
  const localPanel = ['127.0.0.1','localhost'].includes(new URL(origin).hostname);
  return localPanel && state.connected === true && state.endpoint === 'http://127.0.0.1:4300';
}
