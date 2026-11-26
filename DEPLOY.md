# Running Jentle on a small server

Jentle needs a server that stays on: a small Ubuntu VPS with
1 GB RAM is enough. It does not need a domain name or a web port —
it only makes outgoing connections to WhatsApp.

Avoid free "app hosting" tiers that sleep when idle or wipe the
disk on every restart: the bot's WhatsApp login lives in the
`auth` folder and its settings in `database.json`, and both must
survive restarts.

## 1. First-time setup (Ubuntu)

```bash
# Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs git

# Process manager that keeps the bot alive and restarts it
sudo npm install -g pm2

# The bot itself
git clone https://github.com/josephitodo/Jentle.git
cd Jentle
npm install
```

## 2. Pair WhatsApp (first run only)

```bash
node index.js
```

Wait for `🔑 Pairing Code: XXXX-XXXX`, then on the phone:
WhatsApp → Settings → Linked devices → Link a device →
**Link with phone number instead** → enter the code.

When you see `✅ Connected successfully!`, press Ctrl+C.
The login is saved in the `auth` folder — keep that folder safe
and never share or commit it (it is already git-ignored).

## 3. Run it for real with PM2

```bash
pm2 start ecosystem.config.js
pm2 save
pm2 startup   # follow the command it prints, so the bot
              # comes back after a server reboot
```

Useful commands:

```bash
pm2 logs jentle     # watch the bot's output
pm2 restart jentle  # restart it
pm2 status          # is it running?
```

## 4. Updating to the latest code

```bash
cd Jentle
git pull
npm install
pm2 restart jentle
```

Your `auth` folder and `database.json` are not tracked by git,
so updating never logs the bot out or wipes group settings.

## If the log says the session is corrupt or logged out

```bash
pm2 stop jentle
rm -rf auth
node index.js       # pair again with the fresh code, then Ctrl+C
pm2 start ecosystem.config.js
```
