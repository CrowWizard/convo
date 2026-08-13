const path = require('path')

function promptPath(filePath) {
  return path.resolve(filePath).replace(/\\/g, '/')
}

module.exports = async function runtimeContext() {
  const chatAnalysisDir = path.resolve(__dirname, '..')

  return {
    chatAnalysisDir: promptPath(chatAnalysisDir),
  }
}
