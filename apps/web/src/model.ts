import type { TaskCardState } from '@relaydock/protocol'

export const unspecifiedModel = '默认（未指定）'

export function modelLabel(task: Pick<TaskCardState, 'actualModel' | 'model'>) {
  return task.actualModel || task.model || unspecifiedModel
}
