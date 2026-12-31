import Config from '../components/Config.js'
import store from '../components/Store.js'
import {
  toGroupIds,
  clampInt,
  muteRange,
  formatTime,
  formatDuration,
  hasRole,
} from '../components/Utils.js'

/**
 * 气鼓鼓 · 命令
 * #气鼓鼓帮助 / 状态 / 开启 / 关闭 / 记录 / 全局开启 / 全局关闭
 */
export default class PuffCommand extends plugin {
  constructor() {
    super({
      name: '气鼓鼓-设置',
      dsc: '气鼓鼓插件：开关、状态与禁言记录查询',
      event: 'message',
      priority: 4900,
      rule: [
        {
          reg: '^#?气鼓鼓帮助$',
          fnc: 'help',
        },
        {
          reg: '^#?气鼓鼓状态$',
          fnc: 'status',
        },
        {
          reg: '^#?气鼓鼓开启$',
          fnc: 'switchOn',
        },
        {
          reg: '^#?气鼓鼓关闭$',
          fnc: 'switchOff',
        },
        {
          reg: '^#?气鼓鼓记录$',
          fnc: 'record',
        },
        {
          reg: '^#?气鼓鼓全局(开启|关闭)$',
          fnc: 'globalSwitch',
          permission: 'master',
        },
      ],
    })
  }

  /** 当前用户是否有本群管理权限 */
  canManage() {
    const e = this.e
    return !!(
      e.isMaster ||
      hasRole(e.member, 'owner') ||
      hasRole(e.member, 'admin')
    )
  }

  /** 机器人当前在本群的身份描述 */
  botPrivilege() {
    const group = this.e.group
    if (!group) return '未知'
    if (group.is_owner === true) return '群主（可以禁言）'
    if (group.is_admin === true) return '管理员（可以禁言）'
    return '普通成员（无法禁言）'
  }

  async switchOn() {
    return this.setGroupSwitch(true)
  }

  async switchOff() {
    return this.setGroupSwitch(false)
  }

  async setGroupSwitch(on) {
    const e = this.e
    if (!e.isGroup) return e.reply('请在群聊中使用这个命令哦~')
    if (!this.canManage()) return e.reply('需要群主或管理员权限才能开关本群的气鼓鼓~')

    const gid = String(e.group_id)
    await store.setGroupEnabled(gid, on)

    const cfg = Config.all()
    const inReply = toGroupIds(cfg.replyGroup).includes(gid)
    const inPunish = toGroupIds(cfg.punishGroup).includes(gid)

    let tip = on ? '好~ 本群的气鼓鼓已经开启' : '好~ 本群的气鼓鼓已经关闭'
    if (on && !inReply && !inPunish) {
      tip += '\n不过本群还没有进入回复名单或惩罚名单，可以到锅巴面板中添加~'
    }
    return e.reply(tip)
  }

  async status() {
    const e = this.e
    if (!e.isGroup) return e.reply('请在群聊中使用这个命令哦~')

    const cfg = Config.all()
    const gid = String(e.group_id)
    const uid = String(e.user_id)
    const replyGroups = toGroupIds(cfg.replyGroup)
    const punishGroups = toGroupIds(cfg.punishGroup)
    const groupSwitch = await store.getGroupEnabled(gid)
    const groupEnabled = groupSwitch === null ? cfg.enable !== false : groupSwitch === '1'
    const windowDays = clampInt(cfg.punishWindowDays, 1, 365, 30)
    const myCount = await store.countPunish(gid, uid, windowDays)
    const { low, high } = muteRange(cfg, myCount)

    const lines = [
      '【气鼓鼓 · 本群状态】',
      `总开关（锅巴）：${cfg.enable === false ? '关闭' : '开启'}`,
      `本群开关（命令）：${groupEnabled ? '开启' : '关闭'}${groupSwitch === null ? '（跟随总开关）' : ''}`,
      `回复名单：${replyGroups.includes(gid) ? '在名单内' : '不在名单内'}`,
      `惩罚名单：${punishGroups.includes(gid) ? '在名单内' : '不在名单内'}`,
      `机器人权限：${this.botPrivilege()}`,
      `撤回触发消息：${cfg.recallEnable === false ? '关闭' : '开启（需机器人有管理权限）'}`,
      `触发词：${cfg.matchWord}（长度 ≤ ${clampInt(cfg.maxTextLength, 1, 200, 30)} 字，冷却 ${clampInt(cfg.cooldown, 0, 86400, 30)} 秒）`,
      `我在本群的记录：${myCount} 次`,
    ]
    if (myCount > 0) {
      lines.push(`若再次触发，禁言 ${formatDuration(low)} ~ ${formatDuration(high)}`)
    }
    return e.reply(lines.join('\n'))
  }

