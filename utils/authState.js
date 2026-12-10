// Baileys auth state stored in MongoDB instead of the local
// "auth" folder, so the WhatsApp login survives restarts on
// hosts with an ephemeral disk (Heroku).
//
// Each credential/key is one document: { _id: "<type>-<id>", data }
// with Buffers serialised through Baileys' BufferJSON, exactly
// like useMultiFileAuthState writes them to files.

const {
  initAuthCreds,
  BufferJSON,
  proto
} = require("@whiskeysockets/baileys")

async function useMongoAuthState(collection) {
  const writeData = async (data, id) => {
    await collection.replaceOne(
      { _id: id },
      {
        _id: id,
        data: JSON.parse(JSON.stringify(data, BufferJSON.replacer))
      },
      { upsert: true }
    )
  }

  const readData = async id => {
    const doc = await collection.findOne({ _id: id })
    if (!doc) return null
    return JSON.parse(JSON.stringify(doc.data), BufferJSON.reviver)
  }

  const creds = (await readData("creds")) || initAuthCreds()

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {}
          await Promise.all(
            ids.map(async id => {
              let value = await readData(`${type}-${id}`)
              if (type === "app-state-sync-key" && value) {
                value =
                  proto.Message.AppStateSyncKeyData.fromObject(value)
              }
              data[id] = value
            })
          )
          return data
        },
        set: async data => {
          const ops = []
          for (const type in data) {
            for (const id in data[type]) {
              const value = data[type][id]
              const key = `${type}-${id}`
              if (value) {
                ops.push({
                  replaceOne: {
                    filter: { _id: key },
                    replacement: {
                      _id: key,
                      data: JSON.parse(
                        JSON.stringify(value, BufferJSON.replacer)
                      )
                    },
                    upsert: true
                  }
                })
              } else {
                ops.push({ deleteOne: { filter: { _id: key } } })
              }
            }
          }
          if (ops.length) await collection.bulkWrite(ops)
        }
      }
    },
    saveCreds: async () => {
      await writeData(creds, "creds")
    },
    // Wipe the stored session so the next start pairs afresh.
    // Used after a logout/corrupt session on Heroku, where there
    // is no auth folder to delete by hand.
    clearAuth: async () => {
      await collection.deleteMany({})
    }
  }
}

module.exports = { useMongoAuthState }
