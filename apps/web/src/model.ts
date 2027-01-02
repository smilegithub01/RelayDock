import type { Translate } from './i18n'
import type { TaskCardState } from '@relaydock/protocol'

export function modelLabel(task: Pick<TaskCardState, 'actualModel' | 'model'>, t: Translate) {
  return task.actualModel || task.model || t('defaultModel')
}
