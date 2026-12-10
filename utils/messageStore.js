// Bounded in-memory store of recent group messages, so
// anti-delete can repost a message after its sender deletes it.
//
// In memory only, on purpose: the store exists to catch
// delete-and-run within a short window, and keeping copies of
// everyone's messages in the database would be a privacy and
// size problem. A restart simply forgets recent messages.
//
// Entries are keyed by group + message id (ids are only unique
// per chat in practice) and evicted oldest-first once the cap
// is reached, using the Map's insertion order.

const MAX_ENTRIES = 2000

function createMessageStore(maxEntries = MAX_ENTRIES) {
  const entries = new Map()

  const keyFor = (groupJid, id) => `${groupJid}|${id}`

  return {
    // entry: { groupJid, senderJid, text, type, at }
    set(groupJid, id, entry) {
      if (!groupJid || !id) return
      const key = keyFor(groupJid, id)
      // Re-insert so a repeated id counts as newest.
      entries.delete(key)
      entries.set(key, entry)
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value
        entries.delete(oldest)
      }
    },

    get(groupJid, id) {
      return entries.get(keyFor(groupJid, id)) || null
    },

    // Remove and return the entry, so a deletion is only ever
    // reposted once even if WhatsApp repeats the event.
    take(groupJid, id) {
      const key = keyFor(groupJid, id)
      const entry = entries.get(key) || null
      if (entry) entries.delete(key)
      return entry
    },

    get size() {
      return entries.size
    }
  }
}

// The one store the running bot uses; tests build their own
// with createMessageStore and a smaller cap.
const messageStore = createMessageStore()

module.exports = { createMessageStore, messageStore, MAX_ENTRIES }
