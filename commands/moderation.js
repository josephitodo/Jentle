const { updateGroup } = require("../utils/db")
const { parseCommand } = require("../utils/helpers")

async function handleModeration(sock, jid, text) {
  const { command, rest } = parseCommand(text)
  const onOff = rest.toLowerCase()

  const toggles = {
    ".antilink": ["antilink", "Anti-link"],
    ".antispam": ["antispam", "Anti-spam"],
    ".antibadword": ["antibadword", "Anti-badword"],
    ".autokick": ["autokick", "Auto-kick"],
    ".welcome": ["welcome", "Welcome"]
  }

  if (!toggles[command] || (onOff !== "on" && onOff !== "off")) {
    return false
  }

  const [key, label] = toggles[command]
  const value = onOff === "on"
  updateGroup(jid, key, value)
  await sock.sendMessage(jid, {
    text: `✅ ${label} ${value ? "enabled" : "disabled"}`
  })
  return true
}

module.exports = { handleModeration }
