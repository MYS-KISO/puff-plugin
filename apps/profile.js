import {
  parseProfileCommand,
  applyGroupProfile,
  addProfileTask,
} from './broadcast.js'
import { hasRole, adminState } from '../components/Utils.js'

const help = [
  '【气鼓鼓 · 群资料】',
  '需要机器人在群内有管理员/群主权限，发起者需为群主/管理员/主人。',
  '',
  '#气鼓鼓群资料 改名 新群名 —— 立即修改本群群名',
  '#气鼓鼓群资料 改名 定时 20:30 新群名 —— 定时修改群名',
  '#气鼓鼓群资料 简介 新群简介 —— 立即修改本群简介',
  '#气鼓鼓群资料 简介 定时 20:30 新群简介 —— 定时修改简介',
  '',
  '定时格式同群发：可写 9:00 / 09:00 / 20:30:00，日期支持 2030-05-01、2030/5/1、2030.05.01。',
  '查看/取消定时任务：#气鼓鼓群发 列表 / #气鼓鼓群发 取消 序号',
  '群简介能否修改取决于当前协议端（OneBot 标准没有设置群简介的接口）。',
].join('\n')

/**
 * 气鼓鼓 · 群资料
 * 有管理权限时，支持立即或定时修改本群群名 / 群简介
 */
export default class PuffProfile extends plugin {
  constructor() {
    super({
      name: '气鼓鼓-群资料',
      dsc: '立即或定时修改群名和群简介（需要机器人有管理权限）',
      event: 'message',
      priority: 4885,
      rule: [{ reg: '^#?气鼓鼓群资料', fnc: 'profileCommand' }],
    })
  }

  async profileCommand() {
    const e = this.e
    const raw = String(e.msg || '').trim()
    const rest = raw.replace(/^#?气鼓鼓群资料/, '').trim()

    if (!e.isGroup || !e.group_id) {
      return e.reply('请在群聊中使用这个命令哦~')
    }

    if (!rest || /^帮助$/.test(rest)) return e.reply(help)

    // 发起人权限：群主 / 管理员 / 主人
    const canManage =
      e.isMaster || hasRole(e.member, 'owner') || hasRole(e.member, 'admin')
    if (!canManage) {
      return e.reply('需要群主或管理员权限才能修改群资料哦~')
    }

    // 机器人权限：明确没有则拒绝；无法判断（部分平台）时交给平台判定
    if (adminState(e.group) === 'no') {
      return e.reply('我在这个群不是管理员或群主，改不了群资料呢~')
    }

    const cmd = parseProfileCommand(raw)
    if (!cmd) {
      return e.reply(['格式不太对哦～ 用法：', help].join('\n'))
    }
    if (!cmd.text) return e.reply('要改成什么内容呀？')

    const what = cmd.field === 'name' ? '群名' : '群简介'

    if (cmd.at) {
      try {
        await addProfileTask(e, cmd)
      } catch (err) {
        logger.error('[气鼓鼓] 创建群资料任务失败', err?.message || err)
        return e.reply('创建定时任务失败，请检查存储空间')
      }
      const at = new Date(cmd.at).toLocaleString('zh-CN')
      return e.reply(`已安排 ${at} 修改本群${what}为「${cmd.text}」`)
    }

    const result = await applyGroupProfile(String(e.group_id), cmd.field, cmd.text)
    return e.reply(result.message || (result.ok ? '操作完成' : '操作失败'))
  }
}
