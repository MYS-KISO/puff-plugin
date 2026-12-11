import fs from 'node:fs'
import YAML from 'yaml'
import lodash from 'lodash'

/**
 * 简单的 YAML 文档读写工具（保留原文件注释）
 */
export default class YamlReader {
  /**
   * @param {string} filePath yaml 文件绝对路径
   */
  constructor(filePath) {
    this.filePath = filePath
    this.document = YAML.parseDocument(fs.readFileSync(this.filePath, 'utf8'))
  }

  get jsonData() {
    return this.document ? this.document.toJSON() : null
  }

  has(keyPath) {
    return this.document.hasIn(keyPath.split('.'))
  }

  get(keyPath) {
    return lodash.get(this.jsonData, keyPath)
  }

  set(keyPath, value) {
    this.document.setIn(keyPath.split('.'), value)
    return this
  }

  delete(keyPath) {
    this.document.deleteIn(keyPath.split('.'))
    return this
  }

  save() {
    fs.writeFileSync(this.filePath, this.document.toString(), 'utf8')
    return this
  }
}
