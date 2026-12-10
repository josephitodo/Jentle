const fs = require("fs")
const path = require("path")

// Always the database.json next to index.js, wherever the bot is
// started from — not a file relative to the caller's folder.
const DB_FILE = path.join(__dirname, "..", "database.json")

const GROUP_DEFAULTS = {
  antilink: true,
  antispam: true,
  antibadword: false,
  antiflood: true,
  antitag: false,
  antiraid: false,
  antisticker: false,
  antidelete: false,
  autokick: true,
  welcome: true,
  // Warnings needed before auto-kick (when autokick is on).
  warnlimit: 3,
  // Extra bad words for this group, on top of the built-in list.
  badwords: [],
  // Custom welcome/goodbye texts; empty means use the defaults.
  // "@user" inside the text is replaced with a mention.
  welcomeMessage: "",
  goodbyeMessage: ""
}

let cache = null

// When set (Heroku), the whole database object is persisted as a
// single MongoDB document instead of database.json, because the
// dyno filesystem is wiped on every restart. The in-memory cache
// stays the source of truth while running, so every caller keeps
// the same synchronous API.
let mongoCollection = null
let persistTimer = null
let persistInFlight = false
let persistQueued = false

async function initMongoDB(collection) {
  mongoCollection = collection
  const doc = await collection.findOne({ _id: "state" })
  if (doc && doc.data) {
    cache = normaliseDB(doc.data)
  } else {
    cache = emptyDB()
    await persistNow()
  }
  return cache
}

async function persistNow() {
  if (!mongoCollection || !cache) return
  if (persistInFlight) {
    persistQueued = true
    return
  }
  persistInFlight = true
  try {
    await mongoCollection.replaceOne(
      { _id: "state" },
      { _id: "state", data: cache },
      { upsert: true }
    )
  } catch (err) {
    console.log("⚠️ Could not save settings to MongoDB:", err.message)
  } finally {
    persistInFlight = false
    if (persistQueued) {
      persistQueued = false
      persistNow()
    }
  }
}

// Debounced: moderation can save several times in a burst, and
// one write of the latest state is enough.
function schedulePersist() {
  if (persistTimer) return
  persistTimer = setTimeout(() => {
    persistTimer = null
    persistNow()
  }, 500)
}

function emptyDB() {
  return {
    groups: {},
    warnings: {},
    rules: {},
    muted: {},
    notes: {},
    filters: {},
    activity: {},
    botSettings: { anticall: false }
  }
}

// Fill in top-level sections added after a database was first
// saved, so older files/documents keep working.
function normaliseDB(parsed) {
  const empty = emptyDB()
  return {
    groups: parsed.groups || {},
    warnings: parsed.warnings || {},
    rules: parsed.rules || {},
    muted: parsed.muted || {},
    notes: parsed.notes || {},
    filters: parsed.filters || {},
    activity: parsed.activity || {},
    botSettings: { ...empty.botSettings, ...(parsed.botSettings || {}) }
  }
}

function loadDB() {
  if (cache) return cache

  // On Heroku initMongoDB() runs before the bot starts, so the
  // cache is already filled. Reaching here with Mongo enabled
  // means init was skipped — start empty rather than reading a
  // database.json that will be wiped on restart anyway.
  if (mongoCollection) {
    cache = emptyDB()
    return cache
  }

  try {
    if (!fs.existsSync(DB_FILE)) {
      cache = emptyDB()
      saveDB(cache)
      return cache
    }
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"))
    cache = normaliseDB(parsed)
  } catch {
    // A corrupt file used to break every command. Keep a copy of it
    // for inspection and start from a clean database instead.
    try {
      fs.renameSync(DB_FILE, DB_FILE + ".corrupt-" + Date.now())
    } catch {}
    cache = emptyDB()
    saveDB(cache)
  }

  return cache
}

// Write to a temp file, then rename over the real one: a crash or
// kill mid-write can no longer leave database.json half-written.
// With MongoDB enabled, persist there instead of to disk.
function saveDB(data) {
  cache = data
  if (mongoCollection) {
    schedulePersist()
    return
  }
  const tmp = DB_FILE + ".tmp"
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2))
  fs.renameSync(tmp, DB_FILE)
}

function getGroup(groupId) {
  const db = loadDB()

  if (!db.groups[groupId]) {
    db.groups[groupId] = { ...GROUP_DEFAULTS, badwords: [] }
    saveDB(db)
  } else {
    // Fill in any settings added after this group was first saved.
    db.groups[groupId] = { ...GROUP_DEFAULTS, ...db.groups[groupId] }
    // Never hand out the shared defaults array: callers build a
    // new list and save it, but a stray push would otherwise
    // leak one group's bad words into every other group.
    if (!Array.isArray(db.groups[groupId].badwords)) {
      db.groups[groupId].badwords = []
    } else {
      db.groups[groupId].badwords = [...db.groups[groupId].badwords]
    }
  }

  return db.groups[groupId]
}

function updateGroup(groupId, key, value) {
  const db = loadDB()
  if (!db.groups[groupId]) {
    db.groups[groupId] = { ...GROUP_DEFAULTS, badwords: [] }
  }
  db.groups[groupId][key] = value
  saveDB(db)
}

function getWarnings(groupId, user) {
  const db = loadDB()
  if (!db.warnings[groupId]) db.warnings[groupId] = {}
  return db.warnings[groupId][user] || 0
}

function setWarnings(groupId, user, count) {
  const db = loadDB()
  if (!db.warnings[groupId]) db.warnings[groupId] = {}
  db.warnings[groupId][user] = count
  saveDB(db)
}

