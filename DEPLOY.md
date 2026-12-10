# Running Seph

Seph is a WhatsApp group management bot. It does not need a
domain name or a web port — it only makes outgoing connections
to WhatsApp. It does need somewhere that stays on.

The bot has two storage modes:

- **MongoDB mode** (Heroku): set `MONGODB_URI` and the WhatsApp
  session and group settings live in MongoDB, so they survive
  restarts on hosts with an ephemeral disk.
- **Local file mode** (VPS / your own machine): no `MONGODB_URI`,
  the session lives in the `auth` folder and settings in
  `database.json`. Both must survive restarts, so use a server
  with a persistent disk.

Environment variables:

| Variable       | Meaning                                            |
| -------------- | -------------------------------------------------- |
| `BOT_NUMBER`   | Number the bot pairs with, e.g. `2348012345678`    |
| `OWNER_NUMBER` | Owner's number for commands (defaults to Joseph's) |
| `MONGODB_URI`  | MongoDB connection string (enables MongoDB mode)   |

## Option A: Heroku (Eco worker dyno)

A worker-only Eco app does not sleep, and running 24/7 uses
about 744 of the 1,000 monthly Eco hours.

1. Create a free MongoDB Atlas cluster (M0). Add a database
   user, allow network access from `0.0.0.0/0` (Heroku IPs
   change), and copy the connection string.
2. Create the Heroku app, connect this GitHub repo, and deploy.
3. Set config vars: `MONGODB_URI`, `BOT_NUMBER`, `OWNER_NUMBER`.
4. Scale: `worker=1` (Eco), `web=0`.
5. Watch the logs for `🔑 Pairing Code: XXXX-XXXX`, then on the
   bot's phone: WhatsApp → Settings → Linked devices → Link a
   device → **Link with phone number instead** → enter the code.
   A fresh code is issued every two minutes until paired.

If WhatsApp logs the session out, the bot clears the stored
session and issues a new pairing code automatically.

## Option B: Small Ubuntu VPS (1 GB RAM is enough)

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

Pair WhatsApp (first run only):

```bash
BOT_NUMBER=2348012345678 node index.js
```

Wait for `🔑 Pairing Code: XXXX-XXXX`, enter it on the phone as
above, and when you see `✅ Connected successfully!`, press
Ctrl+C. The login is saved in the `auth` folder — keep that
folder safe and never share or commit it (it is git-ignored).

Run it for real with PM2:

```bash
pm2 start ecosystem.config.js
pm2 save
pm2 startup   # follow the command it prints, so the bot
              # comes back after a server reboot
```

Useful commands:

```bash
pm2 logs seph       # watch the bot's output
pm2 restart seph    # restart it
pm2 status          # is it running?
```

Updating to the latest code:

```bash
cd Jentle
git pull
npm install
pm2 restart seph
```

Your `auth` folder and `database.json` are not tracked by git,
so updating never logs the bot out or wipes group settings.

If the log says the session is corrupt or logged out:

```bash
pm2 stop seph
rm -rf auth
node index.js       # pair again with the fresh code, then Ctrl+C
pm2 start ecosystem.config.js
```
