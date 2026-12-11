import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import lodash from 'lodash'
import YAML from 'yaml'
import chokidar from 'chokidar'
import YamlReader from './YamlReader.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
/** 插件根目录 */
export const PLUGIN_PATH = path.resolve(__dirname, '..')

function log(...args) {
  globalThis.logger?.mark?.(...args)
}

function logError(...args) {
  globalThis.logger?.error?.(...args)
}

/**
 * 配置管理
 * - 默认配置：config/default_config/puff.yaml（随插件提供，勿改）
 * - 用户配置：config/config/puff.yaml（首次启动自动生成，可改）
 * - 支持锅巴面板写入、聊天命令写入、手动修改文件后自动热加载
 */
class Config {
  constructor() {
    this.pluginPath = PLUGIN_PATH
    this.defPath = path.join(PLUGIN_PATH, 'config', 'default_config', 'puff.yaml')
    this.cfgPath = path.join(PLUGIN_PATH, 'config', 'config', 'puff.yaml')
    this._cache = null
    this._defaults = null
    this._watcher = null
    this.init()
  }

  /** 初始化：确保用户配置文件存在并监听变化 */
  init() {
    try {
      fs.mkdirSync(path.dirname(this.cfgPath), { recursive: true })
      if (!fs.existsSync(this.cfgPath)) {
        fs.copyFileSync(this.defPath, this.cfgPath)
        log('[气鼓鼓] 已生成用户配置文件 config/config/puff.yaml')
      }
    } catch (err) {
      logError('[气鼓鼓] 初始化配置文件失败：', err)
    }
    this.watch()
  }

  /** 监听用户配置文件变化，实现热加载 */
  watch() {
    if (this._watcher) return
    try {
      this._watcher = chokidar.watch(this.cfgPath)
      this._watcher.on('change', () => {
        this._cache = null
      })
      this._watcher.on('add', () => {
        this._cache = null
      })
    } catch (err) {
      logError('[气鼓鼓] 监听配置文件失败：', err)
    }
  }

  /** 默认配置 */
  getDefaults() {
    if (!this._defaults) {
      try {
        this._defaults = YAML.parse(fs.readFileSync(this.defPath, 'utf8')) || {}
      } catch (err) {
        logError('[气鼓鼓] 读取默认配置失败：', err)
        this._defaults = {}
      }
    }
    return this._defaults
  }

  /** 读取用户配置（缺失项用默认配置补齐） */
  read() {
    if (this._cache) return this._cache
    let user = {}
    try {
      user = YAML.parse(fs.readFileSync(this.cfgPath, 'utf8')) || {}
    } catch (err) {
      logError('[气鼓鼓] 解析用户配置失败，已使用默认配置：', err)
    }
    this._cache = lodash.defaultsDeep({}, user, this.getDefaults())
    return this._cache
  }

  /** 获取整个配置（合并默认值后的副本） */
  all() {
    return { ...this.read() }
  }

  /** 获取单个配置项 */
  get(key) {
    return this.read()[key]
  }

  /** 批量写入配置到用户配置文件 */
  setMany(patch) {
    if (!patch || !Object.keys(patch).length) return this.all()
    const reader = new YamlReader(this.cfgPath)
    for (const [key, value] of Object.entries(patch)) {
      reader.set(key, value)
    }
    reader.save()
    this._cache = null
    return this.all()
  }

  /** 写入单个配置项 */
  set(key, value) {
    return this.setMany({ [key]: value })[key]
  }
}

export default new Config()
