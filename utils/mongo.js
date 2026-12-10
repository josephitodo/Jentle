// MongoDB connection, used when MONGODB_URI is set (Heroku).
// On hosts with an ephemeral disk (Heroku dynos restart daily and
// wipe the filesystem) the WhatsApp session and group settings
// cannot live in local files, so they live in MongoDB instead.
// Without MONGODB_URI the bot keeps using local files, as before.

const { MongoClient } = require("mongodb")

let client = null
let db = null

async function connectMongo(uri) {
  if (db) return db

  client = new MongoClient(uri, {
    // Fail fast at startup if the URI or network access is wrong,
    // instead of hanging silently.
    serverSelectionTimeoutMS: 15000
  })
  await client.connect()

  // Database name comes from the connection string; default to
  // "seph" if the string does not name one.
  db = client.db()
  if (!db.databaseName || db.databaseName === "test") {
    db = client.db("seph")
  }

  return db
}

module.exports = { connectMongo }
