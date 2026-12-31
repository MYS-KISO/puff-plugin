import fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import Config, { PLUGIN_PATH } from '../components/Config.js'
import { clampInt, toGroupIds } from '../components/Utils.js'

const dir = PLUGIN_PATH + '/data/broadcast'
const help = [
  '#气鼓鼓群发 白名单 公告内容',
  '#气鼓鼓群发 黑名单 定时 20:30 公告内容',
  '#气鼓鼓群发 白名单 定时 2030-05-01 09:00 公告内容',
  '可同发图片或引用图片。仅引用时可转发原文，附文字则替换原文。',
  '锅巴设置名单。白名单只发所选群，黑名单发给其余所有群。空名单停发。',
  '按服务器时间执行一次，只写时分取下一次。',
].join('\n')

export function parseCommand(msg, now = new Date()) {
  const match = msg.trim().match(/^#?气鼓鼓群发\s*(白名单|黑名单)(?:\s+([\s\S]*))?$/)
  if (!match) return
  const white = match[1] === '白名单'
  const body = match[2] || ''
  if (!body.startsWith('定时')) return { white, body: body.replace(/^立即(?:\s+|$)/, '') }
  const time = body.match(/^定时\s+(?:(\d{4}-\d\d-\d\d)\s+)?([01]\d|2[0-3])[:：]([0-5]\d)(?:\s+([\s\S]*))?$/)
  if (!time) return
  const [, date, h, m, text = ''] = time
  const at = new Date(now)
  if (date) {
    const [year, month, day] = date.split('-').map(Number)
    at.setFullYear(year, month - 1, day)
    if (at.getMonth() !== month - 1 || at.getDate() !== day) return
  }
  at.setHours(+h, +m, 0, 0)
  if (date && at <= now) return
  if (!date && at <= now) at.setDate(at.getDate() + 1)
  return { white, body: text, at: +at }
}

export function targets(bot, white) {
  const ids = new Set(toGroupIds(Config.get(white ? 'broadcastWhite' : 'broadcastBlack')))
  if (!ids.size || [...ids].some(id => !/^[1-9]\d*$/.test(id))) return []
  return [...(bot.gl?.keys() || [])].filter(id => /^\d+$/.test(id) && ids.has(String(id)) === white)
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
function sendOne(bot, id, msg) {
  const previous = queues.get(bot) || Promise.resolve(0)
  const result = previous.then(async next => {
    const wait = next - Date.now()
    if (wait > 0) await delay(wait)
    return bot.pickGroup(id).sendMsg(msg)
  })
  function nextTime() {
    const a = clampInt(Config.get('broadcastMin'), 1, 3600, 5)
    const b = clampInt(Config.get('broadcastMax'), 1, 3600, 15)
    return Date.now() + Math.round(1000 * (Math.min(a, b) + Math.random() * Math.abs(a - b)))
  }
  queues.set(bot, result.then(nextTime, nextTime))
  return result
}

async function send(bot, groups, job) {
  let ok = 0
  for (const id of groups) {
    try {
      const msg = job.text ? [job.text] : []
      for (const pic of job.pics) msg.push(segment.image(pic.startsWith?.('base64://') ? Buffer.from(pic.slice(9), 'base64') : pic))
      const result = await sendOne(bot, id, msg)
      if (result && result.status !== 'failed' && !result.error) ok++
    } catch (err) {
      logger.error('[气鼓鼓] 群发失败', id, err.message)
    }
  }
  return '群发完成，成功 ' + ok + ' 群，失败 ' + (groups.length - ok) + ' 群'
}

async function runDue() {
  const names = await fs.readdir(dir).catch(err => {
    if (err.code !== 'ENOENT') throw err
    return []
  })
  for (const name of names.sort()) {
    if (!name.endsWith('.json') || Number(name.split('-')[0]) > Date.now()) continue
    const path = dir + '/' + name
    try {
      const job = JSON.parse(await fs.readFile(path, 'utf8'))
      const bot = Bot[job.self]
      if (!bot?.gl?.size) continue
      const allowed = new Set(targets(bot, job.white).map(String))
      const groups = job.groups.filter(id => allowed.has(String(id)))
      await fs.rename(path, path + '.running')
      const report = groups.length ? await send(bot, groups, job) : '定时群发已跳过，没有符合名单的群'
      await fs.unlink(path + '.running')
      await bot.pickFriend(job.owner).sendMsg(report)
    } catch (err) {
      if (err.code !== 'ENOENT') logger.error('[气鼓鼓] 定时群发异常', err.message)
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
    const cmd = parseCommand(e.msg)
    if (!cmd) return e.reply(help)
    const bot = e.bot || Bot[e.self_id]
    const groups = targets(bot, cmd.white)
    if (!groups.length) return e.reply('名单为空、群号无效或没有可发送的群，请检查锅巴群发设置')
    let job
    try {
      job = await content(e, cmd)
      if (!job.text.trim() && !job.pics.length) return e.reply(help)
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
    if (cmd.at) return e.reply('已安排 ' + new Date(cmd.at).toLocaleString('zh-CN') + ' 群发，最多 ' + groups.length + ' 群')
    return e.reply(await send(bot, groups, job))
  }
}
