const { getActivity } = require("../utils/db")
const {
  parseCommand,
  participantIds,
  isOwner,
  sameUser,
  normalizeJid
} = require("../utils/helpers")

const MAX_LISTED = 50
const DAY_MS = 24 * 60 * 60_000

// Which current members have not been seen for at least `days`
// days (or never, since tracking began). Pure, so it can be
// tested with fake metadata and activity.
//
// participants: Baileys group participants ({ id, phoneNumber,
// lid, admin }). activity: { userJid: lastSeenEpochMs }.
function computeInactive(participants, activity, days, now = Date.now()) {
  const cutoff = now - days * DAY_MS
  const inactive = []

  for (const participant of participants || []) {
    const ids = participantIds(participant)
    let lastSeen = null
    for (const id of ids) {
      const seen = activity?.[id]
      if (seen && (lastSeen === null || seen > lastSeen)) lastSeen = seen
    }
    if (lastSeen === null || lastSeen < cutoff) {
      inactive.push({ participant, lastSeen })
    }
  }

  // Never-seen first, then longest-inactive first.
  inactive.sort((a, b) => (a.lastSeen || 0) - (b.lastSeen || 0))
  return inactive
}

function displayId(participant) {
  const jid = participant.phoneNumber || participant.id || ""
  return normalizeJid(jid)
}

function mentionJid(participant) {
  return participant.phoneNumber || participant.id
}

function parseDays(raw, fallback = 7) {
  const days = parseInt(raw, 10)
  if (!Number.isInteger(days) || days < 1 || days > 365) return fallback
  return days
}

const CAVEAT =
  "ℹ️ Activity tracking only covers messages since Seph was added or updated, so long-time quiet members may show as never seen."

// Admin/owner only; index.js has already checked that.
async function handleActivity(sock, jid, msg, text, metadata = null) {
  const { command, rest } = parseCommand(text)
  if (command !== ".listinactive" && command !== ".kickinactive") {
    return false
  }

  if (!jid.endsWith("@g.us")) {
    await sock.sendMessage(jid, {
      text: "⚙️ That command only works inside a group."
    })
    return true
  }

  const meta = metadata || (await sock.groupMetadata(jid).catch(() => null))
  if (!meta) {
    await sock.sendMessage(jid, {
      text: "⚠️ I could not load this group's members. Try again in a moment."
    })
    return true
  }

  const activity = getActivity(jid)

  if (command === ".listinactive") {
    const days = parseDays(rest.trim())
    const inactive = computeInactive(meta.participants, activity, days)

    if (!inactive.length) {
      await sock.sendMessage(jid, {
        text: `✅ Everyone has been active in the last ${days} day${days === 1 ? "" : "s"}.`
      })
      return true
    }

    const shown = inactive.slice(0, MAX_LISTED)
    const lines = shown.map(({ participant, lastSeen }) => {
      const when = lastSeen
        ? `last seen ${new Date(lastSeen).toLocaleDateString("en-GB", {
            timeZone: "Africa/Lagos",
            day: "numeric",
            month: "short",
            year: "numeric"
          })}`
        : "never seen"
      const badge = participant.admin ? " 👮" : ""
      return `• @${displayId(participant)}${badge} — ${when}`
    })

    await sock.sendMessage(jid, {
      text: [
        `😴 INACTIVE ${days}+ DAYS (${inactive.length})`,
        "",
        ...lines,
        inactive.length > shown.length
          ? `…and ${inactive.length - shown.length} more.`
          : "",
        "",
        CAVEAT
      ]
        .filter(line => line !== "")
        .join("\n"),
      mentions: shown.map(({ participant }) => mentionJid(participant))
    })
    return true
  }

  // .kickinactive [days] previews; .kickinactive confirm [days]
  // actually removes. Two steps because removal is hard to undo
  // and the never-seen list can include people who simply have
  // not spoken since tracking began.
  const parts = rest.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const confirm = parts[0] === "confirm"
  const days = parseDays(confirm ? parts[1] : parts[0])

  const botId = sock.user?.id || ""
  const removable = computeInactive(meta.participants, activity, days).filter(
    ({ participant }) => {
      // Never remove admins, the owner, or the bot itself.
      if (participant.admin) return false
      const ids = participantIds(participant)
      if (isOwner(ids)) return false
      if (botId && ids.some(id => sameUser(id, botId))) return false
      return true
    }
  )

  if (!removable.length) {
    await sock.sendMessage(jid, {
      text: `✅ No removable members have been inactive for ${days}+ days. (Admins are never removed.)`
    })
    return true
  }

  if (!confirm) {
    await sock.sendMessage(jid, {
      text: [
        `⚠️ ${removable.length} member${removable.length === 1 ? "" : "s"} inactive for ${days}+ days would be removed. Admins, the owner and Seph are excluded.`,
        "",
        CAVEAT,
        "",
        `Run .listinactive ${days} to see who, then .kickinactive confirm ${days} to remove them.`
      ].join("\n")
    })
    return true
  }

  const targets = removable.map(({ participant }) => mentionJid(participant))
  try {
    await sock.groupParticipantsUpdate(jid, targets, "remove")
  } catch {
    await sock.sendMessage(jid, {
      text: "⚠️ I could not remove those members. Make sure I am a group admin, then try again."
    })
    return true
  }

  await sock.sendMessage(jid, {
    text: `🚫 Removed ${targets.length} member${targets.length === 1 ? "" : "s"} inactive for ${days}+ days.`
  })
  return true
}

module.exports = { handleActivity, computeInactive, parseDays, MAX_LISTED }
