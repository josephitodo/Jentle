const OWNER = process.env.OWNER_NUMBER || "2349120930019"

const badWords = [
  "fuck",
  "shit",
  "idiot",
  "stupid",
  "bastard"
]

// The real message content, unwrapping the containers WhatsApp
// puts around it (disappearing messages, view-once, documents
// with captions). Everything that inspects a message should go
// through this so wrapped messages behave like plain ones.
function unwrapMessage(msg) {
  return (
    msg.message?.ephemeralMessage?.message ||
    msg.message?.viewOnceMessage?.message ||
    msg.message?.viewOnceMessageV2?.message ||
    msg.message?.documentWithCaptionMessage?.message ||
    msg.message ||
    {}
  )
}

function getText(msg) {
  const m = unwrapMessage(msg)

  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ""
  )
}

function isSticker(msg) {
  return Boolean(unwrapMessage(msg).stickerMessage)
}

// Short label for non-text messages, used when a deleted media
// message is reposted by anti-delete and there is no text or
// caption to show. Returns null for plain text messages.
function messageTypeLabel(msg) {
  const m = unwrapMessage(msg)
  if (m.imageMessage) return "[image]"
  if (m.videoMessage) return "[video]"
  if (m.audioMessage) return m.audioMessage.ptt ? "[voice note]" : "[audio]"
  if (m.stickerMessage) return "[sticker]"
  if (m.documentMessage) return "[document]"
  if (m.locationMessage) return "[location]"
  if (m.contactMessage || m.contactsArrayMessage) return "[contact]"
  if (m.pollCreationMessage || m.pollCreationMessageV3) return "[poll]"
  return null
}

// The phone-number part of any JID, in any format WhatsApp sends:
// "234...@s.whatsapp.net", "234...:5@s.whatsapp.net" (linked device)
// or a newer "@lid" identity, which this cannot turn into a number.
function normalizeJid(jid = "") {
  return String(jid).split("@")[0].split(":")[0]
}

function isLid(jid = "") {
  return String(jid).endsWith("@lid")
}

// Every identity a message gives for its sender. Newer WhatsApp
// versions often send an @lid id as `participant` and the real
// phone JID as `participantAlt` (or the other way round), so checks
// must look at all of them instead of trusting one field.
function senderIds(msg) {
  const key = msg.key || {}
  const ids = [
    key.participant,
    key.participantAlt,
    key.remoteJidAlt,
    key.remoteJid
  ].filter(Boolean)
  return [...new Set(ids)]
}

// Everyone @mentioned in a message, as JIDs.
function getMentions(msg) {
  const m = msg.message || {}
  const context =
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    m.documentMessage?.contextInfo ||
    {}
  return context.mentionedJid || []
}

// Newer Baileys versions give each participant both a phone JID
// and an @lid id; older ones only the JID string.
function participantIds(participant) {
  return [participant.id, participant.phoneNumber, participant.lid].filter(
    Boolean
  )
}

function isGroupAdmin(metadata, ids) {
  if (!metadata) return false
  return metadata.participants.some(
    p =>
      p.admin &&
      participantIds(p).some(pid => ids.some(id => sameUser(pid, id)))
  )
}

function isOwnerId(id) {
  return !isLid(id) && normalizeJid(id) === OWNER
}

function isOwner(sender) {
  if (Array.isArray(sender)) return sender.some(isOwnerId)
  return isOwnerId(sender)
}

// Do two ids belong to the same person? Compares phone numbers
// where both sides have one; @lid ids only match themselves.
function sameUser(a, b) {
  if (!a || !b) return false
  if (a === b) return true
  if (isLid(a) || isLid(b)) return false
  return normalizeJid(a) === normalizeJid(b)
}

// Split a message into its command (first word, lowercased)
// and the rest of the text, untouched.
function parseCommand(text = "") {
  const trimmed = text.trim()
  const space = trimmed.indexOf(" ")
  if (space === -1) return { command: trimmed.toLowerCase(), rest: "" }
  return {
    command: trimmed.slice(0, space).toLowerCase(),
    rest: trimmed.slice(space + 1).trim()
  }
}

function isLink(text) {
  return /(https?:\/\/|www\.|chat\.whatsapp\.com|[a-zA-Z0-9-]+\.(com|net|org|ng|io|me|xyz|ly|app|co))/i.test(text)
}

function isSpam(text) {
  const blockedWords = [
    "bet now",
    "loan offer",
    "crypto",
    "airdrop",
    "promo",
    "casino",
    "giveaway",
    "forex"
  ]

  return blockedWords.some(word =>
    text.toLowerCase().includes(word)
  )
}

function isBadWord(text) {
  const lower = text.toLowerCase()
  return badWords.some(word =>
    new RegExp(`\\b${word}\\b`).test(lower)
  )
}

// A group's own banned words (.addword), matched the same way as
// the built-in list: case-insensitive, whole word only, so adding
// "ass" does not flag "class". Words are escaped because admins
// can type anything, including regex characters.
function isCustomBadWord(text, words) {
  if (!words?.length) return false
  const lower = text.toLowerCase()
  return words.some(word => {
    const escaped = String(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    return new RegExp(`\\b${escaped}\\b`).test(lower)
  })
}

// Does the text contain the keyword as a whole word (or whole
// phrase), case-insensitively? Used by keyword filters, so
// "fees" matches "pay your fees" but not "coffee".
function matchesKeyword(text, keyword) {
  if (!text || !keyword) return false
  const escaped = String(keyword)
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  if (!escaped) return false
  return new RegExp(`\\b${escaped}\\b`, "i").test(text)
}

// "3d 4h 12m" style duration, for uptime and mute lengths.
function formatDuration(ms) {
  const totalSeconds = Math.floor(ms / 1000)
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  const parts = []
  if (days) parts.push(`${days}d`)
  if (hours) parts.push(`${hours}h`)
  if (minutes) parts.push(`${minutes}m`)
  if (!parts.length || (!days && !hours)) parts.push(`${seconds}s`)
  return parts.join(" ")
}

// Current date and time in Lagos, e.g. "Thu, 10 Dec 2026, 4:30 PM".
// The server may run in UTC (Heroku), so always format explicitly
// in Joseph's timezone instead of trusting the host clock.
function lagosDateTime(date = new Date()) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  }).format(date)
}

module.exports = {
  OWNER,
  unwrapMessage,
  getText,
  isSticker,
  messageTypeLabel,
  normalizeJid,
  isLid,
  senderIds,
  getMentions,
  participantIds,
  isGroupAdmin,
  isOwner,
  sameUser,
  parseCommand,
  isLink,
  isSpam,
  isBadWord,
  isCustomBadWord,
  matchesKeyword,
  formatDuration,
  lagosDateTime
}
