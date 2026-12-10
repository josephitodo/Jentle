const { getFilters, setFilter, deleteFilter } = require("../utils/db")
const { parseCommand, matchesKeyword } = require("../utils/helpers")

const MAX_FILTERS = 50
const MAX_REPLY_LENGTH = 1000
const COOLDOWN_MS = 30_000

// First keyword (if any) that the text contains as a whole
// word. Pure, so it can be tested without a socket.
function findFilter(text, filters) {
  for (const [keyword, reply] of Object.entries(filters || {})) {
    if (matchesKeyword(text, keyword)) return { keyword, reply }
  }
  return null
}

// One auto-reply per keyword per group per cooldown window,
// so a busy chat repeating the keyword does not make the bot
// spam the same answer. In memory only: a restart resetting
// cooldowns is harmless.
const lastReplyAt = new Map()

function cooldownAllows(groupJid, keyword, now = Date.now()) {
  const key = `${groupJid}|${keyword}`
  const last = lastReplyAt.get(key) || 0
  if (now - last < COOLDOWN_MS) return false
  if (lastReplyAt.size > 5000) lastReplyAt.clear()
  lastReplyAt.set(key, now)
  return true
}

// Called for ordinary group messages. Returns true if a filter
// reply was sent.
async function checkFilters(sock, jid, text) {
  const match = findFilter(text, getFilters(jid))
  if (!match) return false
  if (!cooldownAllows(jid, match.keyword)) return false
  await sock.sendMessage(jid, { text: match.reply })
  return true
}

// Admin/owner management commands. The caller (index.js) has
// already checked the sender may run commands.
async function handleFilters(sock, jid, msg, text) {
  const { command, rest } = parseCommand(text)
  if (command !== ".filter") return false

  if (!jid.endsWith("@g.us")) {
    await sock.sendMessage(jid, {
      text: "⚙️ Filters are per group — use them inside a group."
    })
    return true
  }

  const parts = rest.trim().split(/\s+/).filter(Boolean)
  const action = (parts[0] || "").toLowerCase()
  const afterAction = rest.trim().slice(parts[0]?.length || 0).trim()

  if (action === "list" || action === "") {
    const filters = getFilters(jid)
    const keywords = Object.keys(filters).sort()
    await sock.sendMessage(jid, {
      text: keywords.length
        ? `🔎 KEYWORD FILTERS (${keywords.length})\n\n${keywords
            .map(k => `• ${k}`)
            .join("\n")}\n\nSeph auto-replies when a member says one of these.`
        : "ℹ️ No keyword filters yet. Add one with .filter add <keyword> | <reply>"
    })
    return true
  }

  if (action === "remove") {
    const keyword = afterAction.trim().toLowerCase()
    if (!keyword) {
      await sock.sendMessage(jid, {
        text: "⚠️ Usage: .filter remove <keyword>"
      })
      return true
    }
    const removed = deleteFilter(jid, keyword)
    await sock.sendMessage(jid, {
      text: removed
        ? `✅ Filter "${keyword}" removed.`
        : `ℹ️ No filter for "${keyword}". See .filter list.`
    })
    return true
  }

  if (action === "add") {
    // ".filter add fees | School fees are ..." — keyword may be
    // a phrase; everything before the pipe is the keyword.
    const pipe = afterAction.indexOf("|")
    const keyword = (pipe === -1 ? "" : afterAction.slice(0, pipe))
      .trim()
      .toLowerCase()
    const reply = pipe === -1 ? "" : afterAction.slice(pipe + 1).trim()

    if (!keyword || !reply) {
      await sock.sendMessage(jid, {
        text: "⚠️ Usage: .filter add <keyword> | <reply> — e.g. .filter add fees | School fees are ₦45,000"
      })
      return true
    }
    if (reply.length > MAX_REPLY_LENGTH) {
      await sock.sendMessage(jid, {
        text: `⚠️ That reply is too long (${reply.length} characters, max ${MAX_REPLY_LENGTH}).`
      })
      return true
    }

    const existing = getFilters(jid)
    const isNew = !(keyword in existing)
    if (isNew && Object.keys(existing).length >= MAX_FILTERS) {
      await sock.sendMessage(jid, {
        text: `⚠️ This group already has ${MAX_FILTERS} filters. Remove one before adding another.`
      })
      return true
    }

    setFilter(jid, keyword, reply)
    await sock.sendMessage(jid, {
      text: `✅ Filter ${isNew ? "added" : "updated"}: when a member says "${keyword}", Seph replies automatically.`
    })
    return true
  }

  await sock.sendMessage(jid, {
    text: [
      "🔎 KEYWORD FILTERS",
      "",
      ".filter add <keyword> | <reply>",
      ".filter list",
      ".filter remove <keyword>"
    ].join("\n")
  })
  return true
}

module.exports = {
  handleFilters,
  checkFilters,
  findFilter,
  cooldownAllows,
  MAX_FILTERS,
  MAX_REPLY_LENGTH,
  COOLDOWN_MS
}
