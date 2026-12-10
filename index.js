const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason
} = require("@whiskeysockets/baileys")

const pino = require("pino")

const {
  getText,
  senderIds,
  getMentions,
  isGroupAdmin,
  isOwner,
  parseCommand,
  isLink,
  isSpam,
  isBadWord,
  isCustomBadWord,
  isSticker,
  messageTypeLabel
} = require("./utils/helpers")

const {
  initMongoDB,
  getGroup,
  getWarnings,
  setWarnings,
  resetWarnings,
  getMuteExpiry,
  getRules,
  getBotSettings,
  recordActivity
} = require("./utils/db")

const { connectMongo } = require("./utils/mongo")
const { useMongoAuthState } = require("./utils/authState")
const { messageStore } = require("./utils/messageStore")

const { showMenu } = require("./commands/menu")
const { showSettings } = require("./commands/settings")
const { handleModeration, handleAntiCall } = require("./commands/moderation")
const { handleAdmin } = require("./commands/admin")
const { handleGroup } = require("./commands/group")
const { handleTools } = require("./commands/tools")
const { handleFun } = require("./commands/fun")
const { handleNotes } = require("./commands/notes")
const { handleFilters, checkFilters } = require("./commands/filters")
const { handleActivity } = require("./commands/activity")

// The owner's number (commands, admin rights) and the number the
// bot itself pairs with. They can differ: on Heroku the bot runs
// on its own dedicated number, while Joseph stays the owner.
const OWNER_NUMBER = process.env.OWNER_NUMBER || "2349120930019"
const BOT_NUMBER = process.env.BOT_NUMBER || OWNER_NUMBER

// With MONGODB_URI set (Heroku), the WhatsApp session and group
// settings live in MongoDB because the dyno disk is wiped on
// every restart. Without it, local files are used as before.
const MONGODB_URI = process.env.MONGODB_URI || ""
let mongoDb = null
let clearStoredAuth = null

const fs = require("fs")

// The WhatsApp encryption library prints a full session dump to the
// console every time a session closes. On hosts with a small console
// log this buries everything else, so drop just those dumps.
const _consoleLog = console.log.bind(console)
console.log = (...args) => {
  const first = args[0]
  if (
    typeof first === "string" &&
    (first.startsWith("Closing session") ||
      first.startsWith("Session error") ||
      first.startsWith("Failed to decrypt"))
  ) {
    return
  }
  _consoleLog(...args)
}

// Append received messages to a small file so message handling can be
// checked even when the console log has scrolled away.
function logEvent(line) {
  try {
    fs.appendFileSync(
      "events.log",
      `${new Date().toISOString()} ${line}\n`
    )
  } catch {}
}

// ---- Connection state -------------------------------------------------
// One socket, one pending reconnect at a time. The old code started a
// new socket on every disconnect without closing the old one, which
// corrupted the saved session and caused the decrypt errors.
let sock = null
let reconnectTimer = null
let reconnectAttempts = 0
let pairingRequested = false

function scheduleReconnect(reasonCode) {
  if (reconnectTimer) return

  // WhatsApp asks for a quick restart after pairing (515).
  const quick = reasonCode === DisconnectReason.restartRequired
  const delay = quick
    ? 1000
    : Math.min(30000, 2000 * 2 ** reconnectAttempts)

  reconnectAttempts++
  console.log(`🔄 Reconnecting in ${Math.round(delay / 1000)}s...`)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    startBot()
  }, delay)
}

// ---- Group metadata cache --------------------------------------------
// The old code fetched the full member list for every message.
const metadataCache = new Map()
const METADATA_TTL = 60_000

async function getMetadata(jid) {
  const cached = metadataCache.get(jid)
  if (cached && Date.now() - cached.at < METADATA_TTL) return cached.data

  try {
    const data = await sock.groupMetadata(jid)
    metadataCache.set(jid, { at: Date.now(), data })
    return data
  } catch (err) {
    // A failed member-list lookup must not kill the message being
    // handled. Callers treat null as "no admin information".
    logEvent(`META_ERR ${jid}: ${err.message}`)
    return null
  }
}

// ---- Anti-flood / anti-raid trackers -----------------------------------
// In memory only: a restart forgetting who flooded a minute ago
// is harmless, and these would be wasteful to persist.
const floodTracker = new Map() // "group|user" -> [timestamps]
const FLOOD_LIMIT = 6 // messages...
const FLOOD_WINDOW_MS = 10_000 // ...within this window

