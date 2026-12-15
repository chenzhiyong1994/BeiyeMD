interface Point {
  x: number
  y: number
}

/** Keep editing controls inside their own scroll pane, including split views. */
export function placeEditingTools(container: HTMLElement, surface: HTMLElement, target: HTMLElement, point?: Point): void {
  const rect = surface.getBoundingClientRect()
  const anchor = target.getBoundingClientRect()
  container.style.maxWidth = Math.max(100, rect.width - 16) + 'px'
  container.style.maxHeight = Math.max(80, rect.height - 16) + 'px'
  const width = container.offsetWidth
  const height = container.offsetHeight
  const x = point ? point.x : anchor.left + (anchor.width - width) / 2
  const above = anchor.top - height - 8
  const below = anchor.bottom + 8
  const y = point ? point.y : above >= rect.top + 8 ? above : below <= rect.bottom - height - 8 ? below : anchor.top + 8
  container.style.left = Math.round(Math.max(rect.left + 8, Math.min(rect.right - width - 8, x))) + 'px'
  container.style.top = Math.round(Math.max(rect.top + 8, Math.min(rect.bottom - height - 8, y))) + 'px'
}
