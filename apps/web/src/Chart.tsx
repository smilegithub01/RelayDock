import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { TaskDetail } from '@relaydock/protocol'
import { time } from './shared'

export default function Chart({ history }: { history: TaskDetail['history'] }) {
  return <ResponsiveContainer width="100%" height={130} minWidth={0}>
    <LineChart data={history} margin={{ left: -32, right: 5, top: 10, bottom: 0 }}>
      <CartesianGrid stroke="var(--line)" vertical={false}/>
      <XAxis dataKey="ts" hide tickFormatter={time}/>
      <YAxis tick={{ fontSize: 11 }} stroke="var(--muted)" axisLine={false} tickLine={false}/>
      <Tooltip labelFormatter={label => time(String(label))}
        contentStyle={{ background: 'var(--canvas)', border: '1px solid var(--line)', borderRadius: 7 }}/>
      <Line dataKey="tok_per_sec" name="Tokens/s" isAnimationActive={false} stroke="var(--green)" strokeWidth={2}
        dot={history.length === 1} activeDot={{ r: 3 }}/>
    </LineChart>
  </ResponsiveContainer>
}