  async record() {
    const e = this.e
    if (!e.isGroup) return e.reply('请在群聊中使用这个命令哦~')

    const cfg = Config.all()
    const gid = String(e.group_id)
    const myUid = String(e.user_id)
    const target = e.at ? String(e.at) : myUid
    const isSelf = target === myUid

    if (!isSelf && !this.canManage()) {
      return e.reply('只有群主或管理员才能查看别人的记录哦~')
    }
    if (target === String(e.self_id)) {
      return e.reply('我这么乖，是不会被关进小黑屋的！')
    }

    const windowDays = clampInt(cfg.punishWindowDays, 1, 365, 30)
    const records = await store.listPunish(gid, target, windowDays)
    const who = isSelf ? '你' : `用户 ${target}`

    if (!records.length) {
      return e.reply(`${who}最近 ${windowDays} 天没有被关进小黑屋哦~`)
    }

    const { low, high } = muteRange(cfg, records.length)
    const oldest = records[0]
    const expireAt = oldest + windowDays * 86400000
    const lines = [
      '【气鼓鼓 · 小黑屋记录】',
      `${who}最近 ${windowDays} 天被关进小黑屋：${records.length} 次`,
      `最早一次记录：${formatTime(oldest)}`,
      `该记录将在 ${formatTime(expireAt)} 失效（到期后次数 -1）`,
      `若再次触发，禁言 ${formatDuration(low)} ~ ${formatDuration(high)}`,
    ]
    return e.reply(lines.join('\n'))
  }

  async globalSwitch() {
    const e = this.e
    const on = String(e.msg || '').includes('开启')
    Config.set('enable', on)
    return e.reply(
      on
        ? '好~ 气鼓鼓全局功能已开启'
        : '好~ 气鼓鼓全局功能已关闭（所有群都听不到气鼓鼓了）',
    )
  }

  async help() {
    const e = this.e
    const cfg = Config.all()
    const word = cfg.matchWord || 'ruin'
    const maxLen = clampInt(cfg.maxTextLength, 1, 200, 30)
    const maxMute = formatDuration(clampInt(cfg.muteMax, 10, 2592000, 600))
    const windowDays = clampInt(cfg.punishWindowDays, 1, 365, 30)

    const lines = [
      '【气鼓鼓 · 使用帮助】',
      `触发：在「回复名单」的群里，发送包含「${word}」且不超过 ${maxLen} 字的短消息，我会回一句「${cfg.replyText || '坏（气鼓鼓'}」`,
      `惩罚：在「惩罚名单」的群里（需要我是管理员），同样的消息会被随机禁言；${windowDays} 天内次数越多禁言越久，单次不超过 ${maxMute}，每条记录满 ${windowDays} 天自动失效（次数 -1）`,
      `撤回：我在群里有管理权限时，触发的消息会被自动撤回${cfg.recallEnable === false ? '（当前已关闭）' : ''}`,
      '',
      '命令：',
      '#气鼓鼓帮助 —— 查看本帮助',
      '#气鼓鼓状态 —— 查看本群功能状态',
      '#气鼓鼓开启 / #气鼓鼓关闭 —— 开关本群功能（群主或管理员）',
      '#气鼓鼓记录 [@某人] —— 查看小黑屋记录',
      '#气鼓鼓全局开启 / #气鼓鼓全局关闭 —— 主人开关全局功能',
      ...(e.isMaster ? ['#气鼓鼓群发帮助 —— 立即或定时发送图文'] : []),
      '',
      '配置：锅巴 → 插件 → 气鼓鼓，或 config/config/puff.yaml',
    ]
    return e.reply(lines.join('\n'))
  }
}
