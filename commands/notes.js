const { getNotes, getNote, setNote, deleteNote } = require("../utils/db")
const { parseCommand, senderIds } = require("../utils/helpers")

const MAX_NOTES = 50
const MAX_TEXT_LENGTH = 2000

const USAGE = [
  "📝 NOTES",
  "",
  ".note add <name> | <text> — save a note (admins)",
  ".notes — list saved notes",
  ".note view <name> — read a note",
  ".note remove <name> — delete a note (admins)",
  "",
  "Example: .note add fees | School fees are ₦45,000"
].join("\n")

// Note names are a single lowercase token, so ".note view fees"
// always finds the note saved as "fees".
function cleanName(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)[0]
    .replace(/[^a-z0-9_-]/g, "")
}

// handleNotes(sock, jid, msg, text, canManage)
// Anyone in the group can list and read notes; only the owner
// and group admins (canManage) can add or remove them.
async function handleNotes(sock, jid, msg, text, canManage) {
  const { command, rest } = parseCommand(text)
  if (command !== ".note" && command !== ".notes") return false

  if (!jid.endsWith("@g.us")) {
    await sock.sendMessage(jid, {
      text: "📝 Notes are per group — use them inside a group."
    })
    return true
  }

  // ".notes" is shorthand for ".note list".
  const parts = rest.trim().split(/\s+/).filter(Boolean)
  const action = command === ".notes" ? "list" : (parts[0] || "").toLowerCase()
  const afterAction = rest.trim().slice(parts[0]?.length || 0).trim()

  if (action === "list" || action === "") {
    const notes = getNotes(jid)
    const names = Object.keys(notes).sort()
    await sock.sendMessage(jid, {
      text: names.length
        ? `📝 GROUP NOTES (${names.length})\n\n${names
            .map(name => `• ${name}`)
            .join("\n")}\n\nRead one with .note view <name>`
        : "ℹ️ No notes saved yet. Admins can add one with .note add <name> | <text>"
    })
    return true
  }

  if (action === "view") {
    const name = cleanName(afterAction)
    const note = name ? getNote(jid, name) : null
    if (!note) {
      await sock.sendMessage(jid, {
        text: name
          ? `ℹ️ No note called "${name}". See .notes for the list.`
          : "⚠️ Usage: .note view <name>"
      })
      return true
    }
    await sock.sendMessage(jid, {
      text: `📝 ${name}\n\n${note.text}`
    })
    return true
  }

  if (action === "add" || action === "remove") {
    if (!canManage) {
      await sock.sendMessage(jid, {
        text: "🛡️ Only the owner and group admins can add or remove notes."
      })
      return true
    }

    if (action === "remove") {
      const name = cleanName(afterAction)
      if (!name) {
        await sock.sendMessage(jid, {
          text: "⚠️ Usage: .note remove <name>"
        })
        return true
      }
      const removed = deleteNote(jid, name)
      await sock.sendMessage(jid, {
        text: removed
          ? `✅ Note "${name}" removed.`
          : `ℹ️ No note called "${name}".`
      })
      return true
    }

    // ".note add fees | School fees are ..." — the name is the
    // first token before the pipe, the rest is the note text.
    const pipe = afterAction.indexOf("|")
    const name = cleanName(pipe === -1 ? afterAction : afterAction.slice(0, pipe))
    const noteText = pipe === -1 ? "" : afterAction.slice(pipe + 1).trim()

    if (!name || !noteText) {
      await sock.sendMessage(jid, {
        text: "⚠️ Usage: .note add <name> | <text> — e.g. .note add fees | School fees are ₦45,000"
      })
      return true
    }
    if (noteText.length > MAX_TEXT_LENGTH) {
      await sock.sendMessage(jid, {
        text: `⚠️ That note is too long (${noteText.length} characters, max ${MAX_TEXT_LENGTH}).`
      })
      return true
    }

    const existing = getNotes(jid)
    const isNew = !existing[name]
    if (isNew && Object.keys(existing).length >= MAX_NOTES) {
      await sock.sendMessage(jid, {
        text: `⚠️ This group already has ${MAX_NOTES} notes. Remove one before adding another.`
      })
      return true
    }

    const ids = senderIds(msg)
    setNote(jid, name, {
      text: noteText,
      by: ids.find(id => !id.endsWith("@lid")) || ids[0] || "",
      at: Date.now()
    })
    await sock.sendMessage(jid, {
      text: `✅ Note "${name}" ${isNew ? "saved" : "updated"}. Read it with .note view ${name}`
    })
    return true
  }

  await sock.sendMessage(jid, { text: USAGE })
  return true
}

module.exports = { handleNotes, cleanName, MAX_NOTES, MAX_TEXT_LENGTH }
