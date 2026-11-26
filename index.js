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
  isOwner,
  sameUser,
  parseCommand,
  isLink,
  isSpam,
  isBadWord
} = require("./utils/helpers")

const {
  getGroup,
  getWarnings,
  setWarnings,
  resetWarnings
} = require("./utils/db")

const { showMenu } = require("./commands/menu")
const { showSettings } = require("./commands/settings")
const { handleModeration } = require("./commands/moderation")
const { handleAdmin } = require("./commands/admin")
const { handleGroup } = require("./commands/group")

const OWNER_NUMBER = "2349120930019"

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

function participantIds(participant) {
  // Newer Baileys versions give each participant both a phone JID
  // and an @lid id; older ones only the JID string.
  return [participant.id, participant.phoneNumber, participant.lid].filter(Boolean)
}

function isGroupAdmin(metadata, ids) {
  if (!metadata) return false
  return metadata.participants.some(
    p =>
      p.admin &&
      participantIds(p).some(pid => ids.some(id => sameUser(pid, id)))
  )
}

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
    const { state, saveCreds } = await useMultiFileAuthState("auth")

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
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(OWNER_NUMBER)
          console.log(`🔑 Pairing Code: ${code}`)
        } catch (err) {
          pairingRequested = false
          console.log("Pairing failed:", err.message)
        }
      }, 3000)
    }

    sock.ev.on("connection.update", ({ connection, lastDisconnect }) => {
      if (connection === "open") {
        reconnectAttempts = 0
        console.log("✅ Connected successfully!")
      }

      if (connection === "close") {
        const reason = lastDisconnect?.error?.output?.statusCode

        if (reason === DisconnectReason.loggedOut) {
          console.log(
            "❌ Logged out. Delete the auth folder and restart the bot to pair again."
          )
          return
        }

        if (reason === DisconnectReason.badSession) {
          console.log(
            "❌ The saved session is corrupt. Delete the auth folder and restart the bot to pair again."
          )
          return
        }

        scheduleReconnect(reason)
      }
    })

    sock.ev.on("group-participants.update", async update => {
      try {
        const settings = getGroup(update.id)
        if (!settings.welcome) return

        for (const raw of update.participants) {
          // Participants arrive as JID strings on older Baileys and
          // as objects on newer versions — handle both.
          const participant =
            typeof raw === "string" ? raw : raw.id || raw.phoneNumber || ""
          if (!participant) continue
          const mention = participant.split("@")[0]

          if (update.action === "add") {
            await sock.sendMessage(update.id, {
              text: `👋 Welcome @${mention}`,
              mentions: [participant]
            })
          }

          if (update.action === "remove") {
            await sock.sendMessage(update.id, {
              text: `👋 Goodbye @${mention}`,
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
  } catch (err) {
    console.log("Startup error:", err.message)
    scheduleReconnect()
  }
}

async function handleMessage(msg) {
  if (!msg?.message) return
  const jid = msg.key.remoteJid
  if (!jid || jid === "status@broadcast") return
  if (alreadyProcessed(msg.key.id)) return

  const ids = senderIds(msg)
  const text = getText(msg)
  if (!text) return

  const { command } = parseCommand(text)
  const owner = isOwner(ids)
  const isGroup = jid.endsWith("@g.us")

  console.log("Incoming:", text.trim().toLowerCase())
  logEvent(`IN ${jid} from ${ids[0] || "?"}: ${text.trim().slice(0, 120)}`)

  // Commands anyone can use
  if (command === ".menu") {
    await showMenu(sock, jid)
    return
  }

  if (command === ".ping") {
    await sock.sendMessage(jid, {
      text: "🏓 Pong! Jentle is online."
    })
    logEvent(`PONG_SENT to ${jid}`)
    return
  }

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

    if (await handleModeration(sock, jid, text)) return
    if (isGroup && (await handleAdmin(sock, jid, msg, text))) return
    if (await handleGroup(sock, jid, text)) return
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

  let violation = false
  if (settings.antilink && isLink(text)) violation = true
  if (settings.antispam && isSpam(text)) violation = true
  if (settings.antibadword && isBadWord(text)) violation = true

  if (!violation) return

  // Warnings are keyed by the sender's phone JID where WhatsApp gave
  // one, so the same person keeps one warning count.
  const senderKey = ids.find(id => !id.endsWith("@lid")) || ids[0]

  let warns = getWarnings(jid, senderKey) + 1
  setWarnings(jid, senderKey, warns)
  logEvent(`MOD_ACT ${jid} warned ${senderKey} (${warns}/3) for: ${text.trim().slice(0, 80)}`)

  await sock.sendMessage(jid, {
    delete: {
      remoteJid: jid,
      fromMe: false,
      id: msg.key.id,
      participant: msg.key.participant || senderKey
    }
  })

  if (settings.autokick && warns >= 3) {
    await sock.groupParticipantsUpdate(jid, [senderKey], "remove")
    resetWarnings(jid, senderKey)

    await sock.sendMessage(jid, {
      text: `🚫 @${senderKey.split("@")[0]} removed after 3 warnings.`,
      mentions: [senderKey]
    })
  } else {
    await sock.sendMessage(jid, {
      text: `⚠️ Warning ${warns}/3`,
      mentions: [senderKey]
    })
  }
}

startBot()
