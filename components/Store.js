/**
 * 数据存储：群级开关、触发冷却、禁言记录
 *
 * 优先使用 Yunzai 全局 Redis；Redis 不可用时自动降级为进程内存，
 * 保证插件不会因为存储异常而完全失效。
 * 禁言记录采用「滑动窗口」：每条记录保存 punishWindowDays 天，
 * 到期自动失效，从而等价于「满 30 天本月次数 -1」。
 */

const PREFIX = 'Yz:puff-plugin'
const DAY = 24 * 60 * 60 * 1000
const REDIS_RETRY_MS = 60 * 1000

function logError(...args) {
  globalThis.logger?.error?.(...args)
}

class Store {
  constructor() {
    /** 群开关（降级用）：gid -> '1' | '0' */
    this.memSwitch = new Map()
    /** 禁言记录（降级用）：`gid:uid` -> [时间戳] */
    this.memPunish = new Map()
    /** 冷却（降级用）：key -> 过期时间戳 */
    this.memCd = new Map()
    /** Redis 故障后的重试时间 */
    this.redisRetryAt = 0
  }

  get redis() {
    const r = globalThis.redis
    return r && typeof r.get === 'function' ? r : null
  }

  canUseRedis() {
    return !!this.redis && Date.now() >= this.redisRetryAt
  }

  /** 优先 Redis，失败时降级到内存 */
  async useRedis(fn, fallback) {
    const redis = this.redis
    if (redis && this.canUseRedis()) {
      try {
        return await fn(redis)
      } catch (err) {
        this.redisRetryAt = Date.now() + REDIS_RETRY_MS
        logError('[气鼓鼓] Redis 读写失败，暂时使用内存记录：', err)
      }
    }
    return await fallback()
  }

  // ---------------- 群级开关 ----------------

  /**
   * 读取群级开关
   * @returns {Promise<'1'|'0'|null>} null 表示未单独设置
   */
  async getGroupEnabled(gid) {
    const key = `${PREFIX}:group:${gid}:enable`
    return this.useRedis(
      async redis => redis.get(key),
      () => this.memSwitch.get(String(gid)) ?? null,
    )
  }

  /** 设置群级开关 */
  async setGroupEnabled(gid, enabled) {
    const key = `${PREFIX}:group:${gid}:enable`
    const value = enabled ? '1' : '0'
    this.memSwitch.set(String(gid), value)
    await this.useRedis(
      async redis => {
        await redis.set(key, value)
        return true
      },
      () => true,
    )
    return value
  }

  /**
   * 本群功能是否启用（群级未设置时跟随总开关）
   * @param {string} gid
   * @param {boolean} globalEnable 总开关
   */
  async isGroupEnabled(gid, globalEnable) {
    const value = await this.getGroupEnabled(gid)
    if (value === null || value === undefined) return globalEnable !== false
    return value === '1' || value === 1 || value === true
  }

  // ---------------- 触发冷却 ----------------

  /** 是否已过冷却（true = 可以触发） */
  async checkCooldown(gid, uid) {
    const key = `${PREFIX}:cd:${gid}:${uid}`
    const value = await this.useRedis(
      async redis => redis.get(key),
      () => {
        const expireAt = this.memCd.get(key)
        if (!expireAt) return null
        if (expireAt <= Date.now()) {
          this.memCd.delete(key)
          return null
        }
        return '1'
      },
    )
    return !value
  }

  /** 标记冷却 */
  async markCooldown(gid, uid, seconds) {
    const key = `${PREFIX}:cd:${gid}:${uid}`
    const sec = Math.max(1, Math.round(Number(seconds) || 1))
    this.memCd.set(key, Date.now() + sec * 1000)
    await this.useRedis(
      async redis => {
        await redis.set(key, '1', { EX: sec })
        return true
      },
      () => true,
    )
  }

  // ---------------- 禁言记录 ----------------

  getMemPunish(key) {
    return this.memPunish.get(key) || []
  }

  setMemPunish(key, arr) {
    if (arr.length) this.memPunish.set(key, arr)
    else this.memPunish.delete(key)
  }

  /** 清理过期记录并返回窗口内记录数 */
  async countPunish(gid, uid, windowDays, now = Date.now()) {
    const key = `${PREFIX}:punish:${gid}:${uid}`
    const min = now - windowDays * DAY
    return this.useRedis(
      async redis => {
        await redis.zRemRangeByScore(key, '0', String(min))
        return Number(await redis.zCard(key)) || 0
      },
      () => {
        const arr = this.getMemPunish(key).filter(ts => ts >= min)
        this.setMemPunish(key, arr)
        return arr.length
      },
    )
  }

  /** 新增一条惩罚记录，返回窗口内记录数 */
  async addPunish(gid, uid, windowDays, now = Date.now()) {
    const key = `${PREFIX}:punish:${gid}:${uid}`
    const min = now - windowDays * DAY
    await this.useRedis(
      async redis => {
        await redis.zAdd(key, {
          score: now,
          value: `${now}-${Math.random().toString(36).slice(2, 8)}`,
        })
        await redis.expire(key, windowDays * 86400 + 60)
        return true
      },
      () => true,
    )
    const arr = this.getMemPunish(key).filter(ts => ts >= min)
    arr.push(now)
    this.setMemPunish(key, arr)
    return arr.length
  }

  /** 获取窗口内所有记录的时间戳（升序） */
  async listPunish(gid, uid, windowDays, now = Date.now()) {
    const key = `${PREFIX}:punish:${gid}:${uid}`
    const min = now - windowDays * DAY
    return this.useRedis(
      async redis => {
        await redis.zRemRangeByScore(key, '0', String(min))
        const items = await redis.zRangeWithScores(key, 0, -1)
        return (items || [])
          .map(item => Number(item.score))
          .filter(ts => Number.isFinite(ts) && ts >= min)
          .sort((a, b) => a - b)
      },
      () => this.getMemPunish(key).filter(ts => ts >= min).sort((a, b) => a - b),
    )
  }
}

export default new Store()
