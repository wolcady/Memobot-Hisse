import { Activity, ChartNoAxesCombined, Database, Newspaper, ShieldAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { shortTime, timeText } from '../data/format'
import type { AgentEvent, AgentId, Tone } from '../data/types'
import { ToneIcon } from './ui'

export const agentVisual: Record<AgentId, { icon: LucideIcon; tone: Tone }> = {
  data: { icon: Database, tone: 'teal' },
  news: { icon: Newspaper, tone: 'purple' },
  fundamental: { icon: ChartNoAxesCombined, tone: 'blue' },
  strategy: { icon: Activity, tone: 'orange' },
  risk: { icon: ShieldAlert, tone: 'red' },
}

export function AgentEvents({ events, compact = false }: { events: AgentEvent[]; compact?: boolean }) {
  return (
    <ul className={`agent-events ${compact ? 'events-compact' : ''}`}>
      {events.map((event) => (
        <li key={event.id}>
          <ToneIcon {...agentVisual[event.agent]} size={16} />
          <div className="event-copy"><strong>{event.title}</strong><span>{event.description}</span></div>
          <time className="mono" dateTime={event.at} title={shortTime(event.at)}>{compact ? timeText(event.at) : shortTime(event.at)}</time>
        </li>
      ))}
    </ul>
  )
}
