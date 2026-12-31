import PuffRuin from './apps/ruin.js'
import PuffCommand from './apps/command.js'
import PuffBroadcast from './apps/broadcast.js'
import PuffProfile from './apps/profile.js'

/**
 * 气鼓鼓（puff-plugin）
 * - PuffRuin：检测「ruin」短消息，回复「坏（气鼓鼓」，在惩罚群里随机禁言
 * - PuffCommand：开关、状态、记录查询等命令
 * - PuffBroadcast：主人群发（立即 / 定时），任务列表与历史
 * - PuffProfile：管理员权限下定时修改群名和群简介
 */
export const apps = {
  PuffRuin,
  PuffCommand,
  PuffBroadcast,
  PuffProfile,
}
