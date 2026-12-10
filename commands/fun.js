const {
  parseCommand,
  formatDuration,
  lagosDateTime,
  OWNER
} = require("../utils/helpers")

const FUN_COMMANDS = [
  ".dice",
  ".coinflip",
  ".8ball",
  ".calc",
  ".time",
  ".uptime",
  ".owner"
]

const EIGHT_BALL_ANSWERS = [
  "🎱 It is certain.",
  "🎱 Without a doubt.",
  "🎱 Yes, definitely.",
  "🎱 Most likely.",
  "🎱 Signs point to yes.",
  "🎱 Reply hazy, try again.",
  "🎱 Ask again later.",
  "🎱 Better not tell you now.",
  "🎱 Cannot predict now.",
  "🎱 Concentrate and ask again.",
  "🎱 Don't count on it.",
  "🎱 My reply is no.",
  "🎱 Outlook not so good.",
  "🎱 Very doubtful.",
  "🎱 Absolutely not."
]

// Safe arithmetic evaluator for .calc. Hand-written tokenizer +
// recursive descent parser: numbers, + - * / %, parentheses and
// unary minus only. Anything else throws, so there is no eval()
// and no way to run code through a maths question.
//
// Grammar:
//   expression := term (("+" | "-") term)*
//   term       := factor (("*" | "/" | "%") factor)*
//   factor     := ("-" | "+") factor | primary
//   primary    := number | "(" expression ")"
function evaluateExpression(input) {
  const text = String(input || "")
  if (!text.trim()) throw new Error("empty expression")
  if (text.length > 200) throw new Error("expression too long")

  const tokens = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === " " || ch === "\t") {
      i++
      continue
    }
    if (/[0-9.]/.test(ch)) {
      let num = ""
      let dots = 0
      while (i < text.length && /[0-9.]/.test(text[i])) {
        if (text[i] === ".") dots++
        num += text[i]
        i++
      }
      if (dots > 1 || num === ".") throw new Error(`bad number "${num}"`)
      tokens.push({ type: "number", value: parseFloat(num) })
      continue
    }
    if ("+-*/%()".includes(ch)) {
      tokens.push({ type: ch })
      i++
      continue
    }
    throw new Error(`unexpected character "${ch}"`)
  }

  let pos = 0
  const peek = () => tokens[pos]

  function parseExpression() {
    let value = parseTerm()
    while (peek()?.type === "+" || peek()?.type === "-") {
      const op = tokens[pos++].type
      const rhs = parseTerm()
      value = op === "+" ? value + rhs : value - rhs
    }
    return value
  }

  function parseTerm() {
    let value = parseFactor()
    while (["*", "/", "%"].includes(peek()?.type)) {
      const op = tokens[pos++].type
      const rhs = parseFactor()
      if ((op === "/" || op === "%") && rhs === 0) {
        throw new Error("division by zero")
      }
      if (op === "*") value = value * rhs
      else if (op === "/") value = value / rhs
      else value = value % rhs
    }
    return value
  }

  function parseFactor() {
    if (peek()?.type === "-") {
      pos++
      return -parseFactor()
    }
    if (peek()?.type === "+") {
      pos++
      return parseFactor()
    }
    return parsePrimary()
  }

  function parsePrimary() {
    const token = peek()
    if (!token) throw new Error("unexpected end of expression")
    if (token.type === "number") {
      pos++
      return token.value
    }
    if (token.type === "(") {
      pos++
      const value = parseExpression()
      if (peek()?.type !== ")") throw new Error("missing closing bracket")
      pos++
      return value
    }
    throw new Error(`unexpected "${token.type}"`)
  }

  const result = parseExpression()
  if (pos !== tokens.length) throw new Error("trailing characters")
  if (!Number.isFinite(result)) throw new Error("result is not a number")
  return result
}

function formatResult(value) {
  // 0.1 + 0.2 should read 0.3, not 0.30000000000000004.
  return String(Math.round(value * 1e10) / 1e10)
}

async function handleFun(sock, jid, msg, text) {
  const { command, rest } = parseCommand(text)
  if (!FUN_COMMANDS.includes(command)) return false

  if (command === ".dice") {
    const roll = Math.floor(Math.random() * 6) + 1
    await sock.sendMessage(jid, { text: `🎲 You rolled a ${roll}!` })
    return true
  }

  if (command === ".coinflip") {
    const side = Math.random() < 0.5 ? "Heads" : "Tails"
    await sock.sendMessage(jid, { text: `🪙 ${side}!` })
    return true
  }

  if (command === ".8ball") {
    if (!rest) {
      await sock.sendMessage(jid, {
        text: "⚠️ Ask a question — e.g. .8ball Will I pass my exams?"
      })
      return true
    }
    const answer =
      EIGHT_BALL_ANSWERS[Math.floor(Math.random() * EIGHT_BALL_ANSWERS.length)]
    await sock.sendMessage(jid, { text: answer })
    return true
  }

  if (command === ".calc") {
    if (!rest) {
      await sock.sendMessage(jid, {
        text: "⚠️ Give me a calculation — e.g. .calc (12 + 8) * 3"
      })
      return true
    }
    try {
      const result = evaluateExpression(rest)
      await sock.sendMessage(jid, {
        text: `🧮 ${rest} = ${formatResult(result)}`
      })
    } catch (err) {
      await sock.sendMessage(jid, {
        text: `⚠️ I could not calculate that (${err.message}). I understand + - * / % and brackets — e.g. .calc (12 + 8) * 3`
      })
    }
    return true
  }

  if (command === ".time") {
    await sock.sendMessage(jid, {
      text: `🕐 ${lagosDateTime()} (Lagos)`
    })
    return true
  }

  if (command === ".uptime") {
    await sock.sendMessage(jid, {
      text: `⏱️ Seph has been online for ${formatDuration(
        process.uptime() * 1000
      )}.`
    })
    return true
  }

  if (command === ".owner") {
    await sock.sendMessage(jid, {
      text: [
        "👑 BOT OWNER",
        "",
        "Seph is owned and run by Joseph Itodo.",
        `📱 WhatsApp: +${OWNER}`,
        `🔗 https://wa.me/${OWNER}`
      ].join("\n")
    })
    return true
  }

  return false
}

module.exports = { handleFun, evaluateExpression }
