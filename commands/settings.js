const {
  getGroup,
  getMuted,
  getNotes,
  getFilters
} = require("../utils/db")

async function showSettings(sock, jid) {
  const g = getGroup(jid)
  const onOff = value => (value ? "ON" : "OFF")
  const mutedCount = Object.keys(getMuted(jid)).length
  const notesCount = Object.keys(getNotes(jid)).length
  const filtersCount = Object.keys(getFilters(jid)).length

  const text = `
⚙ GROUP SETTINGS

🛡️ Moderation
Anti-link: ${onOff(g.antilink)}
Anti-spam: ${onOff(g.antispam)}
Anti-badword: ${onOff(g.antibadword)}
Anti-flood: ${onOff(g.antiflood)}
Anti-tag: ${onOff(g.antitag)}
Anti-raid: ${onOff(g.antiraid)}
Anti-sticker: ${onOff(g.antisticker)}
Anti-delete: ${onOff(g.antidelete)}
Auto-kick: ${onOff(g.autokick)}
Welcome: ${onOff(g.welcome)}

📋 Details
Warning limit: ${g.warnlimit || 3}
Custom banned words: ${(g.badwords || []).length}
Muted members: ${mutedCount}
Saved notes: ${notesCount}
Keyword filters: ${filtersCount}
Welcome message: ${g.welcomeMessage ? "Custom" : "Default"}
Goodbye message: ${g.goodbyeMessage ? "Custom" : "Default"}
`

  await sock.sendMessage(jid, { text })
}

module.exports = { showSettings }
