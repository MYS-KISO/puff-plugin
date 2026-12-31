/**
 * 通用工具函数
 */

/** 把配置里的群号列表规整为字符串数组 */
export function toGroupIds(list) {
  if (list == null || list === '') return []
  const arr = Array.isArray(list) ? list : String(list).split(/[,，\s]+/)
  return [
    ...new Set(
      arr
        .filter(v => v !== null && v !== undefined)
        .map(v => String(v).trim())
        .filter(Boolean),
    ),
  ]
}

/** 把值限制为 [min, max] 内的整数，非法时返回默认值 */
export function clampInt(value, min, max, def) {
  const n = Number.parseInt(value, 10)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, n))
}

/** 判断成员/群对象是否拥有某个身份（兼容 role 与 is_xxx 两种形式） */
export function hasRole(obj, role) {
  if (!obj) return false
  if (obj.role === role) return true
  if (role === 'owner' && obj.is_owner === true) return true
  if (role === 'admin' && obj.is_admin === true) return true
  return false
}

/**
 * 判断机器人自身在群里的管理权限状态
 * @returns {'yes'|'no'|'unknown'} unknown 表示该适配器/平台没有提供权限信息
 */
export function adminState(group) {
  if (!group) return 'no'
  if (
    group.is_owner === true ||
    group.is_admin === true ||
    group.role === 'owner' ||
    group.role === 'admin'
  ) {
    return 'yes'
  }
  if (
    group.is_owner === false ||
    group.is_admin === false ||
    group.role === 'member'
  ) {
    return 'no'
  }
  return 'unknown'
}

/** 把关键词配置拆成数组 */
function splitWords(words) {
  return String(words ?? '')
    .split(/[,，|]/)
    .map(s => s.trim())
    .filter(Boolean)
}

function escapeReg(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 根据关键词配置生成匹配正则（不区分大小写，多个关键词为“或”关系） */
export function buildMatchReg(words) {
  const arr = splitWords(words)
  if (!arr.length) return /(?!)/
  return new RegExp(arr.map(escapeReg).join('|'), 'i')
}

/** 文本是否包含任意触发词（不区分大小写） */
export function containsWord(text, words) {
  const arr = splitWords(words)
  if (!arr.length) return false
  const lower = String(text).toLowerCase()
  return arr.some(w => lower.includes(w.toLowerCase()))
}

/**
 * 计算本次禁言时长的范围
 * 第 n 次（n 从 0 开始，即已有记录数）：
 *   下限 = muteBaseMin + n * muteStep
 *   上限 = muteBaseMax + n * muteStep
 * 且都限制在 [10, muteMax] 内
 * @returns {{low: number, high: number}}
 */
export function muteRange(cfg, count) {
  const baseMin = clampInt(cfg.muteBaseMin, 10, 2592000, 60)
  const baseMax = clampInt(cfg.muteBaseMax, 10, 2592000, 180)
  const step = clampInt(cfg.muteStep, 0, 86400, 60)
  const cap = clampInt(cfg.muteMax, 10, 2592000, 600)
  const n = Math.max(0, Number(count) || 0)

  let low = Math.min(baseMin + n * step, cap)
  let high = Math.min(baseMax + n * step, cap)
  if (high < low) [low, high] = [high, low]
  if (high < low) high = low
  return { low, high }
}

/** 在范围内随机一个禁言秒数 */
export function calcMuteSeconds(cfg, count) {
  const { low, high } = muteRange(cfg, count)
  return Math.floor(Math.random() * (high - low + 1)) + low
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

/** 当前时间 + sec 秒后的时间文案，如 21:35；跨天显示 03-15 21:35 */
export function formatEndTime(sec) {
  const now = Date.now()
  const end = new Date(now + Math.max(0, sec) * 1000)
  const today = new Date(now)
  const sameDay =
    end.getFullYear() === today.getFullYear() &&
    end.getMonth() === today.getMonth() &&
    end.getDate() === today.getDate()
  const hm = `${pad2(end.getHours())}:${pad2(end.getMinutes())}`
  return sameDay ? hm : `${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} ${hm}`
}

/** 时间戳格式化为 MM-DD HH:mm */
export function formatTime(ts) {
  const d = new Date(Number(ts) || 0)
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 秒数格式化为中文时长 */
export function formatDuration(sec) {
  let total = Math.max(0, Math.round(Number(sec) || 0))
  if (total < 60) return `${total} 秒`
  const m = Math.floor(total / 60)
  const s = total % 60
  if (m < 60) return s ? `${m} 分 ${s} 秒` : `${m} 分钟`
  const h = Math.floor(m / 60)
  const mm = m % 60
  let out = `${h} 小时`
  if (mm) out += `${mm} 分`
  if (s) out += `${s} 秒`
  return out
}
