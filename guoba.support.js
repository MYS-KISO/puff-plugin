import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Config from './components/Config.js'
import { toGroupIds, clampInt } from './components/Utils.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** 开关类字段 */
const switchKeys = [
  'enable',
  'ignoreCommands',
  'recallEnable',
  'replyAt',
  'punishEnable',
  'punishFallbackReply',
  'muteSkipAdmins',
]

/** 数字类字段：[min, max, def] */
const numberRules = {
  broadcastMin: [1, 3600, 5],
  broadcastMax: [1, 3600, 15],
  maxTextLength: [1, 200, 30],
  cooldown: [0, 86400, 30],
  muteBaseMin: [10, 2592000, 60],
  muteBaseMax: [10, 2592000, 180],
  muteStep: [0, 86400, 60],
  muteMax: [10, 2592000, 600],
  punishWindowDays: [1, 365, 30],
}

/** 群号列表字段 */
const groupListKeys = ['replyGroup', 'punishGroup', 'broadcastWhite', 'broadcastBlack']

/** 文本类字段及其默认值 */
const textDefs = {
  matchWord: 'ruin',
  replyText: '坏（气鼓鼓',
  homeName: '滢',
  punishText: '坏（气鼓鼓 在{name}的小黑屋待到{time}吧',
}

/** 锅巴表单 schema */
const schemas = [
  { label: '基础设置', component: 'SOFT_GROUP_BEGIN' },
  {
    field: 'enable',
    label: '总开关',
    bottomHelpMessage: '关闭后所有群都不会触发；也可以使用 #气鼓鼓全局关闭 命令',
    component: 'Switch',
  },
  {
    field: 'matchWord',
    label: '触发关键词',
    bottomHelpMessage: '不区分大小写；多个关键词用英文逗号分隔。修改后需要重载插件（重启 Yunzai 或 #重启）',
    component: 'Input',
    required: false,
    componentProps: { placeholder: 'ruin' },
  },
  {
    field: 'maxTextLength',
    label: '文本长度上限',
    bottomHelpMessage: '超过该长度的消息视为“文本太长”，不会触发',
    component: 'InputNumber',
    required: true,
    componentProps: { min: 1, max: 200, addonAfter: '字' },
  },
  {
    field: 'ignoreCommands',
    label: '忽略命令消息',
    bottomHelpMessage: '以 # 开头的消息不会触发',
    component: 'Switch',
  },
  {
    field: 'recallEnable',
    label: '自动撤回触发消息',
    bottomHelpMessage: '机器人在群内有管理权限（管理员/群主）时，自动撤回包含触发词的消息；没有权限时不会撤回',
    component: 'Switch',
  },
  {
    field: 'cooldown',
    label: '触发冷却',
    bottomHelpMessage: '同一用户在同一群的触发冷却时间，0 表示不冷却',
    component: 'InputNumber',
    required: true,
    componentProps: { min: 0, max: 86400, addonAfter: '秒' },
  },

  { label: '主人群发', component: 'SOFT_GROUP_BEGIN' },
  ...['broadcastMin', 'broadcastMax'].map((field, i) => ({
    field,
    label: i ? '最长群发间隔' : '最短群发间隔',
    bottomHelpMessage: '每次发送后在上下限之间随机等待，立即和定时群发共用',
    component: 'InputNumber',
    componentProps: { min: 1, max: 3600, addonAfter: '秒' },
  })),
  {
    field: 'broadcastWhite',
    label: '群发白名单',
    bottomHelpMessage: '白名单模式只发给所选群',
    component: 'GSelectGroup',
    required: false,
  },
  {
    field: 'broadcastBlack',
    label: '群发黑名单',
    bottomHelpMessage: '黑名单模式发送给当前机器人除所选群外的所有群，留空停发',
    component: 'GSelectGroup',
    required: false,
  },
  { label: '回复设置', component: 'SOFT_GROUP_BEGIN' },
  {
    field: 'replyGroup',
    label: '回复名单',
    bottomHelpMessage: '只有这些群会回复文案；点“选择”可以勾选群聊，留空表示没有群',
    component: 'GSelectGroup',
    required: false,
  },
  {
    field: 'replyText',
    label: '回复内容',
    bottomHelpMessage: '普通回复的文案',
    component: 'Input',
    componentProps: { placeholder: '坏（气鼓鼓' },
  },
  {
    field: 'replyAt',
    label: '回复时 @ 触发者',
    component: 'Switch',
  },

  { label: '禁言惩罚设置', component: 'SOFT_GROUP_BEGIN' },
  {
    field: 'punishEnable',
    label: '启用禁言惩罚',
    component: 'Switch',
  },
  {
    field: 'punishGroup',
    label: '惩罚名单',
    bottomHelpMessage: '只有这些群会在满足条件时禁言，与回复名单相互独立',
    component: 'GSelectGroup',
    required: false,
  },
  {
    field: 'homeName',
    label: '小黑屋主人',
    bottomHelpMessage: '回复文案中的 {name} 会被替换成这个名字',
    component: 'Input',
    componentProps: { placeholder: '滢' },
  },
  {
    field: 'punishText',
    label: '禁言回复文案',
    bottomHelpMessage: '支持 {name} 小黑屋主人、{time} 结束时间、{count} 本次第几次、{minutes} 禁言分钟数',
    component: 'Input',
    componentProps: { placeholder: '坏（气鼓鼓 在{name}的小黑屋待到{time}吧' },
  },
  {
    field: 'punishFallbackReply',
    label: '无法禁言时仍回复',
    bottomHelpMessage: '机器人没有管理权限或对方无法被禁言时，是否仍回复普通文案',
    component: 'Switch',
  },
  {
    field: 'muteSkipAdmins',
    label: '跳过管理员',
    bottomHelpMessage: '不在群主和管理员身上禁言',
    component: 'Switch',
  },
  {
    field: 'muteBaseMin',
    label: '第 1 次禁言下限',
    bottomHelpMessage: '随机禁言时长的最小值',
    component: 'InputNumber',
    required: true,
    componentProps: { min: 10, max: 2592000, addonAfter: '秒' },
  },
  {
    field: 'muteBaseMax',
    label: '第 1 次禁言上限',
    bottomHelpMessage: '随机禁言时长的最大值',
    component: 'InputNumber',
    required: true,
    componentProps: { min: 10, max: 2592000, addonAfter: '秒' },
  },
  {
    field: 'muteStep',
    label: '每次递增',
    bottomHelpMessage: '30 天内每多一次记录，禁言上下限增加的秒数',
    component: 'InputNumber',
    required: true,
    componentProps: { min: 0, max: 86400, addonAfter: '秒' },
  },
  {
    field: 'muteMax',
    label: '禁言上限',
    bottomHelpMessage: '无论次数多少，单次禁言都不会超过这个时长',
    component: 'InputNumber',
    required: true,
    componentProps: { min: 10, max: 2592000, addonAfter: '秒' },
  },
  {
    field: 'punishWindowDays',
    label: '记录有效期',
    bottomHelpMessage: '每条记录保存多少天，到期后次数自动 -1',
    component: 'InputNumber',
    required: true,
    componentProps: { min: 1, max: 365, addonAfter: '天' },
  },
]

