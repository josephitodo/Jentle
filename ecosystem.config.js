// PM2 process file for running Jentle on a server.
// Start with:  pm2 start ecosystem.config.js
module.exports = {
  apps: [
    {
      name: "jentle",
      script: "index.js",
      cwd: __dirname,
      autorestart: true,
      restart_delay: 5000,
      max_restarts: 20,
      max_memory_restart: "500M",
      time: true
    }
  ]
}
