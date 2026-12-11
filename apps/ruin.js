import Config from '../components/Config.js'
import store from '../components/Store.js'
import {
  buildMatchReg,
  containsWord,
  toGroupIds,
  clampInt,
  calcMuteSeconds,
  formatEndTime,
  hasRole,
} from '../components/Utils.js'

function logMark(...args) {
  globalThis.logger?.mark?.(...args)
}

function logError(...args) {
  globalThis.logger?.error?.(...args)
}

/**
 * 气鼓鼓 · 触发核心
 * 条件：在名单群内，用户发送包含触发词且文本不长的消息
 * - 回复名单群：回复「坏（气鼓鼓」
 * - 惩罚名单群：机器人有管理权限时禁言，并记录 30 天内的次数
 */
export default class PuffRuin extends plugin {
  constructor() {
    const word = Config.get('matchWord') || 'ruin'
    super({
      name: '气鼓鼓',
      dsc: `消息包含「${word}」且文本不长时气鼓鼓，必要时送进小黑屋`,
      event: 'message',
      priority: 5000,
      rule: [
        {
          reg: buildMatchReg(word),
          fnc: 'onRuin',
          log: false,
        },
      ],
    })
  }

  async onRuin() {
    const e = this.e
    const cfg = Config.all()

    // 总开关
    if (cfg.enable === false) return false
    // 只处理群聊消息
    if (!e.isGroup || !e.group_id) return false
    if (!e.msg) return false
    // 忽略机器人自己发出的消息
    if (e.user_id && String(e.user_id) === String(e.self_id)) return false

    const gid = String(e.group_id)
    const uid = String(e.user_id || '')
    if (!uid) return false

    // 群级开关（命令控制）
    if (!(await store.isGroupEnabled(gid, cfg.enable !== false))) return false

    const text = String(e.msg).trim()
    if (!text) return false
    // 忽略命令消息
    if (cfg.ignoreCommands !== false && text.startsWith('#')) return false
    // 文本不能太长
    const maxLen = clampInt(cfg.maxTextLength, 1, 200, 30)
    if ([...text].length > maxLen) return false
    // 关键词匹配（不区分大小写）
    if (!containsWord(text, cfg.matchWord)) return false

    const replyGroups = toGroupIds(cfg.replyGroup)
    const punishGroups = toGroupIds(cfg.punishGroup)
    const inReplyGroup = replyGroups.includes(gid)
    const inPunishGroup = punishGroups.includes(gid)
    if (!inReplyGroup && !inPunishGroup) return false

    // 机器人有管理权限时，自动撤回触发消息
    await this.tryRecall()

    // 冷却：同一用户在同一群短时间内只处理一次
    const cooldown = clampInt(cfg.cooldown, 0, 86400, 30)
    if (cooldown > 0 && !(await store.checkCooldown(gid, uid))) return false

    // 惩罚名单：尝试禁言
    if (inPunishGroup && cfg.punishEnable !== false) {
      const punished = await this.tryPunish(cfg, gid, uid)
      if (punished) return true
    }

    // 普通回复
    if (inReplyGroup || (inPunishGroup && cfg.punishFallbackReply !== false)) {
      const replyText = String(cfg.replyText || '坏（气鼓鼓')
      await e.reply(replyText, false, { at: !!cfg.replyAt })
      if (cooldown > 0) await store.markCooldown(gid, uid, cooldown)
      return true
    }

    return false
  }

  /** 机器人是否在本群拥有管理权限（管理员或群主） */
  botHasAdmin(group = this.e.group) {
    if (!group) return false
    return (
      group.is_owner === true ||
      group.is_admin === true ||
      hasRole(group, 'owner') ||
      hasRole(group, 'admin')
    )
  }

  /** 机器人有管理权限时，自动撤回触发消息 */
  async tryRecall() {
    const cfg = Config.all()
    if (cfg.recallEnable === false) return false

    const e = this.e
    const group = e.group
    if (!group || !e.message_id) return false
    if (!this.botHasAdmin(group)) return false

    try {
      if (typeof e.recall === 'function') {
        await e.recall()
      } else if (typeof group.recallMsg === 'function') {
        await group.recallMsg(e.message_id)
      } else {
        return false
      }
      return true
    } catch (err) {
      logError('[气鼓鼓] 撤回触发消息失败：', err)
      return false
    }
  }

  /**
   * 尝试禁言
   * @returns {Promise<boolean>} 是否已完成禁言并回复
   */
  async tryPunish(cfg, gid, uid) {
    const e = this.e
    const group = e.group
    if (!group || typeof group.muteMember !== 'function') return false

    // 机器人需要是管理员或群主
    if (!this.botHasAdmin(group)) return false

    // 获取触发者成员信息
    let member = e.member
    if (!member && typeof group.pickMember === 'function') {
      try {
        member = await group.pickMember(Number(uid))
      } catch {
        member = null
      }
    }

    const targetIsOwner = hasRole(member, 'owner')
    const targetIsAdmin = targetIsOwner || hasRole(member, 'admin')
    // 群主无法被禁言
    if (targetIsOwner) return false
    // 默认不惩罚管理员，避免无谓的失败
    if (cfg.muteSkipAdmins !== false && targetIsAdmin) return false

    const windowDays = clampInt(cfg.punishWindowDays, 1, 365, 30)
    const count = await store.countPunish(gid, uid, windowDays)
    const seconds = calcMuteSeconds(cfg, count)

    try {
      await group.muteMember(Number(uid), seconds)
    } catch (err) {
      logError(`[气鼓鼓] 禁言失败（群 ${gid}，用户 ${uid}）：`, err)
      return false
    }

    await store.addPunish(gid, uid, windowDays)

    const cooldown = clampInt(cfg.cooldown, 0, 86400, 30)
    if (cooldown > 0) await store.markCooldown(gid, uid, cooldown)

    const msg = String(cfg.punishText || '坏（气鼓鼓 在{name}的小黑屋待到{time}吧')
      .replace(/\{name\}/g, String(cfg.homeName ?? '滢'))
      .replace(/\{time\}/g, formatEndTime(seconds))
      .replace(/\{count\}/g, String(count + 1))
      .replace(/\{minutes\}/g, String(Math.ceil(seconds / 60)))

    try {
      await e.reply(msg, false, { at: !!cfg.replyAt })
    } catch (err) {
      logError('[气鼓鼓] 发送禁言提示失败：', err)
    }

    logMark(`[气鼓鼓] 群 ${gid} 用户 ${uid} 被禁言 ${seconds} 秒（30 天内第 ${count + 1} 次）`)
    return true
  }
}
