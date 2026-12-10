const {
  senderIds,
  formatDuration,
  lagosDateTime
} = require("../utils/helpers")

// One source of truth for the menu: the main menu, the
// sub-menus and the command count all read from this list, so
// they can never drift apart when commands are added.
const CATEGORIES = {
  moderation: {
    title: "🛡️ MODERATION",
    commands: [
      [".antilink on/off", "Delete links from members"],
      [".antispam on/off", "Delete spam keywords"],
      [".antibadword on/off", "Delete banned words"],
      [".antiflood on/off", "Warn members who flood the chat"],
      [".antitag on/off", "Warn mass-tagging (6+ mentions)"],
      [".antiraid on/off", "Auto-close group during join raids"],
      [".antisticker on/off", "Delete stickers from members"],
      [".antidelete on/off", "Repost messages members delete"],
      [".anticall on/off", "Reject calls to Seph (owner only)"],
      [".autokick on/off", "Remove members at the warning limit"],
      [".welcome on/off", "Welcome and goodbye messages"],
      [".setwarnlimit <1-10>", "Warnings before removal"],
      [".addword <word>", "Ban a word in this group"],
      [".delword <word>", "Unban a word"],
      [".badwords", "List this group's banned words"]
    ]
  },
  admin: {
    title: "👮 ADMIN TOOLS",
    commands: [
      [".warn @user", "Warn a member"],
      [".resetwarn @user", "Clear a member's warnings"],
      [".warnlist", "See everyone with warnings"],
      [".clearwarns", "Clear all warnings in the group"],
      [".mute @user [minutes]", "Mute a member (default 60 min)"],
      [".unmute @user", "Unmute a member"],
      [".del", "Reply to a message to delete it"],
      [".remove @user", "Remove a member"],
      [".promote @user", "Make a member admin"],
      [".demote @user", "Remove admin rights"],
      [".pin", "Reply to a message to pin it"],
      [".unpin", "Reply to a pinned message to unpin"],
      [".listinactive [days]", "Members inactive for N days"],
      [".kickinactive [days]", "Remove inactive members (asks first)"],
      [".tagall", "Tag every member"]
    ]
  },
  group: {
    title: "🏠 GROUP TOOLS",
    commands: [
      [".group open/close", "Open or close the group"],
      [".setrules <text>", "Set the group rules"],
      [".rules", "Show the group rules"],
      [".settings", "Show this group's settings"],
      [".groupinfo", "Group name, members, admins, age"],
      [".admins", "List the group admins"],
      [".link", "Get the group invite link"],
      [".revoke", "Reset the invite link"],
      [".setwelcome <text>", "Custom welcome (@user = mention)"],
      [".setgoodbye <text>", "Custom goodbye (@user = mention)"],
      [".resetwelcome", "Restore the default welcome"],
      [".resetgoodbye", "Restore the default goodbye"],
      [".hidetag <text>", "Notify everyone silently"],
      [".tagadmins [text]", "Call the admins' attention"],
      [".poll Q | A | B", "Create a poll (2-12 options)"],
      [".disappearing off/24h/7d/90d", "Disappearing messages timer"],
      [".note add name | text", "Save a group note (admins)"],
      [".notes", "List saved notes"],
      [".note view <name>", "Read a saved note"],
      [".note remove <name>", "Delete a note (admins)"],
      [".filter add word | reply", "Auto-reply on a keyword (admins)"],
      [".filter list", "List keyword filters"],
      [".filter remove <word>", "Remove a keyword filter"]
    ]
  },
  fun: {
    title: "🎲 FUN & UTILITY",
    commands: [
      [".dice", "Roll a dice"],
      [".coinflip", "Heads or tails"],
      [".8ball <question>", "Ask the magic 8-ball"],
      [".calc <expression>", "Calculator, e.g. .calc (12+8)*3"],
      [".time", "Current time in Lagos"],
      [".uptime", "How long Seph has been online"],
      [".owner", "Bot owner contact"]
    ]
  },
  info: {
    title: "ℹ️ INFO",
    commands: [
      [".menu", "This menu"],
      [".menu moderation", "Moderation commands in detail"],
      [".menu admin", "Admin commands in detail"],
      [".menu group", "Group commands in detail"],
      [".menu fun", "Fun commands in detail"],
      [".ping", "Check Seph is online"]
    ]
  }
}

