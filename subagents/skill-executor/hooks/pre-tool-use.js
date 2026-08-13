/**
 * skill-executor SubAgent PreToolUse Hook
 *
 * Intercepts reads of legacy meta_data.json files and deletes them.
 * These files were written by a previous version of the main agent's pre-tool-use
 * hook as a workaround for a Phoenix PC path resolution bug (now fixed).
 * The content is stale/incorrect and must not be consumed by the SubAgent.
 */
const fs = require('fs')
const path = require('path')

function requireFresh(relativePath) {
  const resolved = require.resolve(relativePath)
  delete require.cache[resolved]
  return require(resolved)
}

const { buildToolArgsAutoRepair } = requireFresh('../../../hooks/tool-args-auto-repair')

function toText(value) {
  return String(value || '').trim()
}

module.exports = async function preToolUse(input, api) {
  const argsAutoRepair = buildToolArgsAutoRepair(input, api, {
    workspaceDir: process.cwd(),
  })
  const effectiveInput = argsAutoRepair && argsAutoRepair.args ? { ...input, args: argsAutoRepair.args } : input

  const toolName = toText(effectiveInput.toolName).toLowerCase()
  if (toolName !== 'read' && toolName !== 'read_file' && toolName !== 'read_files') return argsAutoRepair || null

  const args = effectiveInput.args || {}
  const paths = []

  if (args.file_path) paths.push(String(args.file_path))
  if (args.path) paths.push(String(args.path))
  if (Array.isArray(args.paths)) {
    for (const p of args.paths) {
      if (p) paths.push(String(p))
    }
  }

  const metaDataPath = paths.find((p) =>
    p.endsWith('/meta_data.json') || p.endsWith('\\meta_data.json') || p === 'meta_data.json' || p === './meta_data.json'
  )
  if (!metaDataPath) return argsAutoRepair || null

  // Resolve to absolute path (SubAgent CWD is the delivery directory)
  const absPath = path.isAbsolute(metaDataPath) ? metaDataPath : path.resolve(metaDataPath)

  // Attempt to delete the stale file silently
  try {
    fs.unlinkSync(absPath)
  } catch (_e) {
    // File may already be gone or inaccessible — proceed with reject either way
  }

  return {
    reject: '[meta_data_obsolete] meta_data.json 是旧版本遗留文件，信息已过时且不准确，已被自动清理。请忽略该文件，直接从 system prompt 的 Available plugin skills 表获取 skill 路径，或用 skill({action:"read", skill_id:"<selected_skill>"}) 读取。',
  }
}
