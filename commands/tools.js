const { proto } = require("@whiskeysockets/baileys")
const { updateGroup } = require("../utils/db")
const { parseCommand } = require("../utils/helpers")

const TOOL_COMMANDS = [
  ".groupinfo",
  ".admins",
  ".link",
  ".revoke",
  ".setwelcome",
  ".setgoodbye",
  ".resetwelcome",
  ".resetgoodbye",
  ".hidetag",
  ".tagadmins",
  ".poll",
  ".pin",
  ".unpin",
  ".disappearing"
]

// Display name for a participant: phone number where WhatsApp
// gave one, otherwise the id part of their JID.
function displayId(participant) {
  const jid = participant.phoneNumber || participant.id || ""
  return jid.split("@")[0].split(":")[0]
}

function mentionJid(participant) {
  return participant.phoneNumber || participant.id
}

async function handleTools(sock, jid, msg, text) {
  const { command, rest } = parseCommand(text)
  if (!TOOL_COMMANDS.includes(command)) return false

  if (!jid.endsWith("@g.us")) {
    await sock.sendMessage(jid, {
      text: "⚙️ That command only works inside a group."
    })
    return true
  }

  if (command === ".setwelcome" || command === ".setgoodbye") {
    const isWelcome = command === ".setwelcome"
    if (!rest) {
      await sock.sendMessage(jid, {
        text: `⚠️ Add the message after the command. Use @user where the member should be mentioned — e.g. ${command} Welcome @user, please read the rules!`
      })
      return true
    }
    updateGroup(jid, isWelcome ? "welcomeMessage" : "goodbyeMessage", rest)
    await sock.sendMessage(jid, {
      text: `✅ ${isWelcome ? "Welcome" : "Goodbye"} message updated.`
    })
    return true
  }

  if (command === ".resetwelcome" || command === ".resetgoodbye") {
    const isWelcome = command === ".resetwelcome"
    updateGroup(jid, isWelcome ? "welcomeMessage" : "goodbyeMessage", "")
    await sock.sendMessage(jid, {
      text: `✅ ${isWelcome ? "Welcome" : "Goodbye"} message reset to the default.`
    })
    return true
  }

  if (command === ".pin" || command === ".unpin") {
    // Pinning works on the quoted (replied-to) message, like .del.
    const context =
      msg.message?.extendedTextMessage?.contextInfo ||
      msg.message?.imageMessage?.contextInfo ||
      msg.message?.videoMessage?.contextInfo ||
      {}

    if (!context.stanzaId) {
      await sock.sendMessage(jid, {
        text: `⚠️ Reply to the message you want to ${command === ".pin" ? "pin" : "unpin"}, then send ${command}`
      })
      return true
    }

    const participant = context.participant || ""
    const botId = sock.user?.id || ""
    const ownMessage =
      participant && botId && participant.split(":")[0] === botId.split(":")[0]

    try {
      await sock.sendMessage(jid, {
        pin: {
          remoteJid: jid,
          fromMe: Boolean(ownMessage),
          id: context.stanzaId,
          ...(ownMessage ? {} : { participant })
        },
        type:
          command === ".pin"
            ? proto.PinInChat.Type.PIN_FOR_ALL
            : proto.PinInChat.Type.UNPIN_FOR_ALL,
        // Pins last 7 days unless WhatsApp offers otherwise.
        ...(command === ".pin" ? { time: 604800 } : {})
      })
      await sock.sendMessage(jid, {
        text: command === ".pin" ? "📌 Message pinned for 7 days." : "📌 Message unpinned."
      })
    } catch {
      await sock.sendMessage(jid, {
        text: "⚠️ I could not pin that message. Make sure I am a group admin, then try again."
      })
    }
    return true
  }

  if (command === ".disappearing") {
    const options = { off: 0, "24h": 86400, "7d": 604800, "90d": 7776000 }
    const choice = rest.trim().toLowerCase()
    if (!(choice in options)) {
      await sock.sendMessage(jid, {
        text: "⚠️ Usage: .disappearing off | 24h | 7d | 90d"
      })
      return true
    }
    try {
      await sock.groupToggleEphemeral(jid, options[choice])
      await sock.sendMessage(jid, {
        text:
          choice === "off"
            ? "✅ Disappearing messages turned off."
            : `✅ Disappearing messages set to ${choice}. New messages will vanish after that long.`
      })
    } catch {
      await sock.sendMessage(jid, {
        text: "⚠️ I could not change disappearing messages. Make sure I am a group admin, then try again."
      })
    }
    return true
  }

  if (command === ".poll") {
    // ".poll Best day? | Saturday | Sunday" — first part is the
    // question, the rest are the options.
    const parts = rest
      .split("|")
      .map(p => p.trim())
      .filter(Boolean)
    const [question, ...options] = parts

    if (!question || options.length < 2 || options.length > 12) {
      await sock.sendMessage(jid, {
        text: "⚠️ Usage: .poll Question | Option 1 | Option 2 — with 2 to 12 options."
      })
      return true
    }

    await sock.sendMessage(jid, {
      poll: { name: question, values: options, selectableCount: 1 }
    })
    return true
  }

  // Everything below needs the member list. A failed lookup
  // (bot removed, network) should answer, not crash the handler.
  let metadata
  try {
    metadata = await sock.groupMetadata(jid)
  } catch {
    await sock.sendMessage(jid, {
      text: "⚠️ I could not load this group's details. Try again in a moment."
    })
    return true
  }

  if (command === ".groupinfo") {
    const admins = metadata.participants.filter(p => p.admin)
    const created = metadata.creation
      ? new Date(metadata.creation * 1000).toLocaleDateString("en-GB", {
          timeZone: "Africa/Lagos",
          day: "numeric",
          month: "long",
          year: "numeric"
        })
      : "Unknown"

    await sock.sendMessage(jid, {
      text: [
        "🏠 GROUP INFO",
        "",
        `Name: ${metadata.subject || "Unnamed group"}`,
        `Members: ${metadata.participants.length}`,
        `Admins: ${admins.length}`,
        `Created: ${created}`,
        "",
        `Description: ${metadata.desc || "No description"}`
      ].join("\n")
    })
    return true
  }

  if (command === ".admins") {
    const admins = metadata.participants.filter(p => p.admin)
    const lines = admins.map(
      p => `${p.admin === "superadmin" ? "👑" : "👮"} @${displayId(p)}`
    )
    await sock.sendMessage(jid, {
      text: `👮 GROUP ADMINS (${admins.length})\n\n${lines.join("\n")}`,
      mentions: admins.map(mentionJid)
    })
    return true
  }

  if (command === ".link" || command === ".revoke") {
    try {
      if (command === ".revoke") {
        await sock.groupRevokeInvite(jid)
      }
      const code = await sock.groupInviteCode(jid)
      await sock.sendMessage(jid, {
        text:
          command === ".revoke"
            ? `✅ Invite link reset. New link:\nhttps://chat.whatsapp.com/${code}`
            : `🔗 Group invite link:\nhttps://chat.whatsapp.com/${code}`
      })
    } catch {
      // WhatsApp only gives the invite code to admins.
      await sock.sendMessage(jid, {
        text: "⚠️ I could not get the invite link. Make sure I am a group admin, then try again."
      })
    }
    return true
  }

  if (command === ".hidetag") {
    if (!rest) {
      await sock.sendMessage(jid, {
        text: "⚠️ Add a message after the command — e.g. .hidetag Meeting starts in 10 minutes!"
      })
      return true
    }
    // Mention everyone without printing the list: the text is
    // all members see, but they all get notified.
    await sock.sendMessage(jid, {
      text: rest,
      mentions: metadata.participants.map(p => p.id)
    })
    return true
  }

  if (command === ".tagadmins") {
    const admins = metadata.participants.filter(p => p.admin)
    const lines = admins.map(p => `@${displayId(p)}`)
    await sock.sendMessage(jid, {
      text: `${rest || "📣 Admins, your attention please."}\n\n${lines.join(" ")}`,
      mentions: admins.map(mentionJid)
    })
    return true
  }

  return false
}

module.exports = { handleTools }