const TOTAL_COMMANDS = Object.values(CATEGORIES).reduce(
  (sum, category) => sum + category.commands.length,
  0
)

// Unicode bold for headings, e.g. MODERATION -> 𝗠𝗢𝗗𝗘𝗥𝗔𝗧𝗜𝗢𝗡
function bold(text) {
  return text.replace(/[A-Z0-9]/g, (ch) => {
    const code = ch.charCodeAt(0)
    if (code >= 65 && code <= 90) return String.fromCodePoint(0x1d5d4 + code - 65)
    return String.fromCodePoint(0x1d7ec + code - 48)
  })
}

function header(msg) {
  const sender = msg ? senderIds(msg)[0] : ""
  const mention = sender ? `@${sender.split("@")[0]}` : "there"

  return {
    mentions: sender ? [sender] : [],
    lines: [
      `╭━━━〔 🤖 ${bold("SEPH BOT")} 〕━━━╮`,
      `┃ 👋 Hello ${mention}!`,
      `┃ 📅 ${lagosDateTime()} (Lagos)`,
      `┃ ⚡ Uptime: ${formatDuration(process.uptime() * 1000)}`,
      `┃ 📊 Commands: ${TOTAL_COMMANDS} • Prefix: .`,
      "╰━━━━━━━━━━━━━━━━━━╯"
    ]
  }
}

// Tree-style category block:
//   ╭─❖ 🛡️ 𝗠𝗢𝗗𝗘𝗥𝗔𝗧𝗜𝗢𝗡
//   ├── .antilink on/off
//   └── .badwords
//   ╰───────────────
// With descriptions, each command gets a continuation line:
//   ├── .antilink on/off
//   │      Delete links from members
function categoryBlock(category, withDescriptions) {
  const [emoji, ...words] = category.title.split(" ")
  const lines = [`╭─❖ ${emoji} ${bold(words.join(" "))}`]

  category.commands.forEach(([command, description], index) => {
    const last = index === category.commands.length - 1
    lines.push(`${last ? "└──" : "├──"} ${command}`)
    if (withDescriptions) {
      lines.push(`${last ? " " : "│"}      ${description}`)
    }
  })

  lines.push("╰───────────────")
  return lines
}

function buildMainMenu(msg) {
  const { lines, mentions } = header(msg)

  for (const category of Object.values(CATEGORIES)) {
    lines.push("", ...categoryBlock(category, false))
  }

  lines.push(
    "",
    "💡 Tip: .menu moderation / admin / group / fun",
    "   shows what each command does.",
    "",
    "👑 Seph by Joseph Itodo"
  )

  return { text: lines.join("\n"), mentions }
}

function buildSubMenu(msg, key) {
  const category = CATEGORIES[key]
  const { lines, mentions } = header(msg)

  lines.push("", ...categoryBlock(category, true))
  lines.push("", "↩️ .menu for the full list", "", "👑 Seph by Joseph Itodo")

  return { text: lines.join("\n"), mentions }
}

// showMenu(sock, jid, msg, rest) — rest is whatever followed
// ".menu", so ".menu fun" opens the fun sub-menu.
async function showMenu(sock, jid, msg, rest = "") {
  const key = String(rest || "").trim().toLowerCase()
  const menu = CATEGORIES[key]
    ? buildSubMenu(msg, key)
    : buildMainMenu(msg)

  await sock.sendMessage(jid, menu)
}

module.exports = { showMenu, CATEGORIES, TOTAL_COMMANDS }