const joinTracker = new Map() // group -> [join timestamps]
const raidTimers = new Map() // group -> reopen timer
const RAID_LIMIT = 5 // joins...
const RAID_WINDOW_MS = 60_000 // ...within this window
const RAID_CLOSE_MS = 10 * 60_000 // group stays closed this long

// Record an event and return how many happened inside the window.
function trackEvent(map, key, windowMs) {
  const now = Date.now()
  const recent = (map.get(key) || []).filter(t => now - t < windowMs)
  recent.push(now)
  // Bound memory on long runs, like the processed-message guard.
  if (map.size > 5000) map.clear()
  map.set(key, recent)
  return recent.length
}

// ---- Anti-call notice throttle -----------------------------------------
const lastCallNotice = new Map() // caller JID -> last notice time

// ---- Processed-message guard ------------------------------------------
// Bounded, so it cannot grow forever and eat memory on long runs.
const processedMessages = new Set()
const MAX_PROCESSED = 5000

function alreadyProcessed(id) {
  if (!id) return false
  if (processedMessages.has(id)) return true
  if (processedMessages.size >= MAX_PROCESSED) processedMessages.clear()
  processedMessages.add(id)
  return false
}

// ---- Bot ---------------------------------------------------------------
async function startBot() {
  try {
    let state, saveCreds
    if (MONGODB_URI) {
      if (!mongoDb) {
        mongoDb = await connectMongo(MONGODB_URI)
        await initMongoDB(mongoDb.collection("state"))
        console.log("🗄️ Connected to MongoDB for session and settings.")
      }
      const auth = await useMongoAuthState(mongoDb.collection("auth"))
      state = auth.state
      saveCreds = auth.saveCreds
      clearStoredAuth = auth.clearAuth
    } else {
      ;({ state, saveCreds } = await useMultiFileAuthState("auth"))
      clearStoredAuth = null
    }

    // A failed version lookup used to kill the bot before it even
    // tried to connect. Fall back to the library's built-in version.
    let version
    try {
      ;({ version } = await fetchLatestBaileysVersion())
    } catch {
      console.log("⚠️ Could not fetch the latest WhatsApp version, using the built-in one.")
    }

    if (sock) {
      try {
        sock.ev.removeAllListeners()
        sock.end()
      } catch {}
      sock = null
    }

    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: pino({ level: "silent" }),
      printQRInTerminal: false,
      // Do not sync chat history on pairing: a fresh linked device is
      // otherwise flooded with old messages it cannot decrypt, which
      // buries new messages in "Bad MAC" errors for a long time.
      syncFullHistory: false,
      browser: ["Ubuntu", "Chrome", "20.0.04"]
    })

    sock.ev.on("creds.update", saveCreds)

    if (!sock.authState.creds.registered && !pairingRequested) {
      pairingRequested = true
      // Pairing codes expire quickly, and on Heroku the code has
      // to be read from the logs and relayed to the phone, so
      // keep issuing a fresh one every two minutes until paired.
      let pairingAttempts = 0
      const requestCode = async () => {
        if (sock?.authState.creds.registered) {
          pairingRequested = false
          return
        }
        pairingAttempts++
        try {
          const code = await sock.requestPairingCode(BOT_NUMBER)
          console.log(`🔑 Pairing Code: ${code}`)
        } catch (err) {
          console.log("Pairing failed:", err.message)
        }
        if (pairingAttempts < 15) {
          setTimeout(requestCode, 120_000)
        } else {
          pairingRequested = false
          console.log(
            "⚠️ Still not paired after several codes. Restart the bot to try again."
          )
        }
      }
      setTimeout(requestCode, 3000)
    }

    sock.ev.on("connection.update", ({ connection, lastDisconnect }) => {
      if (connection === "open") {
        reconnectAttempts = 0
        console.log("✅ Connected successfully!")
      }

      if (connection === "close") {
        const reason = lastDisconnect?.error?.output?.statusCode

        if (
          reason === DisconnectReason.loggedOut ||
          reason === DisconnectReason.badSession
        ) {
          if (clearStoredAuth) {
            // On Heroku there is no auth folder to delete by
            // hand: wipe the stored session and reconnect so a
            // fresh pairing code is issued.
            console.log(
              "❌ Session logged out or corrupt. Clearing stored session and re-pairing..."
            )
            pairingRequested = false
            clearStoredAuth()
              .catch(err =>
                console.log("Could not clear session:", err.message)
              )
              .finally(() => scheduleReconnect())
          } else {
            console.log(
              "❌ Logged out or corrupt session. Delete the auth folder and restart the bot to pair again."
            )
          }
          return
        }

        scheduleReconnect(reason)
      }
    })

    sock.ev.on("group-participants.update", async update => {
      try {
        const settings = getGroup(update.id)

        // Anti-raid: a burst of joins closes the group for ten
        // minutes. Checked before welcomes so a raid does not
        // also spam the group with welcome messages.
        if (update.action === "add" && settings.antiraid) {
          let joins = 0
          for (let n = 0; n < update.participants.length; n++) {
            joins = trackEvent(joinTracker, update.id, RAID_WINDOW_MS)
          }

          if (joins > RAID_LIMIT && !raidTimers.has(update.id)) {
            await sock.groupSettingUpdate(update.id, "announcement")
            await sock.sendMessage(update.id, {
              text: "🚨 Anti-raid: too many people joined at once, so the group is closed for 10 minutes. Admins can reopen it sooner with .group open."
            })
            logEvent(`RAID ${update.id}: ${joins} joins, group closed`)

            const timer = setTimeout(async () => {
              raidTimers.delete(update.id)
              joinTracker.delete(update.id)
              try {
                await sock.groupSettingUpdate(update.id, "not_announcement")
                await sock.sendMessage(update.id, {
                  text: "✅ Anti-raid: the group is open again."
                })
              } catch (err) {
                console.log("Anti-raid reopen error:", err.message)
              }
            }, RAID_CLOSE_MS)
            raidTimers.set(update.id, timer)
          }

          // While raid mode is active, skip the welcomes.
          if (raidTimers.has(update.id)) return
        }

        if (!settings.welcome) return

        for (const raw of update.participants) {
          // Participants arrive as JID strings on older Baileys and
          // as objects on newer versions — handle both.
          const participant =
            typeof raw === "string" ? raw : raw.id || raw.phoneNumber || ""
          if (!participant) continue
          const mention = participant.split("@")[0]

          if (update.action === "add") {
            const custom = settings.welcomeMessage
            await sock.sendMessage(update.id, {
              text: custom
                ? custom.replace(/@user/gi, `@${mention}`)
                : `👋 Welcome @${mention}`,
              mentions: [participant]
            })
          }

          if (update.action === "remove") {
            const custom = settings.goodbyeMessage
            await sock.sendMessage(update.id, {
              text: custom
                ? custom.replace(/@user/gi, `@${mention}`)
                : `👋 Goodbye @${mention}`,
              mentions: [participant]
            })
          }
        }
      } catch (err) {
        console.log("Welcome error:", err.message)
      }
    })

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      // "notify" only: history sync ("append") after a reconnect used
      // to re-run old commands and re-warn people for old messages.
      if (type !== "notify") return

      for (const msg of messages) {
        try {
          await handleMessage(msg)
        } catch (err) {
          console.log("Message error:", err.message)
          logEvent(`ERR ${err.message}`)
        }
      }
    })

    // Anti-delete: Baileys reports a "delete for everyone" as a
    // messages.update with update.message === null (the REVOKE
    // protocol message). The update key carries the deleted
    // message's id and chat; its participant is who deleted it.
    sock.ev.on("messages.update", async updates => {
      for (const { key, update } of updates) {
        try {
          if (!key?.remoteJid?.endsWith("@g.us")) continue
          if (update?.message !== null) continue
          await handleDeletedMessage(key)
        } catch (err) {
          console.log("Anti-delete error:", err.message)
        }
      }
    })

    // Anti-call: reject incoming calls to the bot's number when
    // the owner has enabled it, and tell the caller why. The
    // explanation message is rate-limited per caller so repeated
    // calls do not turn into message spam.
    sock.ev.on("call", async calls => {
      if (!getBotSettings().anticall) return
      for (const call of calls) {
        try {
          if (call.status !== "offer") continue
          await sock.rejectCall(call.id, call.from)
          logEvent(`CALL_REJECTED from ${call.from}`)

          const last = lastCallNotice.get(call.from) || 0
          if (Date.now() - last > 5 * 60_000) {
            if (lastCallNotice.size > 1000) lastCallNotice.clear()
            lastCallNotice.set(call.from, Date.now())
            await sock.sendMessage(call.from, {
              text: "📵 This is Seph, a group management bot. Calls are not accepted on this number — please send a message instead."
            })
          }
        } catch (err) {
          console.log("Anti-call error:", err.message)
        }
      }
    })
  } catch (err) {
    console.log("Startup error:", err.message)
    scheduleReconnect()
  }
}

