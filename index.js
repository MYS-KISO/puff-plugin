import PuffRuin from './apps/ruin.js'
import PuffCommand from './apps/command.js'
import PuffBroadcast from './apps/broadcast.js'

/**
 * 气鼓鼓（puff-plugin）
 * - PuffRuin：检测「ruin」短消息，回复「坏（气鼓鼓」，在惩罚群里随机禁言
 * - PuffCommand：开关、状态、记录查询等命令
 */
export const apps = {
  PuffRuin,
  PuffCommand,
  PuffBroadcast,
}
