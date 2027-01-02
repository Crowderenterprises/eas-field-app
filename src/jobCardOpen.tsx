import type { ComponentPropsWithoutRef, MouseEvent } from 'react'
import { useNavigate } from 'react-router-dom'

const controls = [
  'a', 'button', 'input', 'select', 'textarea', 'label', 'summary',
  '[role="button"]', '[role="link"]', '[role="dialog"]', '[contenteditable="true"]',
  '.dir-grid', '.show-contact', '.btn', '[aria-disabled="true"]',
].join(', ')

function useJobCardClick(to: string | null) {
  const navigate = useNavigate()
  return (event: MouseEvent<HTMLElement>) => {
    if (!to || event.defaultPrevented || event.button !== 0) return
    const target = event.target
    // Ignore clicks from sheets rendered in portals.
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) return
    const control = target.closest(controls)
    if (control && event.currentTarget.contains(control)) return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && selection.toString().length > 0) return
    if (event.metaKey || event.ctrlKey) {
      window.open(to, '_blank', 'noopener')
      return
    }
    navigate(to)
  }
}

export function OpenJobArticle({ to, className = '', children, ...props }: Omit<ComponentPropsWithoutRef<'article'>, 'onClick'> & { to: string }) {
  const onClick = useJobCardClick(to)
  return <article {...props} className={className + ' job-open-card'} onClick={onClick}>{children}</article>
}

export function OpenJobRow({ to, className = '', children, ...props }: Omit<ComponentPropsWithoutRef<'div'>, 'onClick'> & { to: string | null }) {
  const onClick = useJobCardClick(to)
  return <div {...props} className={className + (to ? ' job-open-card job-open-row' : '')} onClick={onClick}>{children}</div>
}

export function JobDetailsCue() {
  return <span className="job-details-cue" aria-hidden="true">Details <span className="job-details-chevron">›</span></span>
}