function resetWarnings(groupId, user) {
  const db = loadDB()
  if (!db.warnings[groupId]) return
  delete db.warnings[groupId][user]
  saveDB(db)
}

// Everyone with at least one warning in this group, as
// { userJid: count }. A copy, so callers cannot mutate the cache.
function getAllWarnings(groupId) {
  const db = loadDB()
  const all = db.warnings[groupId] || {}
  const result = {}
  for (const [user, count] of Object.entries(all)) {
    if (count > 0) result[user] = count
  }
  return result
}

function clearWarnings(groupId) {
  const db = loadDB()
  if (!db.warnings[groupId]) return
  db.warnings[groupId] = {}
  saveDB(db)
}

// Mutes are stored as { groupId: { userJid: expiryEpochMs } }.
// Expired mutes are cleaned up lazily whenever they are read,
// so no background timer is needed to unmute people.
function setMute(groupId, user, expiryMs) {
  const db = loadDB()
  if (!db.muted) db.muted = {}
  if (!db.muted[groupId]) db.muted[groupId] = {}
  db.muted[groupId][user] = expiryMs
  saveDB(db)
}

function clearMute(groupId, user) {
  const db = loadDB()
  if (!db.muted?.[groupId]?.[user]) return false
  delete db.muted[groupId][user]
  saveDB(db)
  return true
}

// Expiry time of the user's mute, or 0 if they are not muted.
function getMuteExpiry(groupId, user) {
  const db = loadDB()
  const expiry = db.muted?.[groupId]?.[user]
  if (!expiry) return 0
  if (expiry <= Date.now()) {
    delete db.muted[groupId][user]
    saveDB(db)
    return 0
  }
  return expiry
}

// Everyone currently muted in this group, as { userJid: expiry }.
function getMuted(groupId) {
  const db = loadDB()
  const all = db.muted?.[groupId] || {}
  const result = {}
  let pruned = false
  for (const [user, expiry] of Object.entries(all)) {
    if (expiry > Date.now()) {
      result[user] = expiry
    } else {
      delete all[user]
      pruned = true
    }
  }
  if (pruned) saveDB(db)
  return result
}

function setRules(groupId, text) {
  const db = loadDB()
  db.rules[groupId] = text
  saveDB(db)
}

function getRules(groupId) {
  const db = loadDB()
  return db.rules[groupId] || "No rules set."
}

// ---- Bot-wide settings (not per group) ----------------------------
// e.g. anticall. Stored alongside everything else so both the
// file and Mongo modes persist them the same way.
function getBotSettings() {
  const db = loadDB()
  if (!db.botSettings) db.botSettings = { anticall: false }
  return { ...db.botSettings }
}

function setBotSetting(key, value) {
  const db = loadDB()
  if (!db.botSettings) db.botSettings = { anticall: false }
  db.botSettings[key] = value
  saveDB(db)
}

// ---- Group notes ----------------------------------------------------
// notes: { groupId: { name: { text, by, at } } }
function getNotes(groupId) {
  const db = loadDB()
  return { ...(db.notes?.[groupId] || {}) }
}

function getNote(groupId, name) {
  const db = loadDB()
  return db.notes?.[groupId]?.[name] || null
}

function setNote(groupId, name, note) {
  const db = loadDB()
  if (!db.notes) db.notes = {}
  if (!db.notes[groupId]) db.notes[groupId] = {}
  db.notes[groupId][name] = note
  saveDB(db)
}

function deleteNote(groupId, name) {
  const db = loadDB()
  if (!db.notes?.[groupId]?.[name]) return false
  delete db.notes[groupId][name]
  saveDB(db)
  return true
}

// ---- Keyword filters -------------------------------------------------
// filters: { groupId: { keyword: reply } }
function getFilters(groupId) {
  const db = loadDB()
  return { ...(db.filters?.[groupId] || {}) }
}

function setFilter(groupId, keyword, reply) {
  const db = loadDB()
  if (!db.filters) db.filters = {}
  if (!db.filters[groupId]) db.filters[groupId] = {}
  db.filters[groupId][keyword] = reply
  saveDB(db)
}

function deleteFilter(groupId, keyword) {
  const db = loadDB()
  if (!db.filters?.[groupId]?.[keyword]) return false
  delete db.filters[groupId][keyword]
  saveDB(db)
  return true
}

// ---- Activity tracking -----------------------------------------------
// activity: { groupId: { userJid: lastSeenEpochMs } }
// Updated on every group message, so persistence is throttled:
// the in-memory cache is always current, and the stored copy is
// refreshed at most every 30 seconds (any other save in between
// carries the latest activity along with it).
let lastActivitySave = 0

function recordActivity(groupId, user, at = Date.now()) {
  const db = loadDB()
  if (!db.activity) db.activity = {}
  if (!db.activity[groupId]) db.activity[groupId] = {}
  db.activity[groupId][user] = at
  if (at - lastActivitySave >= 30_000) {
    lastActivitySave = at
    saveDB(db)
  }
}

function getActivity(groupId) {
  const db = loadDB()
  return { ...(db.activity?.[groupId] || {}) }
}

module.exports = {
  GROUP_DEFAULTS,
  initMongoDB,
  loadDB,
  saveDB,
  getGroup,
  updateGroup,
  getWarnings,
  setWarnings,
  resetWarnings,
  getAllWarnings,
  clearWarnings,
  setMute,
  clearMute,
  getMuteExpiry,
  getMuted,
  setRules,
  getRules,
  getBotSettings,
  setBotSetting,
  getNotes,
  getNote,
  setNote,
  deleteNote,
  getFilters,
  setFilter,
  deleteFilter,
  recordActivity,
  getActivity
}
