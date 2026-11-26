const { setRules, getRules } = require("../utils/db")
const { parseCommand } = require("../utils/helpers")

async function handleGroup(sock, jid, text) {
  const { command, rest } = parseCommand(text)
  const arg = rest.toLowerCase()

  if (command === ".group" && arg === "open") {
    await sock.groupSettingUpdate(jid, "not_announcement")
    await sock.sendMessage(jid, { text: "✅ Group opened." })
    return true
  }

  if (command === ".group" && arg === "close") {
    await sock.groupSettingUpdate(jid, "announcement")
    await sock.sendMessage(jid, { text: "✅ Group closed." })
    return true
  }

  if (command === ".setrules") {
    if (!rest) {
      await sock.sendMessage(jid, {
        text: "⚠️ Add the rules after the command — e.g. .setrules No spam, no links."
      })
      return true
    }
    // `rest` keeps the original capitalisation of the rules text.
    setRules(jid, rest)
    await sock.sendMessage(jid, { text: "✅ Rules updated." })
    return true
  }

  if (command === ".rules") {
    await sock.sendMessage(jid, {
      text: `📜 RULES\n\n${getRules(jid)}`
    })
    return true
  }

  return false
}

module.exports = { handleGroup }
