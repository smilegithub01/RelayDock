import type { MessageKey } from './messages'
import { useI18n } from './i18n'
import { useId } from 'react'
import type { BotState } from '@relaydock/protocol'

const descriptions: Record<BotState, MessageKey> = {
  coder_typing: 'botTyping', courier_beam: 'botStreaming', engineer_wrench: 'botBuilding',
  analyst_clip: 'botReview', idle_sleep: 'botSleep', guardian_ok: 'botDone'
}

// Each pose uses the same chassis, with a separate prop and motion cue.
function Prop({ state }: { state: BotState }) {
  switch (state) {
    case 'coder_typing':
      return <g transform="translate(15 57)">
        <g className="typing" fill="#ecf7fa"><ellipse cx="10" cy="11" rx="6" ry="5"/><ellipse cx="35" cy="11" rx="6" ry="5"/></g>
        <path d="M0 6H42L47 25H5Z" fill="#1b2b31" strokeWidth="1.5"/>
        <path d="M3 25H57" strokeWidth="3" strokeLinecap="round"/>
        <path d="m21 12-4 3 4 3m5-6 4 3-4 3" fill="none" strokeWidth="1.7"/>
      </g>
    case 'courier_beam':
      return <g>
        <path d="M40 63 23 57" strokeWidth="9" strokeLinecap="round"/>
        <ellipse cx="22" cy="56" rx="10" ry="3" fill="#172939" strokeWidth="2"/>
        <path d="M20 54 13 25H31L24 54" fill="currentColor" opacity=".16" stroke="none"/>
        <g className="beam" fill="currentColor">
          <path d="m22 30 6 6-6 6-6-6Z"/><circle cx="12" cy="24" r="1.5"/><circle cx="30" cy="20" r="2"/>
        </g>
      </g>
    case 'engineer_wrench':
      return <g>
        <g transform="translate(9 55)" fill="#29271f" strokeWidth="1.5">
          <path d="M0 5V22C0 29 23 29 23 22V5"/>
          <ellipse cx="11.5" cy="5" rx="11.5" ry="4"/>
          <path d="M0 13C0 20 23 20 23 13" fill="none"/>
        </g>
        <path className="wrench" d="M43 68 27 45Q14 47 15 32L22 38 27 34 23 26Q37 25 33 41L49 63Q51 69 43 68" fill="currentColor"/>
      </g>
    case 'analyst_clip':
      return <g className="clipboard" transform="rotate(-12 34 63)" strokeWidth="1.6">
        <rect x="19" y="43" width="31" height="39" rx="4" fill="#2a2540"/>
        <rect x="28" y="41" width="13" height="6" rx="1.5" fill="currentColor"/>
        <path d="M26 54h17m-17 6h13m-13 6h17m-17 6h7"/>
        <circle cx="48" cy="67" r="5" fill="#e5ddff"/>
      </g>
    case 'guardian_ok':
      return <g className="shield" strokeWidth="2">
        <path d="m33 46 17 7q1 22-17 30-18-8-17-30Z" fill="#123632"/>
        <path d="m25 63 6 6 10-12" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>
      </g>
    case 'idle_sleep':
      return <g className="sleep" strokeWidth="2.7" strokeLinejoin="round" strokeLinecap="round" fill="none">
        <path d="M19 45h7l-7 7h7M9 31h9l-9 9h9M21 14h12L21 26h12"/>
      </g>
  }
}

export function Bot({ state }: { state: BotState }) {
  const { t } = useI18n()
  const id = useId()
  const sleeping = state === 'idle_sleep'
  return <svg className="bot" data-bot={state} viewBox="0 0 110 96" role="img" aria-label={t(descriptions[state])}>
    <defs>
      <linearGradient id={id} x1="0" x2=".45" y1="0" y2="1">
        <stop stopColor="#fff"/><stop offset=".58" stopColor="#d1dbe7"/><stop offset="1" stopColor="#77849a"/>
      </linearGradient>
    </defs>
    <ellipse cx="59" cy="86" rx="37" ry="4" fill="currentColor" opacity=".13"/>
    <g className="chassis" fill={`url(#${id})`} stroke="#10151f" strokeWidth="1.5" strokeLinejoin="round">
      <rect x="47" y="72" width="15" height="12" rx="5"/>
      <rect x="69" y="72" width="15" height="12" rx="5"/>
      <path d="M48 47H82L84 67Q84 78 73 78H55Q45 78 45 68Z"/>
      <rect x="54" y="58" width="19" height="11" rx="4" fill="#1c2433"/>
      <path d="M59 63h9" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/>
      <rect transform="rotate(-17 86 64)" x="80" y="54" width="13" height="21" rx="6"/>
      <g transform={sleeping ? 'rotate(-10 60 40) translate(0 5)' : 'rotate(4 60 40)'}>
        <path d="M67 19V9" stroke="#a2afbf" strokeWidth="3"/>
        <circle cx="67" cy="8" r="4" fill="currentColor"/>
        <rect x="32" y="27" width="68" height="19" rx="7" fill="currentColor"/>
        <rect x="36" y="15" width="59" height="40" rx="16"/>
        <rect x="40" y="22" width="48" height="28" rx="12" fill="#101928"/>
        <path d="M45 33Q46 26 55 26H73" stroke="white" opacity=".16" fill="none"/>
        <g stroke="currentColor" strokeWidth="4" strokeLinecap="round" fill="none">
          {sleeping ? <path d="M49 37q4 4 8 0m10 0q4 4 8 0"/> :
            <path className="eyes" d="M53 33v6m18-6v6"/>}
        </g>
        {!sleeping && <path d="M59 41q3 3 6 0" stroke="currentColor" strokeLinecap="round" fill="none"/>}
      </g>
    </g>
    <g stroke="currentColor"><Prop state={state}/></g>
  </svg>
}