export function supportGuoba() {
  return {
    pluginInfo: {
      name: 'puff-plugin',
      title: '气鼓鼓',
      author: 'DeepSeek',
      description: '检测「ruin」短消息：白名单群自动回复，惩罚名单群随机禁言；30 天内次数递增，支持锅巴面板与聊天命令开关',
      isV3: true,
      isV2: false,
      showInMenu: 'auto',
      icon: 'mdi:emoticon-angry-outline',
      iconColor: '#f4a259',
    },
    configInfo: {
      schemas,
      /** 读取当前配置（用于面板回显） */
      getConfigData() {
        const cfg = Config.all()
        for (const key of groupListKeys) cfg[key] = toGroupIds(cfg[key])
        return cfg
      },
      /** 保存配置（面板点确定后调用），实时生效 */
      setConfigData(data, { Result }) {
        const patch = {}
        for (const [key, value] of Object.entries(data || {})) {
          if (groupListKeys.includes(key)) {
            patch[key] = toGroupIds(value)
          } else if (numberRules[key]) {
            patch[key] = clampInt(value, ...numberRules[key])
          } else if (switchKeys.includes(key)) {
            patch[key] = !!value
          } else if (textDefs[key] !== undefined) {
            patch[key] = String(value ?? '').trim() || textDefs[key]
          } else {
            patch[key] = value
          }
        }
        Config.setMany(patch)
        return Result.ok({}, '保存成功~')
      },
    },
  }
}