// A group message was deleted for everyone. Repost it if the
// group has anti-delete on and we still hold a copy. Deletions
// by the owner, group admins or the bot itself are never
// reposted — admins deleting a member's message is moderation,
// not something to undo.
async function handleDeletedMessage(key) {
  const entry = messageStore.take(key.remoteJid, key.id)
  if (!entry) return

  const settings = getGroup(key.remoteJid)
  if (!settings.antidelete) return

  const deleterIds = [key.participant, key.participantAlt].filter(Boolean)
  if (isOwner([entry.senderJid]) || isOwner(deleterIds)) return

  const metadata = await getMetadata(key.remoteJid)
  if (metadata) {
    if (isGroupAdmin(metadata, [entry.senderJid])) return
    if (deleterIds.length && isGroupAdmin(metadata, deleterIds)) return
  }

  const mention = entry.senderJid.split("@")[0]
  logEvent(`ANTIDELETE ${key.remoteJid} reposted from ${entry.senderJid}`)
  await sock.sendMessage(key.remoteJid, {
    text: `🗑️ @${mention} deleted a message:\n\n${entry.text}`,
    mentions: [entry.senderJid]
  })
}

async function handleMessage(msg) {
  if (!msg?.message) return
  const jid = msg.key.remoteJid
  if (!jid || jid === "status@broadcast") return
  if (alreadyProcessed(msg.key.id)) return

  const ids = senderIds(msg)
  const text = getText(msg)
  const { command, rest } = parseCommand(text)
  const owner = isOwner(ids)
  const isGroup = jid.endsWith("@g.us")

  // The sender's phone JID where WhatsApp gave one, so records
  // (warnings, mutes, activity) stay under one identity.
  const senderKey = ids.find(id => !id.endsWith("@lid")) || ids[0]

  if (isGroup && !msg.key.fromMe) {
    // Activity tracking for .listinactive / .kickinactive.
    if (senderKey) recordActivity(jid, senderKey)

    // Anti-delete store: only kept for groups that enabled it,
    // so Seph is not holding copies of messages needlessly.
    // Media without a caption is stored as a type label.
    if (getGroup(jid).antidelete && senderKey) {
      const label = messageTypeLabel(msg)
      const storedText = text || label
      if (storedText) {
        messageStore.set(jid, msg.key.id, {
          groupJid: jid,
          senderJid: senderKey,
          text: storedText,
          type: label || "text",
          at: Date.now()
        })
      }
    }
  }

  // Anti-sticker: stickers carry no text, so this runs before
  // the empty-text return below. Silent delete, no warning;
  // owner and admins are immune like all auto-moderation.
  if (isGroup && !msg.key.fromMe && !owner && isSticker(msg)) {
    if (getGroup(jid).antisticker) {
      const metadata = await getMetadata(jid)
      if (!isGroupAdmin(metadata, ids)) {
        logEvent(`ANTISTICKER ${jid} from ${senderKey}`)
        await sock.sendMessage(jid, {
          delete: {
            remoteJid: jid,
            fromMe: false,
            id: msg.key.id,
            participant: msg.key.participant || senderKey
          }
        })
      }
    }
    return
  }

  if (!text) return

  console.log("Incoming:", text.trim().toLowerCase())
  logEvent(`IN ${jid} from ${ids[0] || "?"}: ${text.trim().slice(0, 120)}`)

  // Commands anyone can use, anywhere
  if (command === ".menu") {
    await showMenu(sock, jid, msg, rest)
    return
  }

  if (command === ".ping") {
    await sock.sendMessage(jid, {
      text: "🏓 Pong! Seph is online."
    })
    logEvent(`PONG_SENT to ${jid}`)
    return
  }

  if (command === ".rules") {
    if (!isGroup) {
      await sock.sendMessage(jid, {
        text: "📜 Rules are per group — send .rules inside a group."
      })
      return
    }
    await sock.sendMessage(jid, {
      text: `📜 RULES\n\n${getRules(jid)}`
    })
    return
  }

  if (await handleFun(sock, jid, msg, text)) return

  // Work out admin rights once, only when they might matter:
  // for group commands, and for the moderation check below.
  let metadata = null
  let admin = false
  if (isGroup && (owner || command.startsWith("."))) {
    metadata = await getMetadata(jid)
    admin = isGroupAdmin(metadata, ids)
  }

  // Owner and group admins can run the bot's commands in groups.
  // In a private chat, commands stay owner-only.
  const canCommand = owner || (isGroup && admin)

  // Notes: anyone in the group can list and read them; adding
  // and removing stays with the owner and admins.
  if (command === ".note" || command === ".notes") {
    await handleNotes(sock, jid, msg, text, canCommand)
    return
  }

  if (canCommand) {
    if (command === ".settings") {
      if (!isGroup) {
        await sock.sendMessage(jid, {
          text: "⚙️ Settings are per group — send .settings inside a group."
        })
        return
      }
      await showSettings(sock, jid)
      return
    }

    if (await handleAntiCall(sock, jid, text, owner)) return
    if (await handleModeration(sock, jid, text)) return
    if (isGroup && (await handleAdmin(sock, jid, msg, text, metadata))) return
    if (await handleGroup(sock, jid, text)) return
    if (await handleTools(sock, jid, msg, text)) return
    if (await handleFilters(sock, jid, msg, text)) return
    if (isGroup && (await handleActivity(sock, jid, msg, text, metadata))) return
    if (command.startsWith(".")) return
  }

  // Automatic moderation: groups only, and never against the owner,
  // group admins, or the bot's own messages.
  if (!isGroup) return
  if (msg.key.fromMe) return
  if (owner) return

  if (!metadata) metadata = await getMetadata(jid)
  if (isGroupAdmin(metadata, ids)) {
    if (isLink(text) || isSpam(text) || isBadWord(text)) {
      logEvent(`MOD_SKIP_ADMIN ${jid} from ${ids[0] || "?"}: ${text.trim().slice(0, 80)}`)
    }
    return
  }

  const settings = getGroup(jid)

  // Muted members: delete silently, no warning. Checked against
  // every identity the message carries, in case the mute was
  // stored under a different form of the sender's id.
  const muted = [...new Set([senderKey, ...ids])].some(
    id => getMuteExpiry(jid, id) > Date.now()
  )
  if (muted) {
    logEvent(`MUTED_DEL ${jid} from ${senderKey}`)
    await sock.sendMessage(jid, {
      delete: {
        remoteJid: jid,
        fromMe: false,
        id: msg.key.id,
        participant: msg.key.participant || senderKey
      }
    })
    return
  }

  let violation = false
  if (settings.antilink && isLink(text)) violation = true
  if (settings.antispam && isSpam(text)) violation = true
  if (
    settings.antibadword &&
    (isBadWord(text) || isCustomBadWord(text, settings.badwords))
  ) {
    violation = true
  }
  if (
    settings.antitag &&
    new Set(getMentions(msg)).size > 5
  ) {
    violation = true
  }
  if (settings.antiflood) {
    const floodKey = `${jid}|${senderKey}`
    const recent = trackEvent(floodTracker, floodKey, FLOOD_WINDOW_MS)
    if (recent > FLOOD_LIMIT) {
      violation = true
      // One burst, one warning: clear the window so the next
      // messages start counting from zero.
      floodTracker.delete(floodKey)
    }
  }

  if (!violation) {
    // Keyword filters: auto-reply to ordinary member messages
    // (commands never reach here, and muted members were
    // already handled above). Cooldown lives in filters.js.
    if (!command.startsWith(".")) {
      await checkFilters(sock, jid, text)
    }
    return
  }

  const limit = settings.warnlimit || 3
  let warns = getWarnings(jid, senderKey) + 1
  setWarnings(jid, senderKey, warns)
  logEvent(
    `MOD_ACT ${jid} warned ${senderKey} (${warns}/${limit}) for: ${text
      .trim()
      .slice(0, 80)}`
  )

  await sock.sendMessage(jid, {
    delete: {
      remoteJid: jid,
      fromMe: false,
      id: msg.key.id,
      participant: msg.key.participant || senderKey
    }
  })

  if (settings.autokick && warns >= limit) {
    await sock.groupParticipantsUpdate(jid, [senderKey], "remove")
    resetWarnings(jid, senderKey)

    await sock.sendMessage(jid, {
      text: `🚫 @${senderKey.split("@")[0]} removed after ${limit} warning${
        limit === 1 ? "" : "s"
      }.`,
      mentions: [senderKey]
    })
  } else {
    await sock.sendMessage(jid, {
      text: `⚠️ Warning ${warns}/${limit}`,
      mentions: [senderKey]
    })
  }
}

startBot()
