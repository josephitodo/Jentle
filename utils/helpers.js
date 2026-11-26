const OWNER = "2349120930019"

const badWords = [
  "fuck",
  "shit",
  "idiot",
  "stupid",
  "bastard"
]

function getText(msg) {
  const m =
    msg.message?.ephemeralMessage?.message ||
    msg.message?.viewOnceMessage?.message ||
    msg.message?.viewOnceMessageV2?.message ||
    msg.message?.documentWithCaptionMessage?.message ||
    msg.message ||
    {}

  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ""
  )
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

module.exports = {
  OWNER,
  getText,
  normalizeJid,
  isLid,
  senderIds,
  isOwner,
  sameUser,
  parseCommand,
  isLink,
  isSpam,
  isBadWord
}
