import fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import Config, { PLUGIN_PATH } from '../components/Config.js'
import { clampInt, toGroupIds, adminState } from '../components/Utils.js'

const dir = PLUGIN_PATH + '/data/broadcast'
const help = [
  '#气鼓鼓群发 白名单 公告内容',
  '#气鼓鼓群发 黑名单 定时 20:30 公告内容',
  '#气鼓鼓群发 白名单 定时 2030-05-01 09:00 公告内容',
  '格式：白名单/黑名单 后跟正文；定时任务在正文前加「定时 [YYYY-MM-DD] HH:mm[:ss]」，',
  '不写日期时取下一次该时刻；时间支持 9:00、09:00、20:30:00，日期支持 - / . 分隔。',
  '可同发图片或引用图片。仅引用时可转发原文，附文字则替换原文。',
  '锅巴设置名单（支持 QQ 群、KOOK、微信、Satori 频道等多平台群，取决于当前适配器）。',
  '目标群从所有已连接 bot 的群/频道里筛选，不限于发命令时的那个平台账号。',
  '白名单只发所选群，黑名单发给其余所有群。空名单停发。',
  '按服务器时间执行一次，每 10 秒检查任务，实际发送时间受排队影响。',
  '',
  '管理定时任务：',
  '#气鼓鼓群发 列表 —— 查看待处理的定时任务',
  '#气鼓鼓群发 历史 —— 查看最近的群发历史',
  '#气鼓鼓群发 取消 1 —— 取消第 1 个待处理任务（编号见列表）',
  '#气鼓鼓群资料 帮助 —— 定时修改群名 / 群简介（需要机器人是群管理）',
].join('\n')

/** 把全角数字/冒号/斜杠/点转为半角（1:1 字符替换，不改变长度） */
function normalizeTimeStr(str) {
  return String(str)
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/：/g, ':')
    .replace(/／/g, '/')
    .replace(/．/g, '.')
}

/**
 * 解析「定时 [日期] 时间 [正文]」或普通正文
 * @returns {{text: string, at?: number}|undefined} at 为计划时间戳（毫秒）
 */
function parseSchedule(body, now) {
  // 立即发送 / 定时发送
  if (!body.startsWith('定时')) {
    return { text: body.replace(/^立即(?:\s+|$)/, ''), at: undefined }
  }

  const time = normalizeTimeStr(body).match(
    /^定时\s*(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s+([\s\S]*))?$/,
  )
  if (!time) return
  const [, y, mo, d, hh, mm, ss, rest = ''] = time

  const hour = +hh
  const minute = +mm
  const second = +(ss || 0)
  if (hour > 23 || minute > 59 || second > 59) return

  // 正文保持原文（normalize 是 1:1 替换，长度一致，取末尾即可）
  const text = rest ? body.slice(body.length - rest.length) : ''

  const at = new Date(now)
  if (y) {
    const year = +y
    const month = +mo
    const day = +d
    if (month < 1 || month > 12 || day < 1 || day > 31) return
    at.setFullYear(year, month - 1, day)
    at.setHours(hour, minute, second, 0)
    if (at.getFullYear() !== year || at.getMonth() !== month - 1 || at.getDate() !== day) return
    if (at <= now) return
  } else {
    at.setHours(hour, minute, second, 0)
    if (at <= now) at.setDate(at.getDate() + 1)
  }
  return { text, at: +at }
}

