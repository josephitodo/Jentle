const {
  getGroup,
  updateGroup,
  getBotSettings,
  setBotSetting
} = require("../utils/db")
const { parseCommand } = require("../utils/helpers")

async function handleModeration(sock, jid, text) {
  const { command, rest } = parseCommand(text)
  const onOff = rest.toLowerCase()

  const toggles = {
    ".antilink": ["antilink", "Anti-link"],
    ".antispam": ["antispam", "Anti-spam"],
    ".antibadword": ["antibadword", "Anti-badword"],
    ".antiflood": ["antiflood", "Anti-flood"],
    ".antitag": ["antitag", "Anti-tag"],
    ".antiraid": ["antiraid", "Anti-raid"],
    ".antisticker": ["antisticker", "Anti-sticker"],
    ".antidelete": ["antidelete", "Anti-delete"],
    ".autokick": ["autokick", "Auto-kick"],
    ".welcome": ["welcome", "Welcome"]
  }

  if (toggles[command]) {
    if (onOff !== "on" && onOff !== "off") {
      const [key, label] = toggles[command]
      const current = getGroup(jid)[key] ? "ON" : "OFF"
      await sock.sendMessage(jid, {
        text: `${label} is currently ${current}. Use ${command} on or ${command} off.`
      })
      return true
    }

    const [key, label] = toggles[command]
    const value = onOff === "on"
    updateGroup(jid, key, value)
    await sock.sendMessage(jid, {
      text: `✅ ${label} ${value ? "enabled" : "disabled"}`
    })
    return true
  }

  if (command === ".setwarnlimit") {
    const limit = parseInt(rest, 10)
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) {
      await sock.sendMessage(jid, {
        text: "⚠️ Give a number from 1 to 10 — e.g. .setwarnlimit 3"
      })
      return true
    }
    updateGroup(jid, "warnlimit", limit)
    await sock.sendMessage(jid, {
      text: `✅ Warning limit set to ${limit}. Members are removed at ${limit} warning${limit === 1 ? "" : "s"} (when auto-kick is on).`
    })
    return true
  }

  if (command === ".addword" || command === ".delword") {
    // One word at a time, stored lowercase; matching is
    // case-insensitive and whole-word (see isCustomBadWord).
    const word = rest.trim().toLowerCase().split(/\s+/)[0]
    if (!word) {
      await sock.sendMessage(jid, {
        text: `⚠️ Add the word after the command — e.g. ${command} scamword`
      })
      return true
    }

    const settings = getGroup(jid)
    const words = settings.badwords || []

    if (command === ".addword") {
      if (words.includes(word)) {
        await sock.sendMessage(jid, {
          text: `ℹ️ "${word}" is already on this group's banned list.`
        })
        return true
      }
      updateGroup(jid, "badwords", [...words, word])
      await sock.sendMessage(jid, {
        text: `✅ "${word}" added to banned words. It is enforced while anti-badword is on (.antibadword on).`
      })
      return true
    }

    if (!words.includes(word)) {
      await sock.sendMessage(jid, {
        text: `ℹ️ "${word}" is not on this group's banned list.`
      })
      return true
    }
    updateGroup(
      jid,
      "badwords",
      words.filter(w => w !== word)
    )
    await sock.sendMessage(jid, {
      text: `✅ "${word}" removed from banned words.`
    })
    return true
  }

  if (command === ".badwords") {
    const words = getGroup(jid).badwords || []
    await sock.sendMessage(jid, {
      text: words.length
        ? `🚫 BANNED WORDS (${words.length})\n\n${words
            .map(w => `• ${w}`)
            .join("\n")}`
        : "ℹ️ No custom banned words yet. Add one with .addword <word>."
    })
    return true
  }

  return false
}

// .anticall is bot-wide, not per group, and owner-only: it
// controls whether calls to Seph's own number are rejected.
// index.js passes whether the sender is the owner.
async function handleAntiCall(sock, jid, text, senderIsOwner) {
  const { command, rest } = parseCommand(text)
  if (command !== ".anticall") return false

  if (!senderIsOwner) {
    await sock.sendMessage(jid, {
      text: "🛡️ Anti-call is an owner-only setting."
    })
    return true
  }

  const onOff = rest.trim().toLowerCase()
  if (onOff !== "on" && onOff !== "off") {
    const current = getBotSettings().anticall ? "ON" : "OFF"
    await sock.sendMessage(jid, {
      text: `Anti-call is currently ${current}. Use .anticall on or .anticall off.`
    })
    return true
  }

  const value = onOff === "on"
  setBotSetting("anticall", value)
  await sock.sendMessage(jid, {
    text: value
      ? "✅ Anti-call enabled. Calls to Seph's number will be rejected automatically."
      : "✅ Anti-call disabled. Calls to Seph's number will ring through."
  })
  return true
}

module.exports = { handleModeration, handleAntiCall }
