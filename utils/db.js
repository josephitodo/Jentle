const fs = require("fs")
const path = require("path")

// Always the database.json next to index.js, wherever the bot is
// started from — not a file relative to the caller's folder.
const DB_FILE = path.join(__dirname, "..", "database.json")

const GROUP_DEFAULTS = {
  antilink: true,
  antispam: true,
  antibadword: false,
  autokick: true,
  welcome: true
}

let cache = null

function emptyDB() {
  return { groups: {}, warnings: {}, rules: {} }
}

function loadDB() {
  if (cache) return cache

  try {
    if (!fs.existsSync(DB_FILE)) {
      cache = emptyDB()
      saveDB(cache)
      return cache
    }
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"))
    cache = {
      groups: parsed.groups || {},
      warnings: parsed.warnings || {},
      rules: parsed.rules || {}
    }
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
function saveDB(data) {
  cache = data
  const tmp = DB_FILE + ".tmp"
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2))
  fs.renameSync(tmp, DB_FILE)
}

function getGroup(groupId) {
  const db = loadDB()

  if (!db.groups[groupId]) {
    db.groups[groupId] = { ...GROUP_DEFAULTS }
    saveDB(db)
  } else {
    // Fill in any settings added after this group was first saved.
    db.groups[groupId] = { ...GROUP_DEFAULTS, ...db.groups[groupId] }
  }

  return db.groups[groupId]
}

function updateGroup(groupId, key, value) {
  const db = loadDB()
  if (!db.groups[groupId]) db.groups[groupId] = { ...GROUP_DEFAULTS }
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

function setRules(groupId, text) {
  const db = loadDB()
  db.rules[groupId] = text
  saveDB(db)
}

function getRules(groupId) {
  const db = loadDB()
  return db.rules[groupId] || "No rules set."
}

module.exports = {
  loadDB,
  saveDB,
  getGroup,
  updateGroup,
  getWarnings,
  setWarnings,
  resetWarnings,
  setRules,
  getRules
}
