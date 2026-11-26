const {
  getWarnings,
  setWarnings,
  resetWarnings,
  getGroup
} = require("../utils/db")
const { parseCommand } = require("../utils/helpers")

// Who a command acts on, in order of preference:
// 1. the @mention in the message
// 2. the sender of a quoted (replied-to) message
// 3. a phone number typed after the command, e.g. ".warn 2348012345678"
function resolveTarget(msg, rest) {
  const context =
    msg.message?.extendedTextMessage?.contextInfo ||
    msg.message?.imageMessage?.contextInfo ||
    msg.message?.videoMessage?.contextInfo ||
    {}

  if (context.mentionedJid?.length) return context.mentionedJid[0]
  if (context.participant) return context.participant

  const number = (rest || "").replace(/[^0-9]/g, "")
  if (number.length >= 7) return number + "@s.whatsapp.net"

  return null
}

async function handleAdmin(sock, jid, msg, text) {
  const { command, rest } = parseCommand(text)

  if (command === ".tagall") {
    const metadata = await sock.groupMetadata(jid)
    const mentions = metadata.participants.map(p => p.id)

    let message = "📢 TAG ALL\n\n"

    for (const user of mentions) {
      message += `@${user.split("@")[0]}\n`
    }

    await sock.sendMessage(jid, {
      text: message,
      mentions
    })

    return true
  }

  const adminCommands = [".warn", ".resetwarn", ".remove", ".promote", ".demote"]
  if (!adminCommands.includes(command)) return false

  const target = resolveTarget(msg, rest)

  if (!target) {
    await sock.sendMessage(jid, {
      text: `⚠️ Mention someone, reply to their message, or add their number — e.g. ${command} @user`
    })
    return true
  }

  if (command === ".warn") {
    let count = getWarnings(jid, target) + 1
    setWarnings(jid, target, count)

    await sock.sendMessage(jid, {
      text: `⚠️ Warning ${count}/3`,
      mentions: [target]
    })

    const settings = getGroup(jid)

    if (count >= 3 && settings.autokick) {
      await sock.groupParticipantsUpdate(jid, [target], "remove")
      // Start them fresh if they are ever added back.
      resetWarnings(jid, target)
    }

    return true
  }

  if (command === ".resetwarn") {
    resetWarnings(jid, target)

    await sock.sendMessage(jid, {
      text: "✅ Warning reset.",
      mentions: [target]
    })

    return true
  }

  if (command === ".remove") {
    await sock.groupParticipantsUpdate(jid, [target], "remove")
    return true
  }

  if (command === ".promote") {
    await sock.groupParticipantsUpdate(jid, [target], "promote")
    return true
  }

  if (command === ".demote") {
    await sock.groupParticipantsUpdate(jid, [target], "demote")
    return true
  }

  return false
}

module.exports = { handleAdmin }