export function parseCommand(msg, now = new Date()) {
  const match = String(msg ?? '').trim().match(/^#?气鼓鼓群发\s*(白名单|黑名单)(?:\s+([\s\S]*))?$/)
  if (!match) return
  const white = match[1] === '白名单'
  const s = parseSchedule(match[2] || '', now)
  if (!s) return
  return { white, body: s.text, at: s.at }
}

/**
 * 解析「改群名 / 改群简介」命令
 * #气鼓鼓群资料 改名 [定时 时间] 新群名
 * #气鼓鼓群资料 简介 [定时 时间] 新简介
 * @returns {{field: 'name'|'memo', text: string, at?: number}|undefined}
 */
export function parseProfileCommand(msg, now = new Date()) {
  const match = String(msg ?? '').trim().match(/^#?气鼓鼓群资料\s*(改名|简介)(?:\s+([\s\S]*))?$/)
  if (!match) return
  const field = match[1] === '改名' ? 'name' : 'memo'
  const s = parseSchedule(match[2] || '', now)
  if (!s) return
  return { field, text: s.text.trim(), at: s.at }
}

/** 所有已连接 bot 的群/频道列表（跨平台、跨账号） */
function allGroupKeys(bot) {
  const B = globalThis.Bot
  if (typeof B?.getGroupMap === 'function') {
    const keys = [...B.getGroupMap().keys()]
    if (keys.length) return keys
  }
  if (typeof B?.getGroupList === 'function') {
    const keys = B.getGroupList()
    if (Array.isArray(keys) && keys.length) return keys
  }
  return [...(bot?.gl?.keys() || [])]
}

export function targets(bot, white) {
  const ids = new Set(toGroupIds(Config.get(white ? 'broadcastWhite' : 'broadcastBlack')))
  if (!ids.size || [...ids].some(id => !/^[^\s,，]+$/.test(id))) return []
  // 从所有已连接的 bot 汇总群/频道（跨平台，如 QQ 群 + KOOK/微信/Satori 频道）
  const keys = allGroupKeys(bot)
  return [...new Set(keys)].filter(id => String(id).trim() && ids.has(String(id)) === white)
}

/** 各适配器返回结构不同：false / {status:'failed'} / {error} 视为失败 */
function apiFailed(res) {
  return res === false || res?.status === 'failed' || !!res?.error
}

/**
 * 修改群资料（群名 / 群简介）
 * @param {string|number} groupId 群/频道 ID
 * @param {'name'|'memo'} field 要修改的字段
 * @param {string} text 新内容
 * @returns {Promise<{ok: boolean, message: string}>}
 */
export async function applyGroupProfile(groupId, field, text) {
  const B = globalThis.Bot
  const group = typeof B?.pickGroup === 'function' ? B.pickGroup(groupId, true) : null
  if (!group || typeof group !== 'object') {
    return { ok: false, message: '找不到这个群（机器人可能已经退群）' }
  }

  // 机器人需要有管理权限；部分平台（如 Satori）无法本地判断，则直接尝试让平台判定
  if (adminState(group) === 'no') {
    return { ok: false, message: '机器人在这个群不是管理员或群主，不能修改群资料' }
  }

  const bot = group.bot || B
  const sendApi = typeof bot?.sendApi === 'function' ? bot.sendApi.bind(bot) : null

  if (field === 'name') {
    if (typeof group.setName === 'function') {
      try {
        await group.setName(text)
        return { ok: true, message: `群名已改为「${text}」` }
      } catch (err) {
        return { ok: false, message: '修改群名失败：' + (err?.message || err) }
      }
    }
    if (sendApi) {
      // Satori 等协议：频道改名
      if (bot.platform === 'satori' || group.channel_id) {
        try {
          const res = await sendApi('channel.update', {
            channel_id: String(group.channel_id || groupId),
            name: text,
          })
          if (!apiFailed(res)) return { ok: true, message: `群名已改为「${text}」` }
        } catch {
          // 继续尝试 OneBot 方式
        }
      }
      try {
        const res = await sendApi('set_group_name', {
          group_id: /^\d+$/.test(String(groupId)) ? Number(groupId) : groupId,
          group_name: text,
        })
        if (!apiFailed(res)) return { ok: true, message: `群名已改为「${text}」` }
      } catch (err) {
        return { ok: false, message: '修改群名失败：' + (err?.message || err) }
      }
    }
    return { ok: false, message: '当前适配器/协议端不支持修改群名' }
  }

  // 群简介：先找适配器提供的方法
  for (const fn of ['setMemo', 'setIntro', 'setDescription', 'setGroupMemo', 'setGroupDescription']) {
    if (typeof group[fn] === 'function') {
      try {
        await group[fn](text)
        return { ok: true, message: '群简介已更新' }
      } catch (err) {
        return { ok: false, message: '修改群简介失败：' + (err?.message || err) }
      }
    }
  }
  // 再尝试 OneBot 协议端扩展接口 set_group_memo
  if (sendApi) {
    try {
      const res = await sendApi('set_group_memo', {
        group_id: String(groupId),
        memo: text,
        group_memo: text,
        content: text,
      })
      if (!apiFailed(res)) return { ok: true, message: '群简介已更新' }
    } catch {}
  }
  return {
    ok: false,
    message: '当前协议端/适配器不支持修改群简介（OneBot 标准没有该接口，需协议端实现 set_group_memo）',
  }
}

/** 创建「定时修改群资料」任务 */
export async function addProfileTask(e, cmd) {
  await fs.mkdir(dir, { recursive: true })
  const path = dir + '/' + cmd.at + '-' + randomUUID()
  const job = {
    kind: 'profile',
    field: cmd.field,
    text: cmd.text,
    group: String(e.group_id),
    self: e.self_id,
    owner: e.user_id,
  }
  await fs.writeFile(path, JSON.stringify(job))
  await fs.rename(path, path + '.json')
  return path + '.json'
}

async function content(e, cmd) {
  const quoted = e.getReply ? await e.getReply() : e.source && await (e.group || e.friend).getMsg(e.source.message_id)
  const parts = quoted?.message || []
  const images = list => list.filter(p => p.type === 'image').map(p => p.url || p.file)
  const own = images(e.message || [])
  const files = [...images(parts), ...(own.length ? own : e.img || [])]
  const text = cmd.body || (!files.length && parts.filter(p => p.type === 'text').map(p => p.text).join('')) || ''
  if ((e.getReply || e.source || e.reply_id) && !parts.length) throw Error('引用读取失败')
  const pics = []
  for (const file of files) {
    if (!file) throw Error('图片读取失败')
    if (!cmd.at) {
      pics.push(file)
      continue
    }
    if (Buffer.isBuffer(file)) pics.push('base64://' + file.toString('base64'))
    else if (file.startsWith('base64://')) pics.push(file)
    else {
      if (!/^https?:\/\//.test(file)) throw Error('图片地址不可用')
      const res = await fetch(file, { signal: AbortSignal.timeout(20000) })
      if (!res.ok) throw Error('图片下载失败')
      pics.push('base64://' + Buffer.from(await res.arrayBuffer()).toString('base64'))
    }
  }
  return { text, pics }
}

// 同一账号的立即和定时任务共用发送间隔，包括上次发送失败的情况。
const queues = new WeakMap()
function sendOne(id, msg) {
  const B = globalThis.Bot
  const previous = queues.get(B) || Promise.resolve(0)
  const result = previous.then(async next => {
    const wait = next - Date.now()
    if (wait > 0) await delay(wait)
    // 用全局路由：按群/频道 ID 自动找到所属平台的 bot
    return B.pickGroup(id).sendMsg(msg)
  })
  function nextTime() {
    const a = clampInt(Config.get('broadcastMin'), 1, 3600, 5)
    const b = clampInt(Config.get('broadcastMax'), 1, 3600, 15)
    return Date.now() + Math.round(1000 * (Math.min(a, b) + Math.random() * Math.abs(a - b)))
  }
  queues.set(B, result.then(nextTime, nextTime))
  return result
}

async function send(groups, job) {
  let ok = 0
  const known = new Set(allGroupKeys().map(String))
  for (const id of groups) {
    if (!known.has(String(id))) {
      logger.error('[气鼓鼓] 群发目标不在当前群列表，跳过', id)
      continue
    }
    try {
      const msg = job.text ? [job.text] : []
      for (const pic of job.pics) msg.push(segment.image(pic.startsWith?.('base64://') ? Buffer.from(pic.slice(9), 'base64') : pic))
      const result = await sendOne(id, msg)
      // 各适配器返回结构不同：false / {status:'failed'} / {error} 视为失败，其余视为成功
      if (result !== false && result?.status !== 'failed' && !result?.error) ok++
    } catch (err) {
      logger.error('[气鼓鼓] 群发失败', id, err.message)
    }
  }
  return '群发完成，成功 ' + ok + ' 群，失败 ' + (groups.length - ok) + ' 群'
}

// ---------------- 定时任务管理 ----------------

const historyFile = PLUGIN_PATH + '/data/broadcast-history.json'
const HISTORY_LIMIT = 100
const STATUS_TEXT = { done: '已完成', skipped: '已跳过', cancelled: '已取消', failed: '失败' }

function pad2(n) {
  return String(n).padStart(2, '0')
}

function formatAt(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 读取待处理的定时任务（按计划时间升序） */
async function listTasks() {
  const names = await fs.readdir(dir).catch(() => [])
  const tasks = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const at = Number(name.split('-')[0])
    if (!Number.isFinite(at)) continue
    try {
      const job = JSON.parse(await fs.readFile(dir + '/' + name, 'utf8'))
      tasks.push({ name, at, path: dir + '/' + name, job })
    } catch {}
  }
  tasks.sort((a, b) => a.at - b.at)
  return tasks
}

async function readHistory() {
  try {
    const list = JSON.parse(await fs.readFile(historyFile, 'utf8'))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

async function addHistory(entry) {
  try {
    const list = await readHistory()
    list.unshift({ doneAt: Date.now(), ...entry })
    await fs.mkdir(PLUGIN_PATH + '/data', { recursive: true })
    await fs.writeFile(historyFile, JSON.stringify(list.slice(0, HISTORY_LIMIT), null, 2))
  } catch (err) {
    logger.error('[气鼓鼓] 写入群发历史失败', err.message)
  }
}

/** 任务/历史的简短内容描述 */
function jobBrief(job) {
  const text = String(job?.text || '').replace(/\s+/g, ' ').slice(0, 20)
  const pics = Array.isArray(job?.pics) ? job.pics.length : Number(job?.pics) || 0
  return [text ? `内容：${text}` : '', pics ? `图片 ${pics} 张` : ''].filter(Boolean).join('，') || '（无内容）'
}

/** 定时任务类型文案 */
function jobKindText(job) {
  if (job?.kind === 'profile') return job.field === 'name' ? '改群名' : '改群简介'
  return '群发'
}

async function taskListReply() {
  const tasks = await listTasks()
  if (!tasks.length) return '当前没有待处理的定时任务~'
  const lines = ['【气鼓鼓 · 定时任务】']
  tasks.forEach((t, i) => {
    const count = t.job?.kind === 'profile' ? 1 : t.job?.groups?.length || 0
    lines.push(`${i + 1}. ${formatAt(t.at)} | ${jobKindText(t.job)} | ${count} 个群 | ${jobBrief(t.job)}`)
  })
  lines.push(`共 ${tasks.length} 个；取消命令：#气鼓鼓群发 取消 序号`)
  return lines.join('\n')
}

async function historyReply() {
  const list = await readHistory()
  if (!list.length) return '还没有群发历史~'
  const lines = ['【气鼓鼓 · 群发历史】']
  list.slice(0, 10).forEach((h, i) => {
    const tail = h.report || h.error || ''
    lines.push(
      `${i + 1}. [${STATUS_TEXT[h.status] || h.status}] 计划 ${formatAt(h.at)} | ${jobKindText(h)} | ${jobBrief(h)}${tail ? ' | ' + tail : ''}`,
    )
  })
  lines.push(`共 ${list.length} 条记录，最多保留 ${HISTORY_LIMIT} 条`)
  return lines.join('\n')
}

async function cancelTask(index) {
  const tasks = await listTasks()
  const task = tasks[index - 1]
  if (!task) return '没有找到这个编号的定时任务，请先发送 #气鼓鼓群发 列表 查看当前任务~'
  try {
    await fs.unlink(task.path)
  } catch (err) {
    return '取消失败：' + (err.message || err)
  }
  await addHistory({
    status: 'cancelled',
    at: task.at,
    kind: task.job?.kind || 'broadcast',
    field: task.job?.field,
    text: task.job?.text,
    pics: task.job?.pics?.length || 0,
    groups: task.job?.kind === 'profile' ? 1 : task.job?.groups?.length || 0,
    owner: task.job?.owner,
    self: task.job?.self,
  })
  return `已取消第 ${index} 个定时任务（${formatAt(task.at)}）`
}

/** 通知发起人；发起 bot 不在线时跳过通知，不影响已完成的执行 */
async function notifyOwner(job, report) {
  const ownerBot = globalThis.Bot?.[job.self]
  if (!ownerBot?.pickFriend) return
  try {
    await ownerBot.pickFriend(job.owner).sendMsg(report)
  } catch (err) {
    logger.error('[气鼓鼓] 定时任务结果通知失败', err.message)
  }
}

async function runDue() {
  const tasks = await listTasks()
  for (const task of tasks) {
    if (task.at > Date.now()) continue
    const path = task.path
    try {
      const job = task.job

      // ---------- 定时修改群资料 ----------
      if (job.kind === 'profile') {
        await fs.rename(path, path + '.running')
        const result = await applyGroupProfile(String(job.group), job.field, job.text)
        await fs.unlink(path + '.running')
        const report = result.message || (result.ok ? '群资料已更新' : '群资料修改失败')
        await addHistory({
          status: result.ok ? 'done' : 'failed',
          at: task.at,
          kind: 'profile',
          field: job.field,
          text: job.text,
          groups: 1,
          owner: job.owner,
          self: job.self,
          report,
          error: result.ok ? undefined : report,
        })
        await notifyOwner(job, report)
        continue
      }

      // ---------- 定时群发 ----------
      // 只要任意已连接 bot 还有群列表就尝试执行（跨平台/跨账号）
      if (!allGroupKeys().length) continue
      const allowed = new Set(targets(globalThis.Bot, job.white).map(String))
      const groups = job.groups.filter(id => allowed.has(String(id)))
      await fs.rename(path, path + '.running')
      const report = groups.length ? await send(groups, job) : '定时群发已跳过，没有符合名单的群'
      await fs.unlink(path + '.running')
      await addHistory({
        status: groups.length ? 'done' : 'skipped',
        at: task.at,
        text: job.text,
        pics: job.pics?.length || 0,
        groups: job.groups?.length || 0,
        sent: groups.length,
        owner: job.owner,
        self: job.self,
        report,
      })
      await notifyOwner(job, report)
    } catch (err) {
      if (err.code !== 'ENOENT') {
        logger.error('[气鼓鼓] 定时任务异常', err.message)
        await addHistory({
          status: 'failed',
          at: task.at,
          kind: task.job?.kind || 'broadcast',
          field: task.job?.field,
          text: task.job?.text,
          pics: task.job?.pics?.length || 0,
          groups: task.job?.kind === 'profile' ? 1 : task.job?.groups?.length || 0,
          owner: task.job?.owner,
          self: task.job?.self,
          error: err.message,
        })
      }
    }
  }
}

export default class PuffBroadcast extends plugin {
  constructor() {
    super({
      name: '气鼓鼓-群发',
      event: 'message',
      priority: 4890,
      rule: [{ reg: '^#?气鼓鼓群发', fnc: 'broadcast', permission: 'master' }],
    })
    this.task = { name: '气鼓鼓定时群发', cron: '*/10 * * * * *', fnc: runDue, log: false }
  }

  async broadcast() {
    const e = this.e
    if (!e.isMaster) return false
    const raw = String(e.msg || '').trim()
    const rest = raw.replace(/^#?气鼓鼓群发/, '').trim()

    // 管理子命令：列表 / 历史 / 取消
    if (/^(列表|任务)$/.test(rest)) return e.reply(await taskListReply())
    if (/^历史$/.test(rest)) return e.reply(await historyReply())
    const cancel = rest.match(/^取消\s*(\d+)$/)
    if (cancel) return e.reply(await cancelTask(Number(cancel[1])))

    const cmd = parseCommand(raw)
    if (!cmd) {
      if (!rest || /^帮助$/.test(rest)) return e.reply(help)
      return e.reply(['格式不太对哦～ 请按下面的格式来：', help].join('\n'))
    }
    const bot = e.bot || Bot[e.self_id]
    const groups = targets(bot, cmd.white)
    if (!groups.length) return e.reply('名单为空、群号无效或没有可发送的群，请检查锅巴群发设置')
    let job
    try {
      job = await content(e, cmd)
      if (!job.text.trim() && !job.pics.length) {
        return e.reply('没有找到要发送的内容：请在命令后附上文字/图片，或引用一条消息~')
      }
      if (cmd.at) {
        await fs.mkdir(dir, { recursive: true })
        const path = dir + '/' + cmd.at + '-' + randomUUID()
        await fs.writeFile(path, JSON.stringify({ ...job, groups, white: cmd.white, self: e.self_id, owner: e.user_id }))
        await fs.rename(path, path + '.json')
      }
    } catch (err) {
      logger.error('[气鼓鼓] 群发准备失败', err.message)
      return e.reply('群发准备失败，请检查引用、图片或存储空间，未发送')
    }
    if (cmd.at) {
      const at = new Date(cmd.at).toLocaleString('zh-CN')
      return e.reply(`已安排 ${at} 群发，目标 ${groups.length} 个群，到时自动发送`)
    }
    return e.reply(await send(groups, job))
  }
}
