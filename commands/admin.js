const {
  getWarnings,
  setWarnings,
  resetWarnings,
  getAllWarnings,
  clearWarnings,
  setMute,
  clearMute,
  getGroup
} = require("../utils/db")
const {
  parseCommand,
  isOwner,
  isGroupAdmin,
  senderIds,
  formatDuration
} = require("../utils/helpers")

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

// Minutes for .mute. The target may itself be a typed number, so
// ".mute 2348012345678 30" has two numbers and the second one is
// the duration, while ".mute @user 30" has only the duration.
function parseMuteMinutes(msg, rest) {
  const context =
    msg.message?.extendedTextMessage?.contextInfo ||
    msg.message?.imageMessage?.contextInfo ||
    msg.message?.videoMessage?.contextInfo ||
    {}

  const numbers = (rest || "").match(/\d+/g) || []
  let minutes
  if (context.mentionedJid?.length || context.participant) {
    // Ignore the @mention's own digits ("@2348012345678 30").
    const withoutMention = (rest || "").replace(/@\d+/g, " ")
    const found = withoutMention.match(/\d+/g) || []
    minutes = found.length ? parseInt(found[0], 10) : NaN
  } else {
    minutes = numbers.length > 1 ? parseInt(numbers[1], 10) : NaN
  }

  if (!Number.isInteger(minutes) || minutes < 1) return 60
  return Math.min(minutes, 10080) // cap at 7 days
}

async function handleAdmin(sock, jid, msg, text, metadata = null) {
  const { command, rest } = parseCommand(text)
  const senderIsOwner = isOwner(senderIds(msg))

  // Admins are protected from each other: only the owner can warn,
  // mute, remove, demote or delete the messages of an admin, and
  // nobody but the owner can act against the owner.
  async function targetProtected(target) {
    if (senderIsOwner) return false
    if (isOwner([target])) return true
    const meta = metadata || (await sock.groupMetadata(jid).catch(() => null))
    return isGroupAdmin(meta, [target])
  }

  if (command === ".tagall") {
    const meta = metadata || (await sock.groupMetadata(jid))
    const mentions = meta.participants.map(p => p.id)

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

  if (command === ".warnlist") {
    const warnings = getAllWarnings(jid)
    const entries = Object.entries(warnings).sort((a, b) => b[1] - a[1])

    if (!entries.length) {
      await sock.sendMessage(jid, {
        text: "✅ No warnings in this group. Everyone is behaving."
      })
      return true
    }

    const limit = getGroup(jid).warnlimit || 3
    const lines = entries.map(
      ([user, count]) => `@${user.split("@")[0]} — ${count}/${limit}`
    )
    await sock.sendMessage(jid, {
      text: `⚠️ WARNINGS\n\n${lines.join("\n")}`,
      mentions: entries.map(([user]) => user)
    })
    return true
  }

  if (command === ".clearwarns") {
    clearWarnings(jid)
    await sock.sendMessage(jid, {
      text: "✅ All warnings cleared for this group."
    })
    return true
  }

  if (command === ".del") {
    // Deleting someone else's message needs the quoted message's
    // id (stanzaId) and its sender (participant) from contextInfo.
    const context =
      msg.message?.extendedTextMessage?.contextInfo ||
      msg.message?.imageMessage?.contextInfo ||
      msg.message?.videoMessage?.contextInfo ||
      {}

    if (!context.stanzaId) {
      await sock.sendMessage(jid, {
        text: "⚠️ Reply to the message you want deleted, then send .del"
      })
      return true
    }

    const participant = context.participant || ""

    if (participant && (await targetProtected(participant))) {
      await sock.sendMessage(jid, {
        text: "🛡️ Admins are protected — only the owner can delete an admin's message."
      })
      return true
    }

    const botId = sock.user?.id || ""
    const ownMessage =
      participant && botId && participant.split(":")[0] === botId.split(":")[0]

    await sock.sendMessage(jid, {
      delete: {
        remoteJid: jid,
        fromMe: Boolean(ownMessage),
        id: context.stanzaId,
        ...(ownMessage ? {} : { participant })
      }
    })
    return true
  }

  const adminCommands = [
    ".warn",
    ".resetwarn",
    ".remove",
    ".promote",
    ".demote",
    ".mute",
    ".unmute"
  ]
  if (!adminCommands.includes(command)) return false

  const target = resolveTarget(msg, rest)

  if (!target) {
    await sock.sendMessage(jid, {
      text: `⚠️ Mention someone, reply to their message, or add their number — e.g. ${command} @user`
    })
    return true
  }

  // Punitive commands cannot be used on admins by other admins.
  // Helpful ones (.promote, .resetwarn, .unmute) stay open.
  if (
    [".warn", ".remove", ".demote", ".mute"].includes(command) &&
    (await targetProtected(target))
  ) {
    await sock.sendMessage(jid, {
      text: `🛡️ @${target.split("@")[0]} is an admin and protected — only the owner can do that.`,
      mentions: [target]
    })
    return true
  }

  if (command === ".warn") {
    const settings = getGroup(jid)
    const limit = settings.warnlimit || 3
    let count = getWarnings(jid, target) + 1
    setWarnings(jid, target, count)

    await sock.sendMessage(jid, {
      text: `⚠️ Warning ${count}/${limit}`,
      mentions: [target]
    })

    if (count >= limit && settings.autokick) {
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

  if (command === ".mute") {
    // Muting the owner or an admin would do nothing anyway —
    // auto-moderation never acts on them — so say so plainly.
    const meta = metadata || (await sock.groupMetadata(jid).catch(() => null))
    if (isOwner([target]) || isGroupAdmin(meta, [target])) {
      await sock.sendMessage(jid, {
        text: "⚠️ The owner and group admins cannot be muted.",
        mentions: [target]
      })
      return true
    }

    const minutes = parseMuteMinutes(msg, rest)
    setMute(jid, target, Date.now() + minutes * 60_000)

    await sock.sendMessage(jid, {
      text: `🔇 @${target.split("@")[0]} muted for ${formatDuration(
        minutes * 60_000
      )}. Their messages will be deleted.`,
      mentions: [target]
    })
    return true
  }

  if (command === ".unmute") {
    const wasMuted = clearMute(jid, target)
    await sock.sendMessage(jid, {
      text: wasMuted
        ? `🔊 @${target.split("@")[0]} unmuted.`
        : `ℹ️ @${target.split("@")[0]} is not muted.`,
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

module.exports = { handleAdmin, resolveTarget }
